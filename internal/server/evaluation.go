package server

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"net/http"

	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

type evaluationRequest struct {
	Jobspec   string         `json:"jobspec"`
	Variables jsontext.Value `json:"variables"`
}

type evaluatedTarget struct {
	JobID     string `json:"job_id"`
	Namespace string `json:"namespace"`
	Region    string `json:"region"`
}

func decodeEvaluation(body []byte) (jobspec, variables []byte, ok bool) {
	req := evaluationRequest{Variables: jsontext.Value("{}")}
	if json.Unmarshal(body, &req, json.RejectUnknownMembers(true)) != nil ||
		req.Jobspec == "" || req.Variables.Kind() != '{' {
		return nil, nil, false
	}
	return []byte(req.Jobspec), req.Variables, true
}

func evaluationHandler(h *RegistrationHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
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
			evaluationError(w, errEvaluationTimedOut)
			return
		}
		if err != nil {
			bodyError(w, err)
			return
		}
		jobspec, variables, ok := decodeEvaluation(body)
		if !ok {
			writeError(w, 400, "invalid_request", "Check the evaluation JSON and field types.")
			return
		}
		id, err := registry.Evaluate(ctx, limitedEvaluator{ctx, h}, jobspec, variables)
		if err != nil {
			evaluationError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, evaluatedTarget{JobID: id.JobID, Namespace: id.Namespace, Region: id.Region})
	}
}

func evaluationError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errEvaluationTimedOut), errors.Is(err, context.DeadlineExceeded):
		writeError(w, 503, "evaluation_timeout", "Evaluation timed out.")
	case errors.Is(err, errEvaluationBusy):
		writeError(w, 503, "evaluation_busy", evaluationBusyMessage)
	case errors.Is(err, registry.ErrInvalidRegistration) && !errors.Is(err, errEvaluationFailed):
		writeInvalidJobspec(w, err)
	default:
		writeError(w, 500, "internal_error", "The registry could not complete the request.")
	}
}
