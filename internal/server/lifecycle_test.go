package server

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

type service struct {
	name               string
	events             *[]string
	startErr, closeErr error
	waitForCancel      bool
	work               context.Context
	drained            chan struct{}
}

func newService(name string, events *[]string) *service {
	return &service{name: name, events: events, drained: make(chan struct{})}
}

func (s *service) record(event string) {
	*s.events = append(*s.events, event+" "+s.name)
}

func (s *service) Start(startup, work context.Context) error {
	s.record("start")
	s.work = work
	if s.waitForCancel {
		<-startup.Done()
		return startup.Err()
	}
	return s.startErr
}

func (s *service) StopAccepting()           { s.record("stop") }
func (s *service) Drained() <-chan struct{} { return s.drained }
func (s *service) Close() error {
	if s.work.Err() == nil {
		s.record("work still active")
	}
	s.record("close")
	return s.closeErr
}

func checkEvents(t *testing.T, got []string, want ...string) {
	t.Helper()
	if !slices.Equal(got, want) {
		t.Errorf("events = %q, want %q", got, want)
	}
}

func TestPartialStartup(t *testing.T) {
	var events []string
	a := newService("a", &events)
	b := newService("b", &events)
	c := newService("c", &events)
	close(a.drained)
	close(b.drained)
	b.closeErr = errors.New("synthetic-close-secret")
	c.startErr = errors.New("synthetic-start-secret")
	hooks := Hooks{Ready: func() { t.Fatal("announced readiness during failed startup") }}
	err := Run(t.Context(), time.Second, hooks, a, b, c, newService("d", &events))
	if !errors.Is(err, c.startErr) || !errors.Is(err, b.closeErr) {
		t.Fatalf("missing startup or cleanup cause: %v", err)
	}
	if strings.Contains(err.Error(), "synthetic-") {
		t.Fatal("diagnostics exposed raw cause")
	}
	checkEvents(t, events,
		"start a", "start b", "start c",
		"stop b", "stop a",
		"close b", "close a",
	)
}

func TestCanceledBeforeStartup(t *testing.T) {
	ctx, stop := context.WithCancel(t.Context())
	stop()
	var events []string
	hooks := Hooks{Ready: func() { t.Fatal("unexpected readiness") }}
	if err := Run(ctx, time.Second, hooks, newService("a", &events)); err != nil {
		t.Fatal(err)
	}
	checkEvents(t, events)
}

func TestCanceledDuringStartup(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, stop := context.WithCancel(t.Context())
		defer stop()
		var events []string
		a := newService("a", &events)
		close(a.drained)
		b := newService("b", &events)
		b.waitForCancel = true
		hooks := Hooks{Ready: func() { events = append(events, "ready") }}
		result := make(chan error, 1)
		go func() { result <- Run(ctx, time.Second, hooks, a, b, newService("c", &events)) }()
		synctest.Wait()
		checkEvents(t, events, "start a", "start b")
		stop()
		if err := <-result; err != nil {
			t.Fatal(err)
		}
		checkEvents(t, events, "start a", "start b", "stop a", "close a")
	})
}

func TestGracefulDrain(t *testing.T) {
	const drainTimeout = 2 * time.Second
	synctest.Test(t, func(t *testing.T) {
		ctx, stop := context.WithCancel(t.Context())
		defer stop()
		var events []string
		a := newService("a", &events)
		b := newService("b", &events)
		hooks := Hooks{
			Ready:        func() { events = append(events, "ready") },
			DrainTimeout: func() { events = append(events, "timeout") },
		}
		result := make(chan error, 1)
		go func() { result <- Run(ctx, drainTimeout, hooks, a, b) }()
		synctest.Wait()
		checkEvents(t, events, "start a", "start b", "ready")
		stop()
		synctest.Wait()
		checkEvents(t, events, "start a", "start b", "ready", "stop b", "stop a")
		close(a.drained)
		time.Sleep(drainTimeout / 2)
		if b.work.Err() != nil {
			t.Fatal("work interrupted before draining")
		}
		close(b.drained)
		if err := <-result; err != nil {
			t.Fatal(err)
		}
		checkEvents(t, events,
			"start a", "start b", "ready",
			"stop b", "stop a",
			"close b", "close a",
		)
	})
}

func TestSharedDrainDeadline(t *testing.T) {
	const drainTimeout = 500 * time.Millisecond
	synctest.Test(t, func(t *testing.T) {
		ctx, stop := context.WithCancel(t.Context())
		defer stop()
		var events []string
		a := newService("a", &events)
		b := newService("b", &events)
		hooks := Hooks{Ready: stop, DrainTimeout: func() { events = append(events, "timeout") }}
		go func() {
			time.Sleep(drainTimeout / 2)
			close(a.drained)
		}()
		start := time.Now()
		if err := Run(ctx, drainTimeout, hooks, a, b); err != nil {
			t.Fatal(err)
		}
		if elapsed := time.Since(start); elapsed != drainTimeout {
			t.Errorf("shutdown took %v, want %v", elapsed, drainTimeout)
		}
		checkEvents(t, events,
			"start a", "start b",
			"stop b", "stop a",
			"timeout", "close b", "close a",
		)
	})
}
