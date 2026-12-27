package server

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
)

func TestUnregisterJob(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	c.check(t, post(databaseBody), true, 201)
	c.check(t, post(apiBody("")), true, 201)
	const path = "/v1/jobs/database?modify_index=1"
	c.reject(t, db, httptest.NewRequest("DELETE", path, nil), true, 409, "job_referenced")
	for _, target := range []string{"/v1/jobs/api?modify_index=1", path} {
		w := c.check(t, httptest.NewRequest("DELETE", target, nil), true, 204)
		if w.Body.Len() != 0 || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("unexpected removal response %v %s", w.Header(), w.Body)
		}
	}
	c.reject(t, db, httptest.NewRequest("DELETE", path, nil), true, 404, "job_not_found")
	c.check(t, httptest.NewRequest("GET", "/v1/jobs/database", nil), true, 404)
	c.check(t, post(databaseBody), true, 201)
	c.reject(t, db, httptest.NewRequest("DELETE", path, nil), true, 409, "modify_index_conflict")
}

func TestUnregisterTarget(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	c.check(t, post(`{"jobspec":"job \"a%2Fb\" {\n namespace = \"team\"\n task \"server\" { driver = \"docker\" }\n}"}`), true, 201)
	const path = "/v1/jobs/a%252Fb?namespace=team"
	for suffix, valid := range map[string]bool{
		"":                               false,
		"&modify_index=":                 false,
		"&modify_index=0":                false,
		"&modify_index=9007199254740992": false,
		"&modify_index=1&extra=x":        true,
		"&modify_index=1&modify_index=1": true,
		"&modify_index=1&namespace=team": true,
		"&modify_index=1&":               true,
	} {
		t.Run(suffix, func(t *testing.T) {
			c.reject(t, db, httptest.NewRequest("DELETE", path+suffix, nil), valid, 400, "invalid_request")
		})
	}
	const target = path + "&modify_index=1"
	c.reject(t, db, httptest.NewRequest("DELETE", "/v1/jobs/a%252Fb?modify_index=1", nil), true, 404, "job_not_found")
	c.reject(t, db, httptest.NewRequest("DELETE", "/v1/jobs/a%2Fb?namespace=team&modify_index=1", nil), false, 400, "invalid_request")
	w := httptest.NewRecorder()
	c.handler.ServeHTTP(w, httptest.NewRequest("DELETE", "/v1/jobs/a%252Fb/versions/1?namespace=team&modify_index=1", nil))
	if w.Code != 404 {
		t.Fatalf("individual version deletion returned %d", w.Code)
	}
	r := httptest.NewRequest("DELETE", target, strings.NewReader("{}"))
	r.ContentLength = -1
	c.reject(t, db, r, true, 400, "invalid_request")
	c.check(t, httptest.NewRequest("DELETE", target, nil), true, 204)
}

func TestUnregisterRollback(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	c.check(t, post(databaseBody), true, 201)
	if _, err := db.ExecContext(t.Context(), `CREATE TRIGGER reject BEFORE DELETE ON versions
		BEGIN SELECT RAISE(ABORT, 'private-marker'); END`); err != nil {
		t.Fatal(err)
	}
	c.reject(t, db, httptest.NewRequest("DELETE", "/v1/jobs/database?modify_index=1", nil), true, 500, "internal_error")
	c.check(t, httptest.NewRequest("GET", "/v1/jobs/database/versions/1/source", nil), true, 200)
}
