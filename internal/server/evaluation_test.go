package server

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/siri-sarvari/nomad-loom/internal/config"
	"github.com/siri-sarvari/nomad-loom/internal/nomad"
	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

func postEvaluation(body string) *http.Request {
	r := httptest.NewRequest("POST", "/v1/jobs/evaluate", strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json; charset=utf-8")
	return r
}

func rejectEvaluation(t *testing.T, c contract, db *sql.Conn, r *http.Request, valid bool, status int, code string) *httptest.ResponseRecorder {
	t.Helper()
	before := dataVersion(t, db)
	w := c.check(t, r, valid, status)
	var got errorResponse
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || got.Code != code || got.Message == "" ||
		strings.Contains(w.Body.String(), "private-marker") {
		t.Fatalf("unexpected error %s, %v", w.Body, err)
	}
	if dataVersion(t, db) != before {
		t.Fatal("rejected evaluation changed the registry")
	}
	return w
}

func TestEvaluateJob(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	const variableNamespace = `variable "environment" { type = string }
job "catalog-api" {
  namespace = var.environment
  type = "service"
  group "api" {
    task "api" { driver = "docker" }
  }
}
`
	const omittedDefaults = `variable "name" { default = "public" }
job "catalog" {
  id = var.name
  group "web" {
    task "app" { driver = "exec" }
  }
}
`
	before := dataVersion(t, db)
	for _, tc := range []struct {
		name, body string
		want       evaluatedTarget
	}{
		{
			"variable namespace",
			fmt.Sprintf(`{"jobspec":%q,"variables":{"environment":"development"}}`, variableNamespace),
			evaluatedTarget{"catalog-api", "development", "global"},
		},
		{
			"omitted variables and defaults",
			fmt.Sprintf(`{"jobspec":%q}`, omittedDefaults),
			evaluatedTarget{"public", "default", "global"},
		},
		{
			"literal percent text",
			fmt.Sprintf(`{"jobspec":%q}`, "job \"catalog\" {\n  id = \"a%2Fb\"\n  task \"app\" { driver = \"exec\" }\n}\n"),
			evaluatedTarget{"a%2Fb", "default", "global"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := c.check(t, postEvaluation(tc.body), true, 200)
			var got evaluatedTarget
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || got != tc.want {
				t.Fatalf("evaluated %s, %v, want %+v", w.Body, err, tc.want)
			}
			if w.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("Cache-Control %q", w.Header().Get("Cache-Control"))
			}
		})
	}
	if dataVersion(t, db) != before {
		t.Fatal("successful evaluation changed the registry")
	}
	w := c.check(t, httptest.NewRequest("GET", "/v1/jobs", nil), true, 200)
	var jobs []registry.Job
	if err := json.Unmarshal(w.Body.Bytes(), &jobs); err != nil || len(jobs) != 0 {
		t.Fatalf("jobs after evaluation: %s, %v", w.Body, err)
	}
}

