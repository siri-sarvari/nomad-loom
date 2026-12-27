package server

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/getkin/kin-openapi/openapi3filter"
	"github.com/getkin/kin-openapi/routers"
	"github.com/getkin/kin-openapi/routers/legacy"
)

type contract struct {
	router  routers.Router
	handler http.Handler
}

func loadContract(t *testing.T, handler http.Handler) contract {
	t.Helper()
	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	router, err := legacy.NewRouter(doc)
	if err != nil {
		t.Fatal(err)
	}
	return contract{router, handler}
}

// Schema-valid requests can still fail domain checks or exceed server limits.
func (c contract) check(t *testing.T, r *http.Request, valid bool, status int) *httptest.ResponseRecorder {
	t.Helper()
	// The legacy router splits URL.Path on slashes. Match escaped segments on a
	// copy so single-decoded path parameters retain encoded separators for schema
	// validation and rejection.
	match := r.Clone(r.Context())
	match.URL.Path = r.URL.EscapedPath()
	route, params, err := c.router.FindRoute(match)
	if err != nil {
		t.Fatal(err)
	}
	for name, raw := range params {
		params[name], err = url.PathUnescape(raw)
		if err != nil {
			t.Fatal(err)
		}
	}
	input := &openapi3filter.RequestValidationInput{Request: r, Route: route, PathParams: params,
		// Applying defaults can rewrite the body, masking explicit nulls and changing its size.
		Options: &openapi3filter.Options{SkipSettingDefaults: true},
	}
	// The validator restores the body with a known length even for streamed requests.
	length := r.ContentLength
	err = openapi3filter.ValidateRequest(t.Context(), input)
	r.ContentLength = length
	if (err == nil) != valid {
		t.Fatalf("want schema validity %t, validation error: %v", valid, err)
	}
	w := httptest.NewRecorder()
	c.handler.ServeHTTP(w, r)
	if w.Code != status {
		t.Fatalf("got %d %s, want %d", w.Code, w.Body, status)
	}
	response := &openapi3filter.ResponseValidationInput{
		RequestValidationInput: input, Status: w.Code, Header: w.Header(),
		Options: &openapi3filter.Options{IncludeResponseStatus: true},
	}
	if err := openapi3filter.ValidateResponse(t.Context(), response.SetBodyBytes(w.Body.Bytes())); err != nil {
		t.Fatal(err)
	}
	return w
}
