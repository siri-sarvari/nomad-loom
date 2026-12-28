// Command loom-fixture is a small, dependency-free HTTP workload used to
// exercise Nomad scheduling, health checks, updates and local sandbox access.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type config struct {
	service      string
	version      string
	port         int
	healthy      bool
	startupDelay time.Duration
}

func main() {
	cfg, err := parseConfig(os.Args[1:], os.LookupEnv)
	if err != nil {
		log.Fatal(err)
	}
	started := time.Now()

	addr := net.JoinHostPort("0.0.0.0", strconv.Itoa(cfg.port))
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatalf("listen %s: %v", addr, err)
	}
	server := &http.Server{
		Handler:           newHandler(cfg, func() time.Time { return time.Now() }, started),
		ReadHeaderTimeout: 5 * time.Second,
	}

	log.Printf("loom-fixture listening on %s (service=%s version=%s healthy=%t startup_delay=%s)",
		addr, cfg.service, cfg.version, cfg.healthy, cfg.startupDelay)

	errCh := make(chan error, 1)
	go func() {
		errCh <- server.Serve(listener)
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	select {
	case sig := <-sigCh:
		log.Printf("received %s, shutting down", sig)
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if err := server.Shutdown(ctx); err != nil {
			log.Printf("shutdown: %v", err)
		}
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("serve: %v", err)
		}
	}
}

func newHandler(cfg config, now func() time.Time, started time.Time) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"service": cfg.service,
			"version": cfg.version,
			"port":    cfg.port,
		})
	})
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		status := http.StatusOK
		state := "ok"
		switch {
		case !cfg.healthy:
			status = http.StatusServiceUnavailable
			state = "unhealthy"
		case now().Sub(started) < cfg.startupDelay:
			status = http.StatusServiceUnavailable
			state = "starting"
		}
		writeJSON(w, status, map[string]any{
			"status":  state,
			"service": cfg.service,
			"version": cfg.version,
		})
	})
	return mux
}

func parseConfig(args []string, lookupEnv func(string) (string, bool)) (config, error) {
	cfg := config{
		service: envOr(lookupEnv, "SERVICE", "catalog-api"),
		version: envOr(lookupEnv, "VERSION", "v1"),
	}
	port, err := envIntOr(lookupEnv, "PORT", 0)
	if err != nil {
		return config{}, err
	}
	if port == 0 {
		port, err = envIntOr(lookupEnv, "NOMAD_PORT_http", 0)
		if err != nil {
			return config{}, err
		}
	}
	if port == 0 {
		port = 8080
	}
	healthy, err := envBoolOr(lookupEnv, "HEALTHY", true)
	if err != nil {
		return config{}, err
	}
	delay, err := envDurationOr(lookupEnv, "STARTUP_DELAY", 0)
	if err != nil {
		return config{}, err
	}
	cfg.port = port
	cfg.healthy = healthy
	cfg.startupDelay = delay

	flags := flag.NewFlagSet("loom-fixture", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	flags.StringVar(&cfg.service, "service", cfg.service, "service name included in responses")
	flags.StringVar(&cfg.version, "version", cfg.version, "version identifier included in responses")
	flags.IntVar(&cfg.port, "port", cfg.port, "TCP port to listen on")
	flags.BoolVar(&cfg.healthy, "healthy", cfg.healthy, "whether /health reports healthy")
	flags.DurationVar(&cfg.startupDelay, "startup-delay", cfg.startupDelay, "time after start before /health reports healthy")
	if err := flags.Parse(args); err != nil {
		return config{}, err
	}
	if flags.NArg() != 0 {
		return config{}, errors.New("unexpected positional arguments")
	}
	cfg.service = strings.TrimSpace(cfg.service)
	cfg.version = strings.TrimSpace(cfg.version)
	if cfg.service == "" {
		return config{}, errors.New("service must be nonempty")
	}
	if cfg.version == "" {
		return config{}, errors.New("version must be nonempty")
	}
	if cfg.port < 1 || cfg.port > 65535 {
		return config{}, errors.New("port must be between 1 and 65535")
	}
	if cfg.startupDelay < 0 {
		return config{}, errors.New("startup-delay must not be negative")
	}
	return cfg, nil
}

func writeJSON(w http.ResponseWriter, status int, body map[string]any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		log.Printf("encode response: %v", err)
	}
}

func envValue(lookupEnv func(string) (string, bool), key string) (string, bool) {
	value, ok := lookupEnv(key)
	if !ok {
		return "", false
	}
	value = strings.TrimSpace(value)
	if value == "" {
		return "", false
	}
	return value, true
}

func envOr(lookupEnv func(string) (string, bool), key, fallback string) string {
	if value, ok := envValue(lookupEnv, key); ok {
		return value
	}
	return fallback
}

func envBoolOr(lookupEnv func(string) (string, bool), key string, fallback bool) (bool, error) {
	value, ok := envValue(lookupEnv, key)
	if !ok {
		return fallback, nil
	}
	parsed, err := strconv.ParseBool(value)
	if err != nil {
		return false, errors.New("invalid " + key + ": " + err.Error())
	}
	return parsed, nil
}

func envIntOr(lookupEnv func(string) (string, bool), key string, fallback int) (int, error) {
	value, ok := envValue(lookupEnv, key)
	if !ok {
		return fallback, nil
	}
	parsed, err := strconv.Atoi(value)
	if err != nil {
		return 0, errors.New("invalid " + key + ": " + err.Error())
	}
	return parsed, nil
}

func envDurationOr(lookupEnv func(string) (string, bool), key string, fallback time.Duration) (time.Duration, error) {
	value, ok := envValue(lookupEnv, key)
	if !ok {
		return fallback, nil
	}
	parsed, err := time.ParseDuration(value)
	if err != nil {
		return 0, errors.New("invalid " + key + ": " + err.Error())
	}
	return parsed, nil
}
