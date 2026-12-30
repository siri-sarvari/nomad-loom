package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/siri-sarvari/nomad-loom/internal/config"
	"github.com/siri-sarvari/nomad-loom/internal/nomad"
	"github.com/siri-sarvari/nomad-loom/internal/server"
	"github.com/siri-sarvari/nomad-loom/internal/storage"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := run(ctx, os.Args[1:], os.Stdout, os.Stderr)
	stop()
	os.Exit(code)
}

func run(ctx context.Context, args []string, stdout, stderr io.Writer, components ...server.Component) int {
	flags := flag.NewFlagSet("nomad-loom", flag.ContinueOnError)
	// The flag package includes rejected arguments in its diagnostics.
	flags.SetOutput(io.Discard)
	flags.Usage = func() {
		fmt.Fprintln(stderr, "Usage: nomad-loom [-config path]")
		flags.SetOutput(stderr)
		flags.PrintDefaults()
		flags.SetOutput(io.Discard)
	}
	var path string
	flags.Func("config", "server configuration file (default ./nomad-loom.hcl if present)", func(value string) error {
		if value == "" || path != "" {
			return errors.New("provide one non-empty path")
		}
		path = value
		return nil
	})
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		fmt.Fprintln(stderr, "invalid arguments: provide at most one non-empty path with -config")
		return 2
	}
	if flags.NArg() != 0 {
		flags.Usage()
		return 2
	}

	cfg, err := config.Load(path)
	if err != nil {
		newLogger(stderr, config.Config{}).Error("invalid server configuration", "reason", err)
		return 1
	}
	logger := newLogger(stderr, cfg)
	logger.Debug("logging initialized", "format", cfg.Logging.Format, "threshold", cfg.Logging.Level.String())
	logger.Info("server configuration validated")
	var client *nomad.Client
	var prober nomad.Prober
	if cfg.Nomad.Address != "" {
		client, err = nomad.NewClient(nomad.ClientOptions{
			Address:      cfg.Nomad.Address,
			Region:       cfg.Nomad.Region,
			Token:        cfg.Nomad.Token(),
			ClusterEpoch: cfg.Nomad.ClusterEpoch,
		})
		if err != nil {
			logger.Error("Nomad client initialization failed", "reason", safeReason("invalid Nomad client configuration"))
			return 1
		}
		defer client.Close()
		prober = client
	}
	runtime := newNomadRuntime(cfg, prober)
	store, err := storage.Open(cfg.Storage.Backend, cfg.Storage.Path, cfg.Nomad.Region)
	if err != nil {
		logger.Error("storage initialization failed", "reason", safeReason(err.Error()))
		return 1
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	register := server.NewRegistrationHandler(cfg.Registry, nomad.NewEvaluator(cfg.Nomad.Region), store)
	httpServer := server.NewHTTP(cfg.HTTP, store.Ready, runtime, register, store, cancel, logger)
	return serve(ctx, logger, stdout, store, cfg.DrainTimeout, append(components, httpServer)...)
}

// newNomadRuntime constructs the integration scope passed to runtime services.
func newNomadRuntime(cfg config.Config, prober nomad.Prober) *nomad.Health {
	return nomad.NewHealth(prober, nomad.HealthConfig{
		Enabled:      cfg.Nomad.Address != "",
		Region:       cfg.Nomad.Region,
		ClusterEpoch: cfg.Nomad.ClusterEpoch,
		Token:        cfg.Nomad.Authentication == config.AuthenticationToken,
	})
}

// serve owns the open store until every component has finished cleanup.
func serve(ctx context.Context, logger *slog.Logger, stdout io.Writer, store io.Closer, drainTimeout time.Duration, components ...server.Component) int {
	hooks := server.Hooks{
		Ready:        func() { fmt.Fprintln(stdout, "Nomad Loom") },
		DrainTimeout: func() { logger.Warn("shutdown deadline reached, interrupting remaining work") },
	}
	code := 0
	if err := server.Run(ctx, drainTimeout, hooks, components...); err != nil {
		logger.Error("server lifecycle failed", "reason", safeReason(err.Error()))
		code = 1
	}
	if err := store.Close(); err != nil {
		logger.Error("storage shutdown failed", "reason", safeReason(err.Error()))
		return 1
	}
	return code
}

func newLogger(w io.Writer, cfg config.Config) *slog.Logger {
	opts := &slog.HandlerOptions{Level: cfg.Logging.Level, ReplaceAttr: logAttribute}
	var handler slog.Handler
	if cfg.Logging.Format == "text" {
		handler = slog.NewTextHandler(w, opts)
	} else {
		handler = slog.NewJSONHandler(w, opts)
	}
	return slog.New(handler).With("component", "server")
}

// Storage adapters and server.Run return operator-safe diagnostics.
type safeReason string

// Keep messages static and review each new field for sensitive data.
// Format configuration errors before the handler serializes them.
func logAttribute(groups []string, attr slog.Attr) slog.Attr {
	if len(groups) == 0 {
		switch attr.Key {
		case "reason":
			switch err := attr.Value.Any().(type) {
			case safeReason:
				return slog.String("reason", string(err))
			case error:
				return slog.String("reason", config.LogReason(err))
			}
		case slog.TimeKey, slog.LevelKey, slog.MessageKey, "component", "format", "threshold", "http_port":
			return attr
		}
	}
	return slog.Attr{}
}
