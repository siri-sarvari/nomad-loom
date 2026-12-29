package server

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

func TestListNamespaces(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	const path = "/v1/namespaces"
	check := func(want ...string) {
		t.Helper()
		before := dataVersion(t, db)
		w := c.check(t, httptest.NewRequest("GET", path, nil), true, 200)
		var got []string
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || got == nil || !slices.Equal(got, want) {
			t.Fatalf("namespaces %s, want %v", w.Body, want)
		}
		if dataVersion(t, db) != before {
			t.Fatal("listing namespaces changed the registry")
		}
	}

	check()
	registerWithNamespace(t, c, "production", "api")
	registerWithNamespace(t, c, "default", "api")
	registerWithNamespace(t, c, "development", "api")
	check("default", "development", "production")
	c.check(t, httptest.NewRequest("DELETE", "/v1/jobs/api?modify_index=1", nil), true, 204)
	check("development", "production")
	for _, query := range []string{"?", "?namespace=default", "?unknown=value"} {
		c.reject(t, db, httptest.NewRequest("GET", path+query, nil), true, 400, "invalid_request")
	}
}

func TestInspectRegistry(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	get := func(path string, dst any) {
		t.Helper()
		w := c.check(t, httptest.NewRequest("GET", "/v1/jobs"+path, nil), true, 200)
		if !strings.Contains(path, "/source") && (strings.Contains(w.Body.String(), "private-marker") || strings.Contains(w.Body.String(), "9007199254740993")) {
			t.Fatal("metadata exposed source inputs")
		}
		if err := json.Unmarshal(w.Body.Bytes(), dst); err != nil {
			t.Fatal(err)
		}
	}
	var jobs []registry.Job
	get("", &jobs)
	if jobs == nil || len(jobs) != 0 {
		t.Fatal("expected empty registry")
	}

	original := "# private-marker café\r\n" + `variable "serial" { type = number }
job "database" {
 task "server" { driver = "docker" }
}
`
	const variables = `{"serial":9007199254740993}`
	c.check(t, post(fmt.Sprintf(`{"jobspec":%q,"variables":%s}`, original, variables)), true, 201)
	c.check(t, post(apiBody("")), true, 201)
	c.check(t, post(strings.Replace(databaseBody, `{\n`, `{\n namespace = \"other\"\n`, 1)), true, 201)
	c.check(t, post(strings.Replace(databaseBody, `"}`, `","set_default":true,"modify_index":1}`, 1)), true, 201)
	c.check(t, post(databaseBody), true, 201)
	c.check(t, post(`{"jobspec":"job \"web\" {\n task \"server\" { driver = \"docker\" }\n}","dependencies":[{"job_id":"api","version":1}]}`), true, 201)
	before := dataVersion(t, db)
	get("", &jobs)
	want := []registry.Job{
		{JobID: "api", Namespace: "default", DefaultVersion: 1, VersionCount: 1, ModifyIndex: 1},
		{JobID: "database", Namespace: "default", DefaultVersion: 2, VersionCount: 3, ModifyIndex: 3},
		{JobID: "web", Namespace: "default", DefaultVersion: 1, VersionCount: 1, ModifyIndex: 1},
	}
	if !slices.Equal(jobs, want) {
		t.Fatalf("jobs %+v", jobs)
	}
	var job registry.Job
	get("/database?namespace=default", &job)
	if job != jobs[1] {
		t.Fatalf("job %+v", job)
	}
	get("?namespace=other", &jobs)
	if len(jobs) != 1 || jobs[0].Namespace != "other" || jobs[0].JobID != "database" || jobs[0].VersionCount != 1 || jobs[0].DefaultVersion != 1 {
		t.Fatalf("other jobs %+v", jobs)
	}
	get("/database?namespace=other", &job)
	if job != jobs[0] {
		t.Fatalf("other job %+v", job)
	}

	var versions []registry.VersionSummary
	get("/database/versions", &versions)
	if len(versions) != 3 {
		t.Fatal(versions)
	}
	for i, v := range versions {
		if v.Version != int64(3-i) || v.IsDefault != (i == 1) || v.Label != nil {
			t.Fatalf("version %+v", v)
		}
	}
	var detail registry.VersionDetail
	get("/database/versions/1", &detail)
	if detail.VersionSummary != versions[2] || len(detail.Dependencies) != 0 {
		t.Fatal(detail)
	}
	get("/database/versions?namespace=other", &versions)
	if len(versions) != 1 || !versions[0].IsDefault {
		t.Fatal(versions)
	}
	get("/database/versions/1?namespace=other", &detail)
	if detail.Namespace != "other" || detail.VersionSummary != versions[0] {
		t.Fatal(detail)
	}
	get("/api/versions/1", &detail)
	if detail.Label == nil || *detail.Label != "stable" || !slices.Equal(detail.Dependencies, []registry.Dependency{{JobID: "database", Version: 1}}) {
		t.Fatal(detail)
	}
	get("/web/versions/1", &detail)
	if detail.JobID != "web" || detail.Namespace != "default" || !slices.Equal(detail.Dependencies, []registry.Dependency{{JobID: "api", Version: 1}}) {
		t.Fatal(detail)
	}

	var inputs struct {
		Jobspec   string
		Variables json.RawMessage
	}
	get("/database/versions/1/source", &inputs)
	if inputs.Jobspec != original || string(inputs.Variables) != variables {
		t.Fatal("source did not round trip")
	}
	get("/database/versions/1/source?namespace=other", &inputs)
	if !strings.Contains(inputs.Jobspec, `namespace = "other"`) || string(inputs.Variables) != "{}" {
		t.Fatal("wrong namespace source")
	}
	if dataVersion(t, db) != before {
		t.Fatal("inspection wrote to registry")
	}
}

