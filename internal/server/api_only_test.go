//go:build !embedded

package server

import (
	"net/http/httptest"
	"testing"
)

func TestAPIOnlyBuild(t *testing.T) {
	handler := routes(t.Context(), nil, testNomadHealth(), &RegistrationHandler{}, nil)
	for _, path := range []string{"/", "/ui", "/ui/jobs", "/ui/register"} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 404 {
			t.Errorf("%s: status %d, want 404", path, w.Code)
		}
	}
}
