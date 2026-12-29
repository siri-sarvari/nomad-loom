package server

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

func dependentSpec(id, namespace string) string {
	spec := fmt.Sprintf("variable \"note\" { type = string }\n# private-marker\njob %q {\n", id)
	if namespace != "default" {
		spec += fmt.Sprintf("  namespace = %q\n", namespace)
	}
	return spec + "  task \"server\" { driver = \"docker\" }\n}\n"
}

func registerWithNamespace(t *testing.T, c contract, namespace, id string, deps ...registry.Dependency) {
	t.Helper()
	items := make([]string, len(deps))
	for i, d := range deps {
		items[i] = fmt.Sprintf(`{"job_id":%q,"version":%d}`, d.JobID, d.Version)
	}
	body := fmt.Sprintf(`{"jobspec":%q,"variables":{"note":"private-marker"},"dependencies":[%s]}`,
		dependentSpec(id, namespace), strings.Join(items, ","))
	c.check(t, post(body), true, 201)
}

func TestListDependents(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	registerWithNamespace(t, c, "default", "database")
	registerWithNamespace(t, c, "default", "database")
	registerWithNamespace(t, c, "default", "catalog-api", registry.Dependency{JobID: "database", Version: 2})
	registerWithNamespace(t, c, "default", "catalog-api", registry.Dependency{JobID: "database", Version: 1})
	registerWithNamespace(t, c, "default", "reports", registry.Dependency{JobID: "database", Version: 2})
	registerWithNamespace(t, c, "default", "worker", registry.Dependency{JobID: "database", Version: 1})
	registerWithNamespace(t, c, "default", "worker", registry.Dependency{JobID: "database", Version: 2})
	registerWithNamespace(t, c, "default", "web", registry.Dependency{JobID: "worker", Version: 1})
	registerWithNamespace(t, c, "default", "standalone")

	// The same job IDs in another namespace stay independent.
	registerWithNamespace(t, c, "other", "database")
	registerWithNamespace(t, c, "other", "catalog-api", registry.Dependency{JobID: "database", Version: 1})

	getJob := func(namespace, id string) registry.Job {
		t.Helper()
		path := "/v1/jobs/" + url.PathEscape(id)
		if namespace != "default" {
			path += "?namespace=" + url.QueryEscape(namespace)
		}
		w := c.check(t, httptest.NewRequest("GET", path, nil), true, 200)
		var job registry.Job
		if err := json.Unmarshal(w.Body.Bytes(), &job); err != nil {
			t.Fatal(err)
		}
		return job
	}
	dependents := func(namespace, id string) []registry.Dependent {
		t.Helper()
		path := "/v1/jobs/" + url.PathEscape(id) + "/dependents"
		if namespace != "default" {
			path += "?namespace=" + url.QueryEscape(namespace)
		}
		before := dataVersion(t, db)
		w := c.check(t, httptest.NewRequest("GET", path, nil), true, 200)
		if dataVersion(t, db) != before {
			t.Fatal("dependents read changed the registry")
		}
		if strings.Contains(w.Body.String(), "private-marker") {
			t.Fatalf("dependents exposed source or variables: %s", w.Body)
		}
		var got []registry.Dependent
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		return got
	}
	remove := func(namespace, id string) {
		t.Helper()
		job := getJob(namespace, id)
		query := fmt.Sprintf("modify_index=%d", job.ModifyIndex)
		if namespace != "default" {
			query = "namespace=" + url.QueryEscape(namespace) + "&" + query
		}
		path := "/v1/jobs/" + url.PathEscape(id) + "?" + query
		c.check(t, httptest.NewRequest("DELETE", path, nil), true, 204)
	}
	setDefault := func(namespace, id string, version int64) {
		t.Helper()
		job := getJob(namespace, id)
		query := ""
		if namespace != "default" {
			query = "?namespace=" + url.QueryEscape(namespace)
		}
		path := "/v1/jobs/" + url.PathEscape(id) + "/default" + query
		body := fmt.Sprintf(`{"version":%d,"modify_index":%d}`, version, job.ModifyIndex)
		r := httptest.NewRequest("PUT", path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		c.check(t, r, true, 204)
	}

	wantDatabase := []registry.Dependent{
		{JobID: "catalog-api", Version: 1, RequiredVersion: 2},
		{JobID: "catalog-api", Version: 2, RequiredVersion: 1},
		{JobID: "reports", Version: 1, RequiredVersion: 2},
		{JobID: "worker", Version: 1, RequiredVersion: 1},
		{JobID: "worker", Version: 2, RequiredVersion: 2},
	}
	if got := dependents("default", "database"); !slices.Equal(got, wantDatabase) {
		t.Fatalf("database dependents: %+v, want %+v", got, wantDatabase)
	}
	if got, want := dependents("default", "worker"), []registry.Dependent{{JobID: "web", Version: 1, RequiredVersion: 1}}; !slices.Equal(got, want) {
		t.Fatalf("worker dependents: %+v, want %+v", got, want)
	}
	if got, want := dependents("other", "database"), []registry.Dependent{{JobID: "catalog-api", Version: 1, RequiredVersion: 1}}; !slices.Equal(got, want) {
		t.Fatalf("other namespace dependents: %+v, want %+v", got, want)
	}

	// An existing job with no incoming references returns an empty array.
	path := "/v1/jobs/standalone/dependents"
	w := c.check(t, httptest.NewRequest("GET", path, nil), true, 200)
	if w.Body.String() != "[]" {
		t.Fatalf("no dependents response: %s", w.Body)
	}

	// Changing defaults preserves every direct reference, including
	// references from and to historical versions.
	setDefault("default", "catalog-api", 2)
	setDefault("default", "worker", 2)
	setDefault("default", "database", 2)
	if got := dependents("default", "database"); !slices.Equal(got, wantDatabase) {
		t.Fatalf("after default changes: %+v, want %+v", got, wantDatabase)
	}

	// A missing job is distinct from an existing job without dependents.
	c.reject(t, db, httptest.NewRequest("GET", "/v1/jobs/missing/dependents", nil), true, 404, "job_not_found")
	c.reject(t, db, httptest.NewRequest("GET", "/v1/jobs/missing/dependents?namespace=other", nil), true, 404, "job_not_found")

	// Incoming references keep blocking removal until every consumer is gone.
	databaseJob := getJob("default", "database")
	removePath := fmt.Sprintf("/v1/jobs/database?modify_index=%d", databaseJob.ModifyIndex)
	c.reject(t, db, httptest.NewRequest("DELETE", removePath, nil), true, 409, "job_referenced")

	// Unregistering a consumer removes its references. Remove its own
	// dependent first so the transactional incoming check allows removal.
	remove("default", "web")
	remove("default", "worker")
	wantAfterWorker := []registry.Dependent{
		{JobID: "catalog-api", Version: 1, RequiredVersion: 2},
		{JobID: "catalog-api", Version: 2, RequiredVersion: 1},
		{JobID: "reports", Version: 1, RequiredVersion: 2},
	}
	if got := dependents("default", "database"); !slices.Equal(got, wantAfterWorker) {
		t.Fatalf("after worker removal: %+v, want %+v", got, wantAfterWorker)
	}
	remove("default", "reports")
	remove("default", "catalog-api")
	if got := dependents("default", "database"); len(got) != 0 {
		t.Fatalf("after consumer removals: %+v", got)
	}
	if got, want := dependents("other", "database"), []registry.Dependent{{JobID: "catalog-api", Version: 1, RequiredVersion: 1}}; !slices.Equal(got, want) {
		t.Fatalf("other namespace after removals: %+v, want %+v", got, want)
	}
	remove("default", "database")
	c.reject(t, db, httptest.NewRequest("GET", "/v1/jobs/database/dependents", nil), true, 404, "job_not_found")
}

func TestDependentsErrors(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	registerWithNamespace(t, c, "default", "database")
	for _, tc := range []struct {
		path  string
		valid bool
	}{
		{"/v1/jobs/database/dependents?namespace=%2A", false},
		{"/v1/jobs/database/dependents?namespace=", false},
		{"/v1/jobs/database/dependents?namespace=default&namespace=default", true},
		{"/v1/jobs/database/dependents?limit=1", true},
		{"/v1/jobs/database/dependents?modify_index=1", true},
		{"/v1/jobs/database/dependents?namespace=bad_name", false},
		{"/v1/jobs/a%2Fb/dependents", false},
		{"/v1/jobs/%2E%2E/dependents", false},
	} {
		t.Run(tc.path, func(t *testing.T) {
			c.reject(t, db, httptest.NewRequest("GET", tc.path, nil), tc.valid, 400, "invalid_request")
		})
	}
}

func TestDependentsEscapedJobIDs(t *testing.T) {
	c, _ := setupRegistration(t, nomad.NewEvaluator("global"))
	for _, tc := range []struct{ id, client string }{
		{"a%2Fb", "a-b"},
		{"catalog%2Eapi", "catalog.api"},
	} {
		t.Run(tc.id, func(t *testing.T) {
			registerWithNamespace(t, c, "default", tc.id)
			registerWithNamespace(t, c, "default", tc.client, registry.Dependency{JobID: tc.id, Version: 1})
			path := "/v1/jobs/" + url.PathEscape(tc.id) + "/dependents"
			w := c.check(t, httptest.NewRequest("GET", path, nil), true, 200)
			var got []registry.Dependent
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if want := []registry.Dependent{{JobID: tc.client, Version: 1, RequiredVersion: 1}}; !slices.Equal(got, want) {
				t.Fatalf("dependents: %+v, want %+v", got, want)
			}
			for _, extra := range []string{path + "/extra", "/v1/jobs/" + url.PathEscape(tc.id) + "/dependents/"} {
				w := httptest.NewRecorder()
				c.handler.ServeHTTP(w, httptest.NewRequest("GET", extra, nil))
				if w.Code != 404 {
					t.Errorf("%s returned %d, want 404", extra, w.Code)
				}
			}
		})
	}
}

func TestDependentsReadFailure(t *testing.T) {
	store, _ := registrationStore(t)
	c := loadContract(t, routes(t.Context(), store.Ready, testNomadHealth(), &RegistrationHandler{}, store))
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	c.check(t, httptest.NewRequest("GET", "/v1/jobs/database/dependents", nil), true, 500)
}
