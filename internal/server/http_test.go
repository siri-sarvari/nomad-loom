package server

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/siri-sarvari/nomad-loom/internal/config"
	"github.com/siri-sarvari/nomad-loom/internal/nomad"
)

func testNomadHealth() NomadRuntime {
	return nomad.NewHealth(nil, nomad.HealthConfig{Region: "global", ClusterEpoch: "test-epoch"})
}

func TestHealthDuringShutdown(t *testing.T) {
	ctx, stop := context.WithCancel(t.Context())
	stop()
	handler := routes(ctx, func(context.Context) bool { t.Fatal("checked storage during shutdown"); return true }, testNomadHealth(), &RegistrationHandler{}, nil)
	for path, want := range map[string]int{"/health/live": 200, "/health/ready": 503} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != want || w.Body.Len() != 0 {
			t.Errorf("%s: status %d, body %q", path, w.Code, w.Body.String())
		}
	}
}

func startReadinessRequest(t *testing.T, timeout time.Duration, probe func(context.Context) bool) (context.CancelFunc, <-chan int, <-chan error) {
	t.Helper()
	ctx, stop := context.WithTimeout(t.Context(), 5*time.Second)
	t.Cleanup(stop)
	h := NewHTTP(config.HTTP{Address: "127.0.0.1", WriteTimeout: 15 * time.Second}, probe, testNomadHealth(), &RegistrationHandler{}, nil, stop, slog.New(slog.DiscardHandler))
	started := make(chan struct{})
	done := make(chan error, 1)
	go func() { done <- Run(ctx, timeout, Hooks{Ready: func() { close(started) }}, h) }()
	select {
	case <-started:
	case err := <-done:
		t.Fatalf("startup failed: %v", err)
	case <-ctx.Done():
		t.Fatal("startup timeout")
	}
	result := make(chan int, 1)
	go func() {
		client := http.Client{Timeout: 3 * time.Second}
		res, err := client.Get("http://" + h.srv.Addr + "/health/ready")
		if err != nil {
			result <- 0
			return
		}
		io.Copy(io.Discard, res.Body)
		res.Body.Close()
		result <- res.StatusCode
	}()
	return stop, result, done
}

func TestHTTPDrain(t *testing.T) {
	entered := make(chan struct{})
	release := make(chan struct{})
	stop, result, done := startReadinessRequest(t, 2*time.Second, func(request context.Context) bool {
		close(entered)
		select {
		case <-release:
			return true
		case <-request.Done():
			return false
		}
	})
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("probe did not start")
	}
	stop()
	close(release)
	if got := <-result; got != 503 {
		t.Errorf("in-flight readiness status %d, want 503", got)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestHTTPDrainTimeout(t *testing.T) {
	const grace = 100 * time.Millisecond
	timeout := time.After(5 * time.Second)
	entered := make(chan context.Context, 1)
	release := make(chan struct{}, 1)
	defer close(release)
	stop, result, done := startReadinessRequest(t, grace, func(request context.Context) bool {
		entered <- request
		<-request.Done()
		<-release // Simulate cleanup that still needs storage after cancellation.
		return false
	})
	var request context.Context
	select {
	case request = <-entered:
	case <-timeout:
		t.Fatal("probe did not start")
	}
	start := time.Now()
	stop()
	select {
	case <-request.Done():
		if elapsed := time.Since(start); elapsed < grace || request.Err() != context.Canceled {
			t.Fatalf("probe ended after %v with %v, want cancellation after drain timeout", elapsed, request.Err())
		}
	case <-timeout:
		t.Fatal("probe was not canceled")
	}
	// The client must disconnect even though the handler is still cleaning up.
	select {
	case status := <-result:
		if status != 0 {
			t.Fatalf("unexpected HTTP status %d during forced close", status)
		}
	case <-time.After(1500 * time.Millisecond):
		t.Fatal("client still connected after interruption")
	}
	select {
	case err := <-done:
		t.Fatalf("Run returned before handler cleanup: %v", err)
	case <-time.After(100 * time.Millisecond):
	}
	release <- struct{}{}
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-timeout:
		t.Fatal("Run did not return after handler cleanup")
	}
}
