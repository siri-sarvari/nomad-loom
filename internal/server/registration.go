package server

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/siri-sarvari/nomad-loom/internal/config"
	"github.com/siri-sarvari/nomad-loom/internal/nomad"
	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

var (
	errEvaluationBusy   = errors.New("evaluation capacity exhausted")
	errEvaluationFailed = errors.New("evaluation failed")
)

// RegistrationHandler owns evaluation capacity for one server.
type RegistrationHandler struct {
	limits    config.Registry
	evaluator registry.JobEvaluator
	store     registry.RegistrationStore
	slots     chan struct{}
	workers   sync.WaitGroup
}

func NewRegistrationHandler(limits config.Registry, evaluator registry.JobEvaluator, store registry.RegistrationStore) *RegistrationHandler {
	return &RegistrationHandler{limits: limits, evaluator: evaluator, store: store, slots: make(chan struct{}, limits.MaxConcurrentEvaluations)}
}

type limitedEvaluator struct {
	ctx     context.Context
	handler *RegistrationHandler
}

func (e limitedEvaluator) Evaluate(source, variables []byte) (nomad.Identity, error) {
	h := e.handler
	select {
	case h.slots <- struct{}{}:
	default:
		return nomad.Identity{}, errEvaluationBusy
	}

	// jobspec2 cannot be interrupted. Only evaluation may outlive the request.
	// Keep its slot until it finishes and never block delivering a late result.
	type result struct {
		id  nomad.Identity
		err error
	}
	done := make(chan result, 1)
	h.workers.Go(func() {
		var r result
		defer func() {
			// net/http cannot recover panics in a separate goroutine.
			if recover() != nil {
				r = result{err: errEvaluationFailed}
			}
			<-h.slots
			done <- r
		}()
		r.id, r.err = h.evaluator.Evaluate(source, variables)
	})
	select {
	case <-e.ctx.Done():
		return nomad.Identity{}, e.ctx.Err()
	case r := <-done:
		return r.id, r.err
	}
}

type dependency struct {
	JobID   string         `json:"job_id"`
	Version jsontext.Value `json:"version"`
}

type registrationRequest struct {
	Jobspec      string         `json:"jobspec"`
	Variables    jsontext.Value `json:"variables"`
	Label        *string        `json:"label"`
	Dependencies []dependency   `json:"dependencies"`
	SetDefault   *bool          `json:"set_default"`
	ModifyIndex  jsontext.Value `json:"modify_index"`
}

func decodeRegistration(body []byte) (registry.Registration, bool) {
	// Non-null defaults distinguish omitted fields from explicit JSON null.
	var req registrationRequest
	req.SetDefault = new(false)
	req.Variables = jsontext.Value("{}")
	req.Dependencies = []dependency{}
	if json.Unmarshal(body, &req, json.RejectUnknownMembers(true)) != nil ||
		req.Jobspec == "" || req.Variables.Kind() != '{' || req.SetDefault == nil || req.Dependencies == nil {
		return registry.Registration{}, false
	}
	r := registry.Registration{Jobspec: []byte(req.Jobspec), Variables: req.Variables, Label: req.Label, SetDefault: *req.SetDefault}
	if req.ModifyIndex != nil {
		index, ok := counter(req.ModifyIndex)
		if !ok {
			return registry.Registration{}, false
		}
		r.ModifyIndex = &index
	}
	for _, d := range req.Dependencies {
		version, ok := counter(d.Version)
		if d.JobID == "" || !ok {
			return registry.Registration{}, false
		}
		r.Dependencies = append(r.Dependencies, registry.Dependency{JobID: d.JobID, Version: version})
	}
	return r, true
}

// OpenAPI integers include 1.0 and 1e0. Work in decimal so a fraction
// cannot round to a valid version or modification index.
func counter(raw jsontext.Value) (int64, bool) {
	if raw.Kind() != '0' {
		return 0, false
	}
	number := string(raw)
	var exponent int64
	if i := strings.IndexAny(number, "eE"); i >= 0 {
		var err error
		exponent, err = strconv.ParseInt(number[i+1:], 10, 32)
		if err != nil {
			return 0, false
		}
		number = number[:i]
	}
	whole, fraction, _ := strings.Cut(number, ".")
	digits := strings.TrimLeft(whole+fraction, "0")
	significant := strings.TrimRight(digits, "0")
	places := int64(len(digits)-len(fraction)) + exponent
	// MaxCounter has 16 decimal digits. Bound padding before allocating.
	if significant == "" || places < int64(len(significant)) || places > 16 {
		return 0, false
	}
	n, err := strconv.ParseInt(significant+strings.Repeat("0", int(places)-len(significant)), 10, 64)
	return n, err == nil && n >= 1 && n <= registry.MaxCounter
}