func TestEvaluateJobRejectsInvalidInputs(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	const required = `variable "target" { type = string }
job "catalog" {
  namespace = var.target
  task "app" { driver = "exec" }
}
`
	const variableID = `variable "target" { type = string }
job "catalog" {
  id = var.target
  task "server" { driver = "docker" }
}
`
	const literalSlashID = `job "catalog" {
  id = "private-marker/name"
  task "server" { driver = "docker" }
}
`
	body := func(spec, variables string) string {
		if variables == "" {
			return fmt.Sprintf(`{"jobspec":%q}`, spec)
		}
		return fmt.Sprintf(`{"jobspec":%q,"variables":%s}`, spec, variables)
	}
	fileBody := fmt.Sprintf(`{"jobspec":%q,"variables":{"n":2}}`,
		strings.Replace(source, "var.n", `length(basename("private-marker"))`, 1))
	wrongRegion := "job \"catalog\" {\n  region = \"private-marker\"\n  task \"server\" { driver = \"docker\" }\n}\n"
	multiregion := "job \"catalog\" {\n  multiregion {}\n  task \"server\" { driver = \"docker\" }\n}\n"
	cases := []struct {
		name, body string
		valid      bool
		status     int
		code       string
	}{
		{"malformed", `{"jobspec":"job \"private-marker\" {"}`, true, 400, "invalid_jobspec"},
		{"structure", `{"jobspec":"job \"private-marker\" {}"}`, true, 400, "invalid_jobspec"},
		{"JSON jobspec", `{"jobspec":"{\"ID\":\"private-marker\"}"}`, true, 400, "invalid_jobspec"},
		{"filesystem", fileBody, true, 400, "invalid_jobspec"},
		{"wrong variable type", body(source, `{"n":"private-marker"}`), true, 400, "invalid_jobspec"},
		{"undeclared variable", body(source, `{"private-marker":true}`), true, 400, "invalid_jobspec"},
		{"missing variable", body(required, ""), true, 400, "invalid_jobspec"},
		{"invalid namespace", body(required, `{"target":"private-marker_"}`), true, 400, "invalid_jobspec"},
		{"dot ID", body(variableID, `{"target":"."}`), true, 400, "invalid_jobspec"},
		{"dot dot ID", body(variableID, `{"target":".."}`), true, 400, "invalid_jobspec"},
		{"three dot ID", body(variableID, `{"target":"..."}`), true, 400, "invalid_jobspec"},
		{"literal slash ID", body(literalSlashID, ""), true, 400, "invalid_jobspec"},
		{"expression slash ID", body(variableID, `{"target":"private-marker/name"}`), true, 400, "invalid_jobspec"},
		{"wrong region", body(wrongRegion, ""), true, 400, "invalid_jobspec"},
		{"multiregion", body(multiregion, ""), true, 400, "invalid_jobspec"},
		{"malformed JSON", `{`, false, 400, "invalid_request"},
		{"unknown field", strings.TrimSuffix(databaseBody, "}") + `,"Namespace":"x"}`, false, 400, "invalid_request"},
		{"reviewed target field", strings.TrimSuffix(databaseBody, "}") + `,"reviewed_target":{"namespace":"default","job_id":"database","region":"global"}}`, false, 400, "invalid_request"},
		{"null variables", `{"jobspec":"job \"database\" {\n task \"server\" { driver = \"docker\" }\n}","variables":null}`, false, 400, "invalid_request"},
		{"array variables", `{"jobspec":"job \"database\" {\n task \"server\" { driver = \"docker\" }\n}","variables":[]}`, false, 400, "invalid_request"},
		{"missing jobspec", `{"variables":{}}`, false, 400, "invalid_request"},
		{"empty jobspec", `{"jobspec":""}`, false, 400, "invalid_request"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rejectEvaluation(t, c, db, postEvaluation(tc.body), tc.valid, tc.status, tc.code)
		})
	}
	r := postEvaluation(databaseBody)
	r.URL.RawQuery = "namespace=default"
	rejectEvaluation(t, c, db, r, true, 400, "invalid_request")
	r = postEvaluation(databaseBody)
	r.Header.Set("Content-Type", "text/plain")
	rejectEvaluation(t, c, db, r, false, 415, "unsupported_media_type")
}

