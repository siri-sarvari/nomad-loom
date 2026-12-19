package server

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

func inspectionRoutes(mux *http.ServeMux, reader registry.Reader) {
	mux.HandleFunc("GET /v1/jobs", inspect(func(ctx context.Context, p registry.Pin) (any, error) {
		return reader.ListJobs(ctx, p.Namespace)
	}))
	mux.HandleFunc("GET /v1/jobs/{job_id}", inspect(func(ctx context.Context, p registry.Pin) (any, error) {
		return reader.GetJob(ctx, p.JobKey)
	}))
	mux.HandleFunc("GET /v1/jobs/{job_id}/versions", inspect(func(ctx context.Context, p registry.Pin) (any, error) {
		return reader.ListVersions(ctx, p.JobKey)
	}))
	mux.HandleFunc("GET /v1/jobs/{job_id}/versions/{version}", inspect(func(ctx context.Context, p registry.Pin) (any, error) {
		return reader.GetVersion(ctx, p)
	}))
	mux.HandleFunc("GET /v1/jobs/{job_id}/versions/{version}/source", inspect(func(ctx context.Context, p registry.Pin) (any, error) {
		source, err := reader.GetSource(ctx, p)
		if err != nil {
			return nil, err
		}
		return struct {
			Jobspec   string         `json:"jobspec"`
			Variables jsontext.Value `json:"variables"`
		}{string(source.Jobspec), source.Variables}, nil
	}))
}

func inspectionTarget(r *http.Request) (registry.Pin, bool) {
	var p registry.Pin
	p.Namespace = "default"
	if r.URL.RawQuery != "" || r.URL.ForceQuery {
		query, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil || strings.Contains(r.URL.RawQuery, "&") || len(query) != 1 || nomad.ValidateNamespace(query.Get("namespace")) != nil {
			return p, false
		}
		p.Namespace = query.Get("namespace")
	}
	p.JobID = r.PathValue("job_id")
	if p.JobID != "" && (!utf8.ValidString(p.JobID) || !nomad.ValidJobID(p.JobID)) {
		return p, false
	}
	if raw := r.PathValue("version"); raw != "" {
		n, err := strconv.ParseUint(raw, 10, 64)
		if err != nil || n == 0 || n > registry.MaxCounter {
			return p, false
		}
		p.Version = int64(n)
	}
	return p, true
}

func inspect(read func(context.Context, registry.Pin) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json")
		p, ok := inspectionTarget(r)
		if !ok {
			writeError(w, 400, "invalid_request", "Check the namespace, job ID and version.")
			return
		}
		result, err := read(r.Context(), p)
		switch {
		case errors.Is(err, registry.ErrJobNotFound):
			writeError(w, 404, "job_not_found", "Job not found in this namespace.")
		case errors.Is(err, registry.ErrVersionNotFound):
			writeError(w, 404, "version_not_found", "The requested version does not exist.")
		case err != nil:
			writeError(w, 500, "internal_error", "The registry could not complete the request.")
		default:
			json.MarshalWrite(w, result)
		}
	}
}
