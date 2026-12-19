package server

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"io"
	"net/http"

	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

func editRoutes(mux *http.ServeMux, store registry.Editor, limit int64) {
	mux.HandleFunc("DELETE /v1/jobs/", func(w http.ResponseWriter, r *http.Request) {
		if len(jobPath(r)) != 1 {
			http.NotFound(w, r)
			return
		}
		p, index, ok := jobTarget(r)
		if !ok {
			writeError(w, 400, "invalid_request", "Check the namespace, job ID and required modify_index.")
			return
		}
		if _, err := io.ReadFull(r.Body, make([]byte, 1)); err != io.EOF {
			writeError(w, 400, "invalid_request", "Send no body when unregistering a job.")
			return
		}
		if err := store.Unregister(r.Context(), p.JobKey, index); err != nil {
			jobError(w, err)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("PUT /v1/jobs/", func(w http.ResponseWriter, r *http.Request) {
		parts := jobPath(r)
		switch {
		case len(parts) == 2 && parts[1] == "default":
		case len(parts) == 4 && parts[1] == "versions" && parts[3] == "label":
			r.SetPathValue("version", parts[2])
		default:
			http.NotFound(w, r)
			return
		}
		p, _, ok := jobTarget(r)
		if !ok {
			writeError(w, 400, "invalid_request", "Check the namespace, job ID and version.")
			return
		}
		if !requireJSON(w, r) {
			return
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
		if err != nil {
			bodyError(w, err)
			return
		}
		if p.Version == 0 {
			var req struct {
				Version     jsontext.Value `json:"version"`
				ModifyIndex jsontext.Value `json:"modify_index"`
			}
			err = json.Unmarshal(body, &req, json.RejectUnknownMembers(true))
			version, valid := counter(req.Version)
			index, ok := counter(req.ModifyIndex)
			if err != nil || !valid || !ok {
				writeError(w, 400, "invalid_request", "Supply version and modify_index as positive integers.")
				return
			}
			p.Version = version
			err = store.SetDefault(r.Context(), p, index)
		} else {
			var req struct {
				Label       jsontext.Value `json:"label"`
				ModifyIndex jsontext.Value `json:"modify_index"`
			}
			err = json.Unmarshal(body, &req, json.RejectUnknownMembers(true))
			index, ok := counter(req.ModifyIndex)
			var label *string
			// Only explicit null clears the label. An omitted field has no JSON value.
			if err != nil || !ok || json.Unmarshal(req.Label, &label) != nil {
				writeError(w, 400, "invalid_request", "Supply label as text or null and a positive modify_index.")
				return
			}
			err = store.SetLabel(r.Context(), p, index, label)
		}
		if err != nil {
			jobError(w, err)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusNoContent)
	})
}
