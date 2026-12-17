package server

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestHealthDuringShutdown(t *testing.T) {
	ctx, stop := context.WithCancel(t.Context())
	stop()
	handler := healthHandler(ctx, func(context.Context) bool { t.Fatal("checked storage during shutdown"); return true })
	for path, want := range map[string]int{"/health/live": 200, "/health/ready": 503} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != want || w.Body.Len() != 0 {
			t.Errorf("%s: status %d, body %q", path, w.Code, w.Body.String())
		}
	}
}

func TestHTTPDrain(t *testing.T) {
	ctx, stop := context.WithTimeout(t.Context(), 5*time.Second)
	defer stop()
	entered := make(chan struct{})
	release := make(chan struct{})
	probe := func(request context.Context) bool {
		close(entered)
		select {
		case <-release:
			return true
		case <-request.Done():
			return false
		}
	}
	h := NewHTTP("127.0.0.1", 0, probe, stop, slog.New(slog.DiscardHandler))
	started := make(chan struct{})
	done := make(chan error, 1)
	go func() { done <- Run(ctx, 2*time.Second, Hooks{Ready: func() { close(started) }}, h) }()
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
	select {
	case <-entered:
	case <-ctx.Done():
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
