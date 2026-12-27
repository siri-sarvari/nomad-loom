package server

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"

	"github.com/siri-sarvari/nomad-loom/internal/config"
	"github.com/siri-sarvari/nomad-loom/internal/nomad"
	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

const (
	evaluationBusyMessage = "All evaluation slots are busy. Retry later."
	targetMismatchMessage = "The evaluated target changed. Evaluate the inputs again before registering."
)

var (
	errEvaluationBusy       = errors.New("evaluation capacity exhausted")
	errEvaluationFailed     = errors.New("evaluation failed")
	errRegistrationTimedOut = errors.New("registration timed out")
	errEvaluationTimedOut   = errors.New("evaluation timed out")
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
	Jobspec        string         `json:"jobspec"`
	Variables      jsontext.Value `json:"variables"`
	Label          *string        `json:"label"`
	Dependencies   []dependency   `json:"dependencies"`
	SetDefault     *bool          `json:"set_default"`
	ModifyIndex    jsontext.Value `json:"modify_index"`
	ReviewedTarget jsontext.Value `json:"reviewed_target"`
}

type targetRequest struct {
	Namespace string `json:"namespace"`
	JobID     string `json:"job_id"`
	Region    string `json:"region"`
}

func decodeReviewedTarget(raw jsontext.Value) (*nomad.Identity, bool) {
	if raw.Kind() != '{' {
		return nil, false
	}
	var target targetRequest
	if json.Unmarshal(raw, &target, json.RejectUnknownMembers(true)) != nil ||
		target.Namespace == "" || !nomad.ValidJobID(target.JobID) || target.Region == "" || nomad.ValidateNamespace(target.Namespace) != nil {
		return nil, false
	}
	return &nomad.Identity{Namespace: target.Namespace, JobID: target.JobID, Region: target.Region}, true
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
	if req.ReviewedTarget != nil {
		target, ok := decodeReviewedTarget(req.ReviewedTarget)
		if !ok {
			return registry.Registration{}, false
		}
		r.ReviewedTarget = target
	}
	if req.ModifyIndex != nil {
		index, ok := counter(req.ModifyIndex)
		if !ok {
			return registry.Registration{}, false
		}
		r.ModifyIndex = &index
	}
	for _, d := range req.Dependencies {
		version, ok := counter(d.Version)
		if !nomad.ValidJobID(d.JobID) || !ok {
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
	if r.URL.RawQuery != "" || r.URL.ForceQuery {
		writeError(w, 400, "invalid_request", "Remove query parameters.")
		return
	}
	if !requireJSON(w, r) {
		return
	}
	body, err := readRequestBody(w, r, ctx, h.limits.MaxRegistrationBodySize)
	if err == context.DeadlineExceeded {
		registrationError(w, errRegistrationTimedOut)
		return
	}
	if err != nil {
		bodyError(w, err)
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
	w.Header().Set("Location", fmt.Sprintf("/v1/jobs/%s/versions/%d?namespace=%s", id, pin.Version, url.QueryEscape(pin.Namespace)))
	writeJSON(w, http.StatusCreated, registeredVersion{pin.JobID, pin.Namespace, pin.Version})
}

func evaluationDiagnostic(err error) *inputDiagnostic {
	var evalErr *nomad.EvaluationError
	if !errors.As(err, &evalErr) || evalErr.Input == "" {
		return nil
	}
	diagnostic := &inputDiagnostic{Input: evalErr.Input}
	if evalErr.Line > 0 && evalErr.Column > 0 {
		line, column := evalErr.Line, evalErr.Column
		diagnostic.Line, diagnostic.Column = &line, &column
	}
	return diagnostic
}

func writeInvalidJobspec(w http.ResponseWriter, err error) {
	message := err.Error()
	var evalErr *nomad.EvaluationError
	if errors.As(err, &evalErr) {
		message = evalErr.Message
	}
	writeErrorDiagnostic(w, 400, "invalid_jobspec", message, evaluationDiagnostic(err))
}

func registrationError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errRegistrationTimedOut), errors.Is(err, context.DeadlineExceeded):
		writeError(w, 503, "registration_timeout", "Registration timed out before commit.")
	case errors.Is(err, errEvaluationBusy):
		writeError(w, 503, "evaluation_busy", evaluationBusyMessage)
	case errors.Is(err, registry.ErrBlankLabel):
		writeError(w, 400, "invalid_request", "Label cannot be blank.")
	case errors.Is(err, registry.ErrModifyIndexRequired):
		writeError(w, 400, "invalid_request", "Supply modify_index to change the default.")
	case errors.Is(err, registry.ErrModifyIndexConflict):
		writeError(w, 409, "modify_index_conflict", "Refresh the job before retrying.")
	case errors.Is(err, registry.ErrTargetMismatch):
		writeError(w, 409, "target_mismatch", targetMismatchMessage)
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
		writeInvalidJobspec(w, err)
	default:
		writeError(w, 500, "internal_error", "The registry could not complete the request.")
	}
}

func requireJSON(w http.ResponseWriter, r *http.Request) bool {
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" || len(r.Header.Values("Content-Type")) != 1 {
		writeError(w, 415, "unsupported_media_type", "Send application/json.")
		return false
	}
	return true
}

func bodyError(w http.ResponseWriter, err error) {
	if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
		writeError(w, 413, "request_too_large", "Request body exceeds the configured limit.")
	} else {
		writeError(w, 400, "invalid_request", "Cannot read request body.")
	}
}
