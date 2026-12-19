package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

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

func TestSourceReadFailure(t *testing.T) {
	store, _ := registrationStore(t)
	c := loadContract(t, routes(t.Context(), store.Ready, http.NotFoundHandler(), store))
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	c.check(t, httptest.NewRequest("GET", "/v1/jobs/database/versions/1/source", nil), true, 500)
}
