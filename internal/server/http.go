package server

import (
	"context"
	"errors"
	"io"
	"log"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/siri-sarvari/nomad-loom/internal/config"
	"github.com/siri-sarvari/nomad-loom/internal/registry"
	"github.com/siri-sarvari/nomad-loom/web"
)

type jobStore interface {
	registry.Reader
	registry.Editor
}

// HTTP serves registry requests and health checks during the server lifecycle.
type HTTP struct {
	srv                   http.Server
	cancel                context.CancelFunc
	logger                *slog.Logger
	ready                 func(context.Context) bool
	nomadRuntime          NomadRuntime
	register              *RegistrationHandler
	store                 jobStore
	served                chan error
	drained               chan struct{}
	connections           sync.WaitGroup
	shutdownErr, serveErr error
}

// NewHTTP requests process shutdown via cancel if serving fails.
func NewHTTP(cfg config.HTTP, ready func(context.Context) bool, runtime NomadRuntime, register *RegistrationHandler, store jobStore, cancel context.CancelFunc, logger *slog.Logger) *HTTP {
	h := &HTTP{store: store, register: register, ready: ready, nomadRuntime: runtime, cancel: cancel, logger: logger, served: make(chan error, 1), drained: make(chan struct{})}
	h.srv.Addr = net.JoinHostPort(cfg.Address, strconv.Itoa(cfg.Port))
	h.srv.WriteTimeout = cfg.WriteTimeout
	return h
}

func (h *HTTP) Start(startup, work context.Context) error {
	var lc net.ListenConfig
	ln, err := lc.Listen(startup, "tcp", h.srv.Addr)
	if err != nil {
		h.logger.Error("cannot bind HTTP listener, check that http.address and http.port are available")
		return err
	}
	h.srv.Addr = ln.Addr().String()
	h.srv.Handler = routes(startup, h.ready, h.nomadRuntime, h.register, h.store)
	h.srv.BaseContext = func(net.Listener) context.Context { return work }
	h.srv.ReadTimeout = 5 * time.Second
	h.srv.IdleTimeout = 30 * time.Second
	// net/http diagnostics can include raw client data.
	h.srv.ErrorLog = log.New(io.Discard, "", 0)
	// Server.Close closes sockets but does not wait for handlers to return.
	h.srv.ConnState = func(_ net.Conn, state http.ConnState) {
		switch state {
		case http.StateNew:
			h.connections.Add(1)
		case http.StateClosed:
			h.connections.Done()
		}
	}
	h.logger.Info("HTTP listening", "http_port", ln.Addr().(*net.TCPAddr).Port)
	go func() {
		err := h.srv.Serve(ln)
		if errors.Is(err, http.ErrServerClosed) {
			err = nil
		} else {
			h.cancel()
		}
		h.served <- err
	}()
	return nil
}

func (h *HTTP) StopAccepting() {
	go func() {
		h.shutdownErr = h.srv.Shutdown(context.Background())
		close(h.drained)
	}()
	h.serveErr = <-h.served
}

func (h *HTTP) Drained() <-chan struct{} { return h.drained }

func (h *HTTP) Close() error {
	err := h.srv.Close()
	<-h.drained
	h.connections.Wait()
	// No handler can start another evaluation once all connections have closed.
	h.register.workers.Wait()
	return errors.Join(h.serveErr, h.shutdownErr, err)
}

func routes(lifetime context.Context, ready func(context.Context) bool, runtime NomadRuntime, register *RegistrationHandler, store jobStore) http.Handler {
	mux := http.NewServeMux()
	inspectionRoutes(mux, store)
	nomadRoutes(mux, runtime)
	editRoutes(mux, store, register.limits.MaxRegistrationBodySize)
	mux.Handle("POST /v1/jobs", register)
	mux.Handle("POST /v1/jobs/evaluate", evaluationHandler(register))
	mux.HandleFunc("GET /health/live", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	mux.HandleFunc("GET /health/ready", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), time.Second)
		defer cancel()
		// Shutdown may begin while the storage check is in flight.
		available := lifetime.Err() == nil && ready(ctx)
		if !available || ctx.Err() != nil || lifetime.Err() != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
	})
	return web.Handler(mux)
}
