package server

import (
	"context"
	"encoding/json/jsontext"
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
	job := inspect(func(ctx context.Context, p registry.Pin) (any, error) {
		return reader.GetJob(ctx, p.JobKey)
	})
	versions := inspect(func(ctx context.Context, p registry.Pin) (any, error) {
		return reader.ListVersions(ctx, p.JobKey)
	})
	version := inspect(func(ctx context.Context, p registry.Pin) (any, error) {
		return reader.GetVersion(ctx, p)
	})
	getSource := inspect(func(ctx context.Context, p registry.Pin) (any, error) {
		source, err := reader.GetSource(ctx, p)
		if err != nil {
			return nil, err
		}
		variables := jsontext.Value(source.Variables)
		if len(source.Jobspec) == 0 || variables.Kind() != '{' {
			return nil, errors.New("invalid stored source")
		}
		return struct {
			Jobspec   string         `json:"jobspec"`
			Variables jsontext.Value `json:"variables"`
		}{string(source.Jobspec), variables}, nil
	})

	mux.HandleFunc("GET /v1/jobs/", func(w http.ResponseWriter, r *http.Request) {
		parts := jobPath(r)
		if parts == nil {
			http.NotFound(w, r)
			return
		}
		if len(parts) == 1 {
			job(w, r)
			return
		}
		if parts[1] != "versions" {
			http.NotFound(w, r)
			return
		}
		switch {
		case len(parts) == 2:
			versions(w, r)
		case len(parts) == 3:
			r.SetPathValue("version", parts[2])
			version(w, r)
		case len(parts) == 4 && parts[3] == "source":
			r.SetPathValue("version", parts[2])
			getSource(w, r)
		default:
			http.NotFound(w, r)
		}
	})
}

func jobPath(r *http.Request) []string {
	// ServeMux treats a single decoded slash as a trailing slash. Split
	// before decoding so encoded separators never change the route.
	// Skip the matched /v1/jobs/ prefix and keep one extra segment
	// to reject paths beyond {job_id}/versions/{version}/source or /label.
	const prefixSegments = 3
	parts := strings.SplitN(r.URL.EscapedPath(), "/", prefixSegments+5)[prefixSegments:]
	for i, raw := range parts {
		value, err := url.PathUnescape(raw)
		if err != nil || value == "" {
			return nil
		}
		parts[i] = value
	}
	r.SetPathValue("job_id", parts[0])
	return parts
}

func jobTarget(r *http.Request) (registry.Pin, bool) {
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
		p, ok := jobTarget(r)
		if !ok {
			writeError(w, 400, "invalid_request", "Check the namespace, job ID and version.")
			return
		}
		result, err := read(r.Context(), p)
		if err != nil {
			jobError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, result)
	}
}

func jobError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, registry.ErrJobNotFound):
		writeError(w, 404, "job_not_found", "Job not found in this namespace.")
	case errors.Is(err, registry.ErrVersionNotFound):
		writeError(w, 404, "version_not_found", "The requested version does not exist.")
	case errors.Is(err, registry.ErrModifyIndexConflict):
		writeError(w, 409, "modify_index_conflict", "Refresh the job before retrying.")
	case errors.Is(err, registry.ErrBlankLabel):
		writeError(w, 400, "invalid_request", "Label cannot be blank.")
	default:
		writeError(w, 500, "internal_error", "The registry could not complete the request.")
	}
}
