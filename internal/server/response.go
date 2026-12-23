package server

import (
	"encoding/json/v2"
	"net/http"
)

type inputDiagnostic struct {
	Input  string `json:"input"`
	Line   *int   `json:"line,omitempty"`
	Column *int   `json:"column,omitempty"`
}

type errorResponse struct {
	Code       string           `json:"code"`
	Message    string           `json:"message"`
	Diagnostic *inputDiagnostic `json:"diagnostic,omitempty"`
}

// Encode before committing the HTTP status. Use fixed responses on failure
// so neither partial input nor encoder diagnostics reach the client.
func writeJSON(w http.ResponseWriter, status int, value any) {
	body, err := json.Marshal(value)
	if err != nil {
		if status == http.StatusCreated {
			// Registration has already committed, and the identity may be invalid.
			w.Header().Del("Location")
			body = []byte(`{"code":"internal_error","message":"The version was registered but the response could not be encoded. Do not retry the registration."}`)
		} else {
			body = []byte(`{"code":"internal_error","message":"The registry could not complete the request."}`)
		}
		status = http.StatusInternalServerError
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	// A transport failure here cannot be reported with another response.
	w.Write(body)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeErrorDiagnostic(w, status, code, message, nil)
}

func writeErrorDiagnostic(w http.ResponseWriter, status int, code, message string, diagnostic *inputDiagnostic) {
	writeJSON(w, status, errorResponse{Code: code, Message: message, Diagnostic: diagnostic})
}
