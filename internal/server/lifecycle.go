// Package server coordinates startup and shutdown independently of transport.
package server

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"
)

// Component represents a service managed by Run.
type Component interface {
	// Start uses startup for initialization and work for admitted operations.
	// On failure it releases partial resources and returns startup.Err() if
	// cancellation alone stopped initialization.
	Start(startup, work context.Context) error
	// StopAccepting promptly closes external admission. Internal handoffs
	// needed by already accepted operations must remain available.
	StopAccepting()
	// Drained closes once admitted work no longer needs dependencies.
	Drained() <-chan struct{}
	// Close joins interrupted workers before releasing resources.
	Close() error
}

// Hooks reports lifecycle transitions synchronously to the caller.
type Hooks struct {
	Ready        func()
	DrainTimeout func()
}

// Run starts components in dependency order and shuts them down in reverse
// order. Cancellation requests a graceful shutdown, including during startup.
// drainTimeout bounds the shared drain period before work cancellation.
func Run(ctx context.Context, drainTimeout time.Duration, hooks Hooks, components ...Component) error {
	work, interrupt := context.WithCancel(context.WithoutCancel(ctx))
	defer interrupt()

	started, err := startComponents(ctx, work, components)
	if err == nil && ctx.Err() == nil {
		if hooks.Ready != nil {
			hooks.Ready()
		}
		<-ctx.Done()
	}

	for _, c := range slices.Backward(started) {
		c.StopAccepting()
	}
	drained := drain(started, drainTimeout)
	interrupt()
	if !drained && hooks.DrainTimeout != nil {
		hooks.DrainTimeout()
	}
	return errors.Join(err, closeComponents(started))
}

func startComponents(ctx, work context.Context, components []Component) ([]Component, error) {
	for i, c := range components {
		if ctx.Err() != nil {
			return components[:i], nil
		}
		if err := c.Start(ctx, work); err != nil {
			if err == ctx.Err() {
				return components[:i], nil
			}
			return components[:i], &failure{c, "startup", err}
		}
	}
	return components, nil
}

func drain(started []Component, drainTimeout time.Duration) bool {
	// Share one grace period across all components, independent of the signal.
	timer := time.NewTimer(drainTimeout)
	defer timer.Stop()
	for _, c := range started {
		select {
		case <-c.Drained():
		case <-timer.C:
			return false
		}
	}
	return true
}

func closeComponents(started []Component) error {
	var failures []error
	for _, c := range slices.Backward(started) {
		if err := c.Close(); err != nil {
			failures = append(failures, &failure{c, "shutdown", err})
		}
	}
	return errors.Join(failures...)
}

// Identify the component by its Go type so neither its state nor the
// underlying error text can leak into operator diagnostics.
type failure struct {
	component Component
	phase     string
	cause     error
}

func (f *failure) Error() string { return fmt.Sprintf("%T %s failed", f.component, f.phase) }
func (f *failure) Unwrap() error { return f.cause }