func TestEvaluateJobDiagnostics(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	const required = `variable "target" { type = string }
job "catalog" {
  namespace = var.target
  task "app" { driver = "exec" }
}
`
	const variableID = `variable "target" { type = string }
job "catalog" {
  id = var.target
  task "app" { driver = "exec" }
}
`
	const validated = `variable "target" {
  type = string
  validation {
    condition = var.target == "public"
    error_message = "Synthetic-secret must remain private."
  }
}
job "catalog" {
  task "app" { driver = "exec" }
}
`
	syntax := "job \"catalog\" {\n  task \"private-marker\" { driver = \"exec\" }\n"
	unknownArgument := "job \"catalog\" {\n  synthetic-secret = true\n  task \"app\" { driver = \"exec\" }\n}"
	batch := "job \"catalog\" {\n  type = \"batch\"\n  task \"app\" { driver = \"exec\" }\n}"
	for _, tc := range []struct {
		name, body   string
		message      string
		input        string
		line, column int
	}{
		{
			"reliable jobspec syntax location",
			fmt.Sprintf(`{"jobspec":%q}`, syntax),
			"invalid job HCL at line 1, column 15",
			"jobspec", 1, 15,
		},
		{
			"reliable flattened jobspec location",
			fmt.Sprintf(`{"jobspec":%q}`, unknownArgument),
			"job evaluation failed: check HCL blocks, arguments and expressions",
			"jobspec", 2, 3,
		},
		{
			"reliable variable location",
			fmt.Sprintf(`{"jobspec":%q,"variables": {
  "target": ["private-marker"]
}}`, required),
			"check variable declarations, types and supplied values",
			"variables", 2, 13,
		},
		{
			"missing variable without location",
			fmt.Sprintf(`{"jobspec":%q}`, required),
			"supply a value or default for each required variable",
			"variables", 0, 0,
		},
		{
			"structural validation omits ambiguous input",
			fmt.Sprintf(`{"jobspec":%q}`, batch),
			"only service jobs without periodic or parameterized blocks are supported",
			"", 0, 0,
		},
		{
			"variable-derived namespace omits ambiguous input",
			fmt.Sprintf(`{"jobspec":%q,"variables":{"target":"bad_name"}}`, required),
			"job namespace must contain 1 to 128 ASCII letters, digits or hyphens",
			"", 0, 0,
		},
		{
			"variable-derived slash ID omits ambiguous input",
			fmt.Sprintf(`{"jobspec":%q,"variables":{"target":"private-marker/name"}}`, variableID),
			`job ID must be nonempty, contain no spaces, forward slashes or null characters, and cannot be ".", ".." or "..."`,
			"", 0, 0,
		},
		{
			"custom validation hides source message",
			fmt.Sprintf(`{"jobspec":%q,"variables":{"target":"private-marker"}}`, validated),
			"check variable declarations, types and supplied values",
			"variables", 1, 11,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := dataVersion(t, db)
			w := c.check(t, postEvaluation(tc.body), true, 400)
			var got errorResponse
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if got.Code != "invalid_jobspec" || got.Message != tc.message {
				t.Fatalf("unexpected diagnostic %s", w.Body)
			}
			if tc.input == "" {
				if got.Diagnostic != nil {
					t.Fatalf("unexpected input diagnostic %s", w.Body)
				}
			} else if got.Diagnostic == nil || got.Diagnostic.Input != tc.input {
				t.Fatalf("unexpected input diagnostic %s", w.Body)
			}
			if got.Diagnostic != nil && tc.line == 0 {
				if got.Diagnostic.Line != nil || got.Diagnostic.Column != nil {
					t.Fatalf("unexpected location %s", w.Body)
				}
			} else if got.Diagnostic != nil &&
				(got.Diagnostic.Line == nil || got.Diagnostic.Column == nil ||
					*got.Diagnostic.Line != tc.line || *got.Diagnostic.Column != tc.column) {
				t.Fatalf("unexpected location %s", w.Body)
			}
			body := strings.ToLower(w.Body.String())
			if strings.Contains(body, "private-marker") || strings.Contains(body, "synthetic-secret") {
				t.Fatalf("error disclosed input: %s", w.Body)
			}
			if dataVersion(t, db) != before {
				t.Fatal("rejected evaluation changed the registry")
			}
		})
	}
}

func TestEvaluationCapacityShared(t *testing.T) {
	e := pausedEvaluator{make(chan struct{}, 5), make(chan struct{})}
	c, db := setupRegistration(t, e)
	release := sync.OnceFunc(func() { close(e.release) })
	defer release()
	timer := time.AfterFunc(5*time.Second, release)
	defer timer.Stop()
	done := make(chan int, 4)
	for range 2 {
		go func() {
			w := httptest.NewRecorder()
			c.handler.ServeHTTP(w, post(databaseBody))
			done <- w.Code
		}()
	}
	for range 2 {
		go func() {
			w := httptest.NewRecorder()
			c.handler.ServeHTTP(w, postEvaluation(databaseBody))
			done <- w.Code
		}()
	}
	for range 4 {
		select {
		case <-e.entered:
		case <-time.After(5 * time.Second):
			t.Fatal("four evaluations did not start")
		}
	}
	rejectEvaluation(t, c, db, postEvaluation(databaseBody), true, 503, "evaluation_busy")
	c.reject(t, db, post(databaseBody), true, 503, "evaluation_busy")
	release()
	counts := map[int]int{}
	for range 4 {
		counts[<-done]++
	}
	if counts[200] != 2 || counts[201] != 2 {
		t.Fatalf("admitted responses returned %v", counts)
	}
	c.check(t, postEvaluation(databaseBody), true, 200)
}

