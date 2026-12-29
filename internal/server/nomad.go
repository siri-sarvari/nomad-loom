package server

import (
	"context"
	"net/http"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
)

// NomadHealth supplies the shared Nomad integration observation.
type NomadHealth interface {
	Snapshot(context.Context) nomad.Status
}

func nomadRoutes(mux *http.ServeMux, health NomadHealth) {
	mux.HandleFunc("GET /health/nomad", func(w http.ResponseWriter, r *http.Request) {
		if health.Snapshot(r.Context()).Status != nomad.StatusOnline {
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
		writeJSON(w, http.StatusOK, health.Snapshot(r.Context()))
	})
}
