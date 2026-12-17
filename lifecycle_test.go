package main

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

type testComponent struct {
	name               string
	events             *strings.Builder
	startErr, closeErr error
	work               context.Context
	drained            chan struct{}
}

func (c *testComponent) Start(work context.Context) error {
	c.events.WriteString("start " + c.name + "\n")
	c.work = work
	return c.startErr
}

func (c *testComponent) StopAccepting() {
	c.events.WriteString("stop " + c.name + "\n")
}

func (c *testComponent) Drained() <-chan struct{} {
	return c.drained
}

func (c *testComponent) Close() error {
	if c.work.Err() == nil {
		c.events.WriteString("work still active\n")
	}
	c.events.WriteString("close " + c.name + "\n")
	return c.closeErr
}

func TestPartialStartup(t *testing.T) {
	t.Chdir(t.TempDir())
	var events, stderr strings.Builder
	done := make(chan struct{})
	close(done)
	first := &testComponent{name: "first", events: &events, drained: done}
	second := &testComponent{name: "second", events: &events, drained: done, closeErr: errors.New("second failed to close")}
	third := &testComponent{name: "third", events: &events, startErr: errors.New("third failed to start")}
	last := &testComponent{name: "last", events: &events}
	if code := run(t.Context(), nil, &events, &stderr, first, second, third, last); code != 1 {
		t.Fatalf("exit %d, want 1", code)
	}
	const want = "start first\nstart second\nstart third\nstop second\nstop first\nclose second\nclose first\n"
	if events.String() != want {
		t.Errorf("events = %q, want %q", events.String(), want)
	}
	for _, reason := range []string{"third failed to start", "second failed to close"} {
		if !strings.Contains(stderr.String(), reason) {
			t.Errorf("missing %q in %q", reason, stderr.String())
		}
	}
}

func TestStorageFailurePreventsComponentStartup(t *testing.T) {
	t.Chdir(t.TempDir())
	if err := os.WriteFile("nomad-loom.hcl", []byte(`storage_path = "missing/loom.db"`), 0600); err != nil {
		t.Fatal(err)
	}
	var events strings.Builder
	c := &testComponent{name: "worker", events: &events}
	if code := run(t.Context(), nil, &events, io.Discard, c); code != 1 || events.Len() != 0 {
		t.Fatalf("exit %d, events %q", code, events.String())
	}
}

func TestShutdown(t *testing.T) {
	for _, tc := range []struct {
		name    string
		timeout bool
	}{
		{"drain", false}, {"interrupt", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				ctx, stop := context.WithCancel(t.Context())
				defer stop()
				var events, logs strings.Builder
				logger := slog.New(slog.NewTextHandler(&logs, nil))
				a := &testComponent{name: "a", events: &events, drained: make(chan struct{})}
				b := &testComponent{name: "b", events: &events, drained: make(chan struct{})}
				result := make(chan int, 1)
				go func() { result <- serve(ctx, logger, &events, a, b) }()
				synctest.Wait()
				const running = "start a\nstart b\nNomad Loom\n"
				if events.String() != running {
					t.Fatalf("startup events %q", events.String())
				}
				start := time.Now()
				stop()
				synctest.Wait()
				const stopping = running + "stop b\nstop a\n"
				if events.String() != stopping {
					t.Fatalf("shutdown events %q", events.String())
				}

				time.Sleep(drainTimeout / 2)
				close(a.drained)
				synctest.Wait()
				if a.work.Err() != nil || b.work.Err() != nil {
					t.Fatal("work interrupted early")
				}
				wantDuration := drainTimeout
				if !tc.timeout {
					close(b.drained)
					wantDuration = drainTimeout / 2
				}
				if code := <-result; code != 0 {
					t.Fatalf("exit %d, logs %q", code, logs.String())
				}
				if elapsed := time.Since(start); elapsed != wantDuration {
					t.Errorf("shutdown took %v, want %v", elapsed, wantDuration)
				}
				if events.String() != stopping+"close b\nclose a\n" {
					t.Errorf("cleanup events %q", events.String())
				}
				if strings.Contains(logs.String(), "interrupting") != tc.timeout {
					t.Errorf("logs %q", logs.String())
				}
			})
		})
	}
}
