package server

import (
	"context"
	"net/http"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
)

// NomadRuntime supplies the configured integration scope and shared observation.
type NomadRuntime interface {
	Snapshot(context.Context) nomad.Status
	Region() string
	ClusterEpoch() string
}

func nomadRoutes(mux *http.ServeMux, runtime NomadRuntime) {
	mux.HandleFunc("GET /health/nomad", func(w http.ResponseWriter, r *http.Request) {
		if runtime.Snapshot(r.Context()).Status != nomad.StatusOnline {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
	})
	mux.HandleFunc("GET /v1/nomad/status", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RawQuery != "" || r.URL.ForceQuery {
			writeError(w, http.StatusBadRequest, "invalid_request", "Remove query parameters.")
			return
		}
		writeJSON(w, http.StatusOK, runtime.Snapshot(r.Context()))
	})
}
