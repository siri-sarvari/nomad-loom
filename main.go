package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"

	"github.com/siri-sarvari/nomad-loom/internal/config"
	"github.com/siri-sarvari/nomad-loom/internal/storage"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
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
	logger.Debug("logging initialized", "format", cfg.LogFormat, "threshold", cfg.LogLevel.String())
	logger.Info("server configuration validated")
	store, err := storage.Open(cfg.StorageBackend, cfg.StoragePath)
	if err != nil {
		logger.Error("storage initialization failed", "reason", storageReason(err.Error()))
		return 1
	}
	if err := store.Close(); err != nil {
		logger.Error("storage shutdown failed", "reason", storageReason(err.Error()))
		return 1
	}
	fmt.Fprintln(stdout, "Nomad Loom")
	return 0
}

func newLogger(w io.Writer, cfg config.Config) *slog.Logger {
	opts := &slog.HandlerOptions{Level: cfg.LogLevel, ReplaceAttr: logAttribute}
	var handler slog.Handler
	if cfg.LogFormat == "text" {
		handler = slog.NewTextHandler(w, opts)
	} else {
		handler = slog.NewJSONHandler(w, opts)
	}
	return slog.New(handler).With("component", "server")
}

// Storage adapters expose only static diagnostics.
type storageReason string

// Keep messages static and review each new field for sensitive data.
// Format configuration errors before the handler serializes them.
func logAttribute(groups []string, attr slog.Attr) slog.Attr {
	if len(groups) == 0 {
		switch attr.Key {
		case "reason":
			switch err := attr.Value.Any().(type) {
			case storageReason:
				return slog.String("reason", string(err))
			case error:
				return slog.String("reason", config.LogReason(err))
			}
		case slog.TimeKey, slog.LevelKey, slog.MessageKey, "component", "format", "threshold":
			return attr
		}
	}
	return slog.Attr{}
}