func TestEvaluationDeadline(t *testing.T) {
	cfg, err := config.Load("../../nomad-loom.hcl.example")
	if err != nil {
		t.Fatal(err)
	}
	cfg.HTTP.Port = 0
	cfg.Registry.MaxConcurrentEvaluations = 1
	cfg.Registry.MaxRegistrationBodySize = int64(len(databaseBody))
	cfg.Registry.RegistrationTimeout = 200 * time.Millisecond
	store, db := registrationStore(t)
	e := pausedEvaluator{make(chan struct{}, 4), make(chan struct{})}
	release := sync.OnceFunc(func() { close(e.release) })
	handler := NewRegistrationHandler(cfg.Registry, e, store)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	h := NewHTTP(cfg.HTTP, store.Ready, testNomadHealth(), handler, store, cancel, slog.New(slog.DiscardHandler))
	if err := h.Start(ctx, ctx); err != nil {
		t.Fatal(err)
	}
	defer func() {
		release()
		h.StopAccepting()
		if err := h.Close(); err != nil {
			t.Error(err)
		}
	}()
	client := http.Client{Timeout: 3 * time.Second}
	url := "http://" + h.srv.Addr + "/v1/jobs/evaluate"
	check := func(body string, status int, code string, want *evaluatedTarget) {
		t.Helper()
		res, err := client.Post(url, "application/json", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var got struct {
			Code      string `json:"code"`
			JobID     string `json:"job_id"`
			Namespace string `json:"namespace"`
			Region    string `json:"region"`
		}
		if err := json.NewDecoder(res.Body).Decode(&got); err != nil || res.StatusCode != status || got.Code != code {
			t.Fatalf("got %d %+v, %v, want %d %q", res.StatusCode, got, err, status, code)
		}
		if want != nil && (got.JobID != want.JobID || got.Namespace != want.Namespace || got.Region != want.Region) {
			t.Fatalf("got target %+v, want %+v", got, *want)
		}
	}
	before := dataVersion(t, db)
	check(databaseBody+" ", 413, "request_too_large", nil)
	check(databaseBody, 503, "evaluation_timeout", nil)
	select {
	case <-e.entered:
	case <-time.After(time.Second):
		t.Fatal("evaluation never started")
	}
	check(databaseBody, 503, "evaluation_busy", nil)
	release()
	handler.workers.Wait()
	if dataVersion(t, db) != before {
		t.Fatal("timed-out evaluation changed the registry")
	}
	check(databaseBody, 200, "", &evaluatedTarget{"database", "default", "global"})

	checkPartialUploadPath(t, h.srv.Addr, "/v1/jobs/evaluate", true, 400, "invalid_request")
	checkPartialUploadPath(t, h.srv.Addr, "/v1/jobs/evaluate", false, 503, "evaluation_timeout")
}

type synchronizedBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (w *synchronizedBuffer) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.b.Write(p)
}

func (w *synchronizedBuffer) String() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.b.String()
}

func TestEvaluationAndRegistrationDoNotLogInputs(t *testing.T) {
	cfg, err := config.Load("../../nomad-loom.hcl.example")
	if err != nil {
		t.Fatal(err)
	}
	cfg.HTTP.Port = 0
	store, _ := registrationStore(t)
	handler := NewRegistrationHandler(cfg.Registry, nomad.NewEvaluator("global"), store)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var logs synchronizedBuffer
	h := NewHTTP(cfg.HTTP, store.Ready, testNomadHealth(), handler, store, cancel, slog.New(slog.NewTextHandler(&logs, nil)))
	if err := h.Start(ctx, ctx); err != nil {
		t.Fatal(err)
	}
	defer func() {
		h.StopAccepting()
		if err := h.Close(); err != nil {
			t.Error(err)
		}
	}()
	client := http.Client{Timeout: 3 * time.Second}
	for _, path := range []string{"/v1/jobs", "/v1/jobs/evaluate"} {
		for _, body := range []string{
			`{"jobspec":"job \"synthetic-sentinel\" {"}`,
			fmt.Sprintf(`{"jobspec":%q,"variables":{"n":"synthetic-variable-sentinel"}}`, source),
		} {
			res, err := client.Post("http://"+h.srv.Addr+path, "application/json", strings.NewReader(body))
			if err != nil {
				t.Fatal(err)
			}
			res.Body.Close()
			if res.StatusCode != 400 {
				t.Fatalf("%s returned %d", path, res.StatusCode)
			}
		}
	}
	logsText := logs.String()
	if strings.Contains(logsText, "synthetic-sentinel") || strings.Contains(logsText, "synthetic-variable-sentinel") {
		t.Fatalf("logs disclosed input: %s", logsText)
	}
}

func TestEvaluationFailures(t *testing.T) {
	for name, evaluator := range map[string]registry.JobEvaluator{
		"panic":    panickingEvaluator{},
		"encoding": invalidIdentityEvaluator{},
	} {
		t.Run(name, func(t *testing.T) {
			c, db := setupRegistration(t, evaluator)
			before := dataVersion(t, db)
			w := c.check(t, postEvaluation(databaseBody), true, 500)
			var got errorResponse
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || got.Code != "internal_error" ||
				strings.Contains(w.Body.String(), "private-marker") {
				t.Fatalf("unexpected failure %s, %v", w.Body, err)
			}
			if dataVersion(t, db) != before {
				t.Fatal("failed evaluation changed the registry")
			}
		})
	}
}
