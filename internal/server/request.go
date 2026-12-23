package server

import (
	"context"
	"io"
	"net/http"
	"time"
)

// readRequestBody interrupts a blocked body read when the request deadline
// expires without extending the listener's read deadline.
func readRequestBody(w http.ResponseWriter, r *http.Request, ctx context.Context, limit int64) ([]byte, error) {
	controller := http.NewResponseController(w)
	interrupted := make(chan struct{})
	stop := context.AfterFunc(ctx, func() {
		controller.SetReadDeadline(time.Now())
		close(interrupted)
	})
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	if !stop() {
		<-interrupted
	}
	// A failed body read can also cancel the HTTP request context.
	// Only the request deadline takes precedence over that read error.
	if ctx.Err() == context.DeadlineExceeded {
		return nil, context.DeadlineExceeded
	}
	if err != nil {
		return nil, err
	}
	return body, nil
}