type registeredVersion struct {
	JobID     string `json:"job_id"`
	Namespace string `json:"namespace"`
	Version   int64  `json:"version"`
}

func (h *RegistrationHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), h.limits.RegistrationTimeout)
	defer cancel()
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	if r.URL.RawQuery != "" || r.URL.ForceQuery {
		writeError(w, 400, "invalid_request", "Remove query parameters.")
		return
	}
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" || len(r.Header.Values("Content-Type")) != 1 {
		writeError(w, 415, "unsupported_media_type", "Send application/json.")
		return
	}
	// Interrupt a blocked body read without extending the listener's read deadline.
	controller := http.NewResponseController(w)
	interrupted := make(chan struct{})
	stop := context.AfterFunc(ctx, func() {
		controller.SetReadDeadline(time.Now())
		close(interrupted)
	})
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, h.limits.MaxRegistrationBodySize))
	if !stop() {
		<-interrupted
	}
	// A failed body read can also cancel the HTTP request context.
	// Only the registration deadline takes precedence over that read error.
	if ctx.Err() == context.DeadlineExceeded {
		registrationError(w, context.DeadlineExceeded)
		return
	}
	if err != nil {
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
			writeError(w, 413, "request_too_large", "Registration body exceeds the configured limit.")
		} else {
			writeError(w, 400, "invalid_request", "Cannot read request body.")
		}
		return
	}
	registration, ok := decodeRegistration(body)
	if !ok {
		writeError(w, 400, "invalid_request", "Check the registration JSON and field types.")
		return
	}
	pin, err := registry.Register(ctx, limitedEvaluator{ctx, h}, h.store, registration)
	if err != nil {
		registrationError(w, err)
		return
	}
	id := url.PathEscape(pin.JobID)
	if id == "." || id == ".." {
		id = strings.ReplaceAll(id, ".", "%2E")
	}
	w.Header().Set("Location", fmt.Sprintf("/v1/jobs/%s/versions/%d?namespace=%s", id, pin.Version, url.QueryEscape(pin.Namespace)))
	w.WriteHeader(http.StatusCreated)
	json.MarshalWrite(w, registeredVersion{pin.JobID, pin.Namespace, pin.Version})
}

func registrationError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		writeError(w, 503, "registration_timeout", "Registration timed out before commit.")
	case errors.Is(err, errEvaluationBusy):
		writeError(w, 503, "evaluation_busy", "All evaluation slots are busy. Retry later.")
	case errors.Is(err, registry.ErrBlankLabel):
		writeError(w, 400, "invalid_request", "Label cannot be blank.")
	case errors.Is(err, registry.ErrModifyIndexRequired):
		writeError(w, 400, "invalid_request", "Supply modify_index to change the default.")
	case errors.Is(err, registry.ErrModifyIndexConflict):
		writeError(w, 409, "modify_index_conflict", "Refresh the job before retrying.")
	case errors.Is(err, registry.ErrInvalidDependencies):
		writeError(w, 400, "invalid_dependencies", "Check for duplicate pins and dependency cycles.")
	case errors.Is(err, registry.ErrDependencyNotFound):
		writeError(w, 409, "dependency_not_found", "A required job version is missing.")
	case errors.Is(err, registry.ErrDependencyConflict):
		message := "The graph requires different versions of one job."
		if conflict, ok := errors.AsType[*registry.VersionConflict](err); ok {
			message = conflict.Error()
		}
		writeError(w, 409, "dependency_conflict", message)
	case errors.Is(err, registry.ErrInvalidRegistration) && !errors.Is(err, errEvaluationFailed):
		writeError(w, 400, "invalid_jobspec", err.Error())
	default:
		writeError(w, 500, "internal_error", "The registry could not complete the request.")
	}
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	w.WriteHeader(status)
	json.MarshalWrite(w, struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	}{code, message})
}
