package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

func put(path, body string) *http.Request {
	r := httptest.NewRequest("PUT", path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	return r
}

func TestEditJob(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	body := `{"jobspec":"job \"catalog%2Eapi\" {\n namespace = \"team\"\n task \"server\" { driver = \"docker\" }\n}"}`
	for range 2 {
		c.check(t, post(body), true, 201)
	}
	const path = "/v1/jobs/catalog%252Eapi"
	const label = "/versions/1/label"
	edit := func(suffix, body string) {
		t.Helper()
		w := c.check(t, put(path+suffix+"?namespace=team", body), true, 204)
		if w.Body.Len() != 0 || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("unexpected edit response %v %s", w.Header(), w.Body)
		}
	}
	edit("/default", `{"version":2,"modify_index":2}`)
	edit("/default", `{"version":2,"modify_index":3}`)
	edit(label, `{"label":" old ","modify_index":3}`)
	check := func(index int64, cleared bool) {
		t.Helper()
		w := c.check(t, httptest.NewRequest("GET", path+"?namespace=team", nil), true, 200)
		var j registry.Job
		if err := json.Unmarshal(w.Body.Bytes(), &j); err != nil || j.ModifyIndex != index || j.DefaultVersion != 2 || j.VersionCount != 2 {
			t.Fatalf("unexpected job %s, %v", w.Body, err)
		}
		w = c.check(t, httptest.NewRequest("GET", path+"/versions/1?namespace=team", nil), true, 200)
		var v registry.VersionDetail
		if err := json.Unmarshal(w.Body.Bytes(), &v); err != nil || (v.Label == nil) != cleared || v.Label != nil && *v.Label != " old " {
			t.Fatalf("unexpected version %s, %v", w.Body, err)
		}
	}
	check(4, false)
	c.reject(t, db, put(path+label+"?namespace=team", `{"modify_index":4}`), false, 400, "invalid_request")
	edit(label, `{"label":null,"modify_index":4}`)
	check(5, true)
}

func TestRejectedEdits(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	c.check(t, post(databaseBody), true, 201)
	const selectPath = "/v1/jobs/database/default"
	const labelPath = "/v1/jobs/database/versions/1/label"
	const selection = `{"version":1,"modify_index":1}`
	const update = `{"label":"private-marker","modify_index":1}`
	for _, tc := range []struct {
		path, body string
		valid      bool
		status     int
		code       string
	}{
		{selectPath, `{"version":1}`, false, 400, "invalid_request"},
		{selectPath, `{"version":1.5,"modify_index":1}`, false, 400, "invalid_request"},
		{selectPath, `{"version":1,"modify_index":2}`, true, 409, "modify_index_conflict"},
		{selectPath, `{"version":2,"modify_index":1}`, true, 404, "version_not_found"},
		{selectPath + "?namespace=other", selection, true, 404, "job_not_found"},
		{selectPath + "?extra=1", selection, true, 400, "invalid_request"},
		{labelPath, `{"label":null}`, false, 400, "invalid_request"},
		{labelPath, `{"label":" ","modify_index":1}`, false, 400, "invalid_request"},
		{labelPath, `{"label":42,"modify_index":1}`, false, 400, "invalid_request"},
		{labelPath, `{"label":null,"modify_index":1,"version":1}`, false, 400, "invalid_request"},
		{labelPath, `{"label":null,"modify_index":2}`, true, 409, "modify_index_conflict"},
		{"/v1/jobs/database/versions/2/label", update, true, 404, "version_not_found"},
		{"/v1/jobs/database/versions/0/label", update, false, 400, "invalid_request"},
		{"/v1/jobs/a%2Fb/default", selection, false, 400, "invalid_request"},
		{"/v1/jobs/a%2Fb/versions/1/label", update, false, 400, "invalid_request"},
	} {
		c.reject(t, db, put(tc.path, tc.body), tc.valid, tc.status, tc.code)
	}
	r := put(selectPath, selection)
	r.Header.Set("Content-Type", "text/plain")
	c.reject(t, db, r, false, 415, "unsupported_media_type")

	if _, err := db.ExecContext(t.Context(), `CREATE TRIGGER reject BEFORE UPDATE ON jobs
		BEGIN SELECT RAISE(ABORT, 'private-marker'); END`); err != nil {
		t.Fatal(err)
	}
	c.reject(t, db, put(labelPath, update), true, 500, "internal_error")
}

func TestEditSize(t *testing.T) {
	store, db := registrationStore(t)
	handler := &RegistrationHandler{}
	handler.limits.MaxRegistrationBodySize = 64
	c := loadContract(t, routes(t.Context(), store.Ready, testNomadHealth(), handler, store))
	for path, body := range map[string]string{
		"/v1/jobs/api/default":          `{"version":1,"modify_index":1}`,
		"/v1/jobs/api/versions/1/label": `{"label":null,"modify_index":1}`,
	} {
		r := put(path, body+strings.Repeat(" ", 65-len(body)))
		r.ContentLength = -1
		c.reject(t, db, r, true, 413, "request_too_large")
	}
}
