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
	mux.HandleFunc("GET /v1/namespaces", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RawQuery != "" || r.URL.ForceQuery {
			writeError(w, 400, "invalid_request", "Remove query parameters.")
			return
		}
		namespaces, err := reader.ListNamespaces(r.Context())
		if err != nil {
			jobError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, namespaces)
	})
	mux.HandleFunc("GET /v1/jobs", inspect(func(ctx context.Context, p registry.Pin) (any, error) {
		return reader.ListJobs(ctx, p.Namespace)
	}))
	job := inspect(func(ctx context.Context, p registry.Pin) (any, error) {
		return reader.GetJob(ctx, p.JobKey)
	})
	versions := inspect(func(ctx context.Context, p registry.Pin) (any, error) {
		return reader.ListVersions(ctx, p.JobKey)
	})
	dependents := inspect(func(ctx context.Context, p registry.Pin) (any, error) {
		return reader.ListDependents(ctx, p.JobKey)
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
		if len(parts) == 2 && parts[1] == "dependents" {
			dependents(w, r)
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
	// ServeMux treats a single decoded slash as a trailing slash. Split the
	// escaped path so each segment is decoded once before routing and validation;
	// unsupported encoded slashes stay one invalid ID segment instead of changing
	// the route. Skip the matched /v1/jobs/ prefix and keep one extra segment to
	// reject paths beyond {job_id}/versions/{version}/source or /label.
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

func urlCounter(raw string) (int64, bool) {
	n, err := strconv.ParseUint(raw, 10, 64)
	return int64(n), err == nil && n > 0 && n <= registry.MaxCounter
}

func jobTarget(r *http.Request) (registry.Pin, int64, bool) {
	var p registry.Pin
	var index int64
	p.Namespace = "default"
	query, err := url.ParseQuery(r.URL.RawQuery)
	// Each declared parameter may occur once. Count empty fields too.
	if err != nil || (r.URL.RawQuery != "" || r.URL.ForceQuery) && len(query) != strings.Count(r.URL.RawQuery, "&")+1 {
		return p, 0, false
	}
	if query.Has("namespace") {
		p.Namespace = query.Get("namespace")
		if nomad.ValidateNamespace(p.Namespace) != nil {
			return p, 0, false
		}
		query.Del("namespace")
	}
	if r.Method == http.MethodDelete {
		var ok bool
		index, ok = urlCounter(query.Get("modify_index"))
		if !ok {
			return p, 0, false
		}
		query.Del("modify_index")
	}
	p.JobID = r.PathValue("job_id")
	if len(query) != 0 || p.JobID != "" && (!utf8.ValidString(p.JobID) || !nomad.ValidJobID(p.JobID)) {
		return p, 0, false
	}
	if raw := r.PathValue("version"); raw != "" {
		var ok bool
		p.Version, ok = urlCounter(raw)
		if !ok {
			return p, 0, false
		}
	}
	return p, index, true
}

func inspect(read func(context.Context, registry.Pin) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p, _, ok := jobTarget(r)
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
	case errors.Is(err, registry.ErrJobReferenced):
		writeError(w, 409, "job_referenced", "Another registered version still references this job.")
	case errors.Is(err, registry.ErrBlankLabel):
		writeError(w, 400, "invalid_request", "Label cannot be blank.")
	default:
		writeError(w, 500, "internal_error", "The registry could not complete the request.")
	}
}