func TestInspectionErrors(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	c.check(t, post(databaseBody), true, 201)
	for _, path := range []string{"/missing", "/missing/versions", "/missing/versions/1", "/missing/versions/1/source", "/database?namespace=other"} {
		c.reject(t, db, httptest.NewRequest("GET", "/v1/jobs"+path, nil), true, 404, "job_not_found")
	}
	for _, suffix := range []string{"", "/source"} {
		c.reject(t, db, httptest.NewRequest("GET", "/v1/jobs/database/versions/2"+suffix, nil), true, 404, "version_not_found")
	}
	for _, tc := range []struct {
		path  string
		valid bool
	}{
		{"?namespace=%2A", false},
		{"?namespace=", false},
		{"?namespace=default&namespace=default", true},
		{"?limit=1", true},
		{"?namespace=bad_name", false},
		{"/database/versions/0", false},
		{"/database/versions/9007199254740992/source", false},
		{"/database/versions/private-marker", false},
	} {
		t.Run(tc.path, func(t *testing.T) {
			c.reject(t, db, httptest.NewRequest("GET", "/v1/jobs"+tc.path, nil), tc.valid, 400, "invalid_request")
		})
	}
}

func TestInspectionReadFailure(t *testing.T) {
	store, _ := registrationStore(t)
	c := loadContract(t, routes(t.Context(), store.Ready, testNomadHealth(), &RegistrationHandler{}, store))
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	c.check(t, httptest.NewRequest("GET", "/v1/jobs/database/versions/1/source", nil), true, 500)
	c.check(t, httptest.NewRequest("GET", "/v1/namespaces", nil), true, 500)
}

func TestInspectEscapedJobIDs(t *testing.T) {
	c, _ := setupRegistration(t, nomad.NewEvaluator("global"))
	for _, tc := range []struct{ id, segment string }{
		{"%2F", "%252F"}, {"a%2Fb", "a%252Fb"},
		{"catalog%2Eapi", "catalog%252Eapi"}, {"catalog.api", "catalog.api"},
		{"....", "...."}, {"a", "a"}, {"a?b#c%", "a%3Fb%23c%25"}, {"café", "caf%C3%A9"},
	} {
		t.Run(tc.segment, func(t *testing.T) {
			spec := fmt.Sprintf("job %q {\n task \"server\" { driver = \"docker\" }\n}", tc.id)
			w := c.check(t, post(fmt.Sprintf(`{"jobspec":%q,"label":%q}`, spec, tc.id)), true, 201)
			jobPath := "/v1/jobs/" + tc.segment
			loc := w.Header().Get("Location")
			if loc != jobPath+"/versions/1?namespace=default" {
				t.Fatalf("Location %q", loc)
			}
			get := func(path string, dst any) {
				t.Helper()
				w := c.check(t, httptest.NewRequest("GET", path, nil), true, 200)
				if err := json.Unmarshal(w.Body.Bytes(), dst); err != nil {
					t.Fatal(err)
				}
			}
			var detail registry.VersionDetail
			get(loc, &detail)
			if detail.JobID != tc.id || detail.Version != 1 {
				t.Fatal(detail)
			}
			var job registry.Job
			get(jobPath, &job)
			if job.JobID != tc.id {
				t.Fatal(job)
			}
			var versions []registry.VersionSummary
			get(jobPath+"/versions", &versions)
			if len(versions) != 1 || versions[0].Label == nil || *versions[0].Label != tc.id {
				t.Fatal(versions)
			}
			var inputs struct{ Jobspec string }
			get(jobPath+"/versions/1/source", &inputs)
			if inputs.Jobspec != spec {
				t.Fatal("wrong job source")
			}
		})
	}
	for _, path := range []string{"/v1/jobs/", "/v1/jobs/a/", "/v1/jobs/a/b", "/v1/jobs/a/versions/1/extra", "/v1/jobs/a/versions/1/source/extra"} {
		w := httptest.NewRecorder()
		c.handler.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 404 {
			t.Errorf("%s returned %d", path, w.Code)
		}
	}
}

func TestRejectUnsupportedInspectionIDs(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	for _, segment := range []string{"%2F", "a%2Fb", "a%2Fversions", "%2E", "%2E%2E", "%2E%2E%2E", "a%20b"} {
		t.Run(segment, func(t *testing.T) {
			c.reject(t, db, httptest.NewRequest("GET", "/v1/jobs/"+segment, nil), false, 400, "invalid_request")
		})
	}
	for _, path := range []string{
		"/v1/jobs/a%2Fb/versions/1",
		"/v1/jobs/a%2Fb/versions/1/source",
		"/v1/jobs/a%2Fversions/versions/1",
		"/v1/jobs/a%2Fversions/versions/1/source",
	} {
		t.Run(path, func(t *testing.T) {
			c.reject(t, db, httptest.NewRequest("GET", path, nil), false, 400, "invalid_request")
		})
	}
}

func TestInvalidStoredSource(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	c.check(t, post(databaseBody), true, 201)
	for _, tc := range []struct{ name, jobspec, variables string }{
		{"malformed variables", "private-marker HCL", `{"private-marker":`},
		{"non-object variables", "private-marker HCL", `["private-marker"]`},
		{"empty jobspec", "", `{"input":"private-marker"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := db.ExecContext(t.Context(), "UPDATE versions SET jobspec = ?, variables = ?", []byte(tc.jobspec), []byte(tc.variables)); err != nil {
				t.Fatal(err)
			}
			c.reject(t, db, httptest.NewRequest("GET", "/v1/jobs/database/versions/1/source", nil), true, 500, "internal_error")
		})
	}
}
