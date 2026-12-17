package main

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"time"
)

const drainTimeout = 30 * time.Second

// Components start in dependency order. Start must undo partial initialization
// on failure. Errors must identify the component without including user input.
type component interface {
	// Start receives a work context that survives the shutdown signal.
	Start(work context.Context) error
	// StopAccepting prevents new work without waiting for existing work.
	StopAccepting()
	// Drained closes when all admitted work has finished.
	Drained() <-chan struct{}
	// Close joins any interrupted workers before releasing resources.
	Close() error
}

func serve(ctx context.Context, logger *slog.Logger, stdout io.Writer, components ...component) int {
	work, interrupt := context.WithCancel(context.WithoutCancel(ctx))
	defer interrupt()

	var started []component
	code := 0
	for i, c := range components {
		if ctx.Err() != nil {
			break
		}
		if err := c.Start(work); err != nil {
			logger.Error("component startup failed", "reason", safeReason(err.Error()))
			code = 1
			break
		}
		started = components[:i+1]
	}
	if code == 0 && ctx.Err() == nil {
		fmt.Fprintln(stdout, "Nomad Loom")
		<-ctx.Done()
	}

	for _, c := range slices.Backward(started) {
		c.StopAccepting()
	}
	// All components share one grace period, independent of the signal.
	deadline, cancel := context.WithTimeout(context.Background(), drainTimeout)
	defer cancel()
drain:
	for _, c := range started {
		select {
		case <-c.Drained():
		case <-deadline.Done():
			logger.Warn("shutdown deadline reached, interrupting remaining work")
			break drain
		}
	}
	interrupt()
	for _, c := range slices.Backward(started) {
		if err := c.Close(); err != nil {
			logger.Error("component shutdown failed", "reason", safeReason(err.Error()))
			code = 1
		}
	}
	return code
}
