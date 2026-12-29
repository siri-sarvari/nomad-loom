package server

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/json"
	"encoding/json/jsontext"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/siri-sarvari/nomad-loom/internal/config"
	"github.com/siri-sarvari/nomad-loom/internal/nomad"
	"github.com/siri-sarvari/nomad-loom/internal/registry"
	"github.com/siri-sarvari/nomad-loom/internal/storage"
)

const databaseBody = `{"jobspec":"job \"database\" {\n task \"server\" { driver = \"docker\" }\n}"}`
const source = `variable "n" { type = number }
job "api" {
 type = "service"
 group "api" {
  count = var.n
  task "server" { driver = "docker" }
 }
}`

func apiBody(extra string) string {
	return fmt.Sprintf(`{"jobspec":%q,"variables":{"n":2},"label":"stable","dependencies":[{"job_id":"database","version":1}]%s}`, source, extra)
}

func post(body string) *http.Request {
	r := httptest.NewRequest("POST", "/v1/jobs", strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json; charset=utf-8")
	return r
}

func setupRegistration(t *testing.T, evaluator registry.JobEvaluator) (contract, *sql.Conn) {
	t.Helper()
	cfg, err := config.Load("../../nomad-loom.hcl.example")
	if err != nil {
		t.Fatal(err)
	}
	store, conn := registrationStore(t)
	handler := NewRegistrationHandler(cfg.Registry, evaluator, store)
	t.Cleanup(handler.workers.Wait)
	return loadContract(t, routes(t.Context(), store.Ready, testNomadHealth(), handler, store)), conn
}

func registrationStore(t *testing.T) (storage.Store, *sql.Conn) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "loom.db")
	store, err := storage.Open("sqlite", path, "global")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	conn, err := db.Conn(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	return store, conn
}

// SQLite changes data_version on this connection whenever another connection
// commits, including changes to counters, versions or pins.
func dataVersion(t *testing.T, db *sql.Conn) int {
	t.Helper()
	var v int
	if err := db.QueryRowContext(t.Context(), "PRAGMA data_version").Scan(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

func (c contract) reject(t *testing.T, db *sql.Conn, r *http.Request, valid bool, status int, code string) {
	t.Helper()
	before := dataVersion(t, db)
	w := c.check(t, r, valid, status)
	var result struct{ Code, Message string }
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || result.Code != code || strings.Contains(result.Message, "private-marker") {
		t.Fatalf("unexpected error %s", w.Body)
	}
	if dataVersion(t, db) != before {
		t.Fatal("rejected request changed the registry")
	}
}

func TestRegisterJob(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	c.check(t, post(databaseBody), true, 201)
	c.check(t, post(databaseBody), true, 201)
	for i, extra := range []string{"", "", `,"set_default":true,"modify_index":2`} {
		w := c.check(t, post(apiBody(extra)), true, 201)
		var got registeredVersion
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || got != (registeredVersion{"api", "default", int64(i + 1)}) {
			t.Fatalf("registered %s", w.Body)
		}
		if loc := w.Header().Get("Location"); loc != fmt.Sprintf("/v1/jobs/api/versions/%d?namespace=default", i+1) {
			t.Fatalf("Location %q", loc)
		}
		var def, index, pin int
		var spec, variables, label, job string
		err := db.QueryRowContext(t.Context(), `SELECT default_version,modify_index,jobspec,variables,label,required_job,required_version
            FROM jobs JOIN versions USING(namespace,job_id) JOIN dependencies USING(namespace,job_id,version)
            WHERE namespace='default' AND job_id='api' AND version=?`, i+1).Scan(&def, &index, &spec, &variables, &label, &job, &pin)
		if err != nil {
			t.Fatal(err)
		}
		if def != []int{1, 1, 3}[i] || index != i+1 || spec != source || variables != `{"n":2}` || label != "stable" || job != "database" || pin != 1 {
			t.Fatalf("incorrect registration for version %d", i+1)
		}
	}
	c.reject(t, db, post(apiBody(`,"set_default":true`)), true, 400, "invalid_request")
	c.reject(t, db, post(apiBody(`,"set_default":true,"modify_index":2`)), true, 409, "modify_index_conflict")
	c.reject(t, db, post(apiBody(`,"modify_index":2`)), true, 409, "modify_index_conflict")
	for _, tc := range []struct {
		name, body string
		valid      bool
		status     int
		code       string
	}{
		{"malformed", `{"jobspec":"job \"private-marker\" {"}`, true, 400, "invalid_jobspec"},
		{"structure", `{"jobspec":"job \"private-marker\" {}"}`, true, 400, "invalid_jobspec"},
		{"filesystem", strings.Replace(apiBody(""), "var.n", `length(basename(\"private-marker\"))`, 1), true, 400, "invalid_jobspec"},
		{"variable", strings.Replace(apiBody(""), `"n":2`, `"n":"private-marker"`, 1), true, 400, "invalid_jobspec"},
		{"missing", strings.Replace(apiBody(""), "database", "missing", 1), true, 409, "dependency_not_found"},
		{"cycle", strings.Replace(apiBody(""), "database", "api", 1), true, 400, "invalid_dependencies"},
		{"conflict", strings.Replace(apiBody(""), "]", `,{"job_id":"database","version":2}]`, 1), true, 409, "dependency_conflict"},
		{"unknown", apiBody(`,"Namespace":"x"`), false, 400, "invalid_request"},
		{"pin field", strings.Replace(apiBody(""), `"version"`, `"Version"`, 1), false, 400, "invalid_request"},
		{"null", apiBody(`,"set_default":null`), false, 400, "invalid_request"},
		{"large index", apiBody(`,"modify_index":9007199254740992`), false, 400, "invalid_request"},
		{"bad JSON", `{`, false, 400, "invalid_request"},
		{"null target", apiBody(`,"reviewed_target":null`), false, 400, "invalid_request"},
		{"target missing field", apiBody(`,"reviewed_target":{"namespace":"default","job_id":"api"}`), false, 400, "invalid_request"},
		{"target extra field", apiBody(`,"reviewed_target":{"namespace":"default","job_id":"api","region":"global","extra":1}`), false, 400, "invalid_request"},
		{"target bad namespace", apiBody(`,"reviewed_target":{"namespace":"bad_name","job_id":"api","region":"global"}`), false, 400, "invalid_request"},
		{"target slash job ID", apiBody(`,"reviewed_target":{"namespace":"default","job_id":"a/b","region":"global"}`), false, 400, "invalid_request"},
		{"target dot job ID", apiBody(`,"reviewed_target":{"namespace":"default","job_id":"..","region":"global"}`), false, 400, "invalid_request"},
		{"dependency slash job ID", strings.Replace(apiBody(""), `"database"`, `"a/b"`, 1), false, 400, "invalid_request"},
		{"target wrong type", apiBody(`,"reviewed_target":[]`), false, 400, "invalid_request"},
	} {
		t.Run(tc.name, func(t *testing.T) { c.reject(t, db, post(tc.body), tc.valid, tc.status, tc.code) })
	}
	r := post(databaseBody)
	r.URL.RawQuery = "namespace=team"
	c.reject(t, db, r, true, 400, "invalid_request")
	r = post(databaseBody)
	r.Header.Set("Content-Type", "text/plain")
	c.reject(t, db, r, false, 415, "unsupported_media_type")
}

func TestRegistrationCounters(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	c.check(t, post(databaseBody), true, 201)
	c.check(t, post(apiBody("")), true, 201)
	body := strings.Replace(apiBody(`,"modify_index":1e0`), `"version":1`, `"version":1.0`, 1)
	c.check(t, post(body), true, 201)
	c.reject(t, db, post(apiBody(`,"modify_index":9007199254740991`)), true, 409, "modify_index_conflict")
	c.reject(t, db, post(apiBody(`,"modify_index":2.5`)), false, 400, "invalid_request")
}

func TestCounterPrecision(t *testing.T) {
	for input, want := range map[string]int64{
		"1.00000000000000001": 0, "0.0012e4": 12, "100e-2": 1, "1e999999999": 0,
		"90071992547409910e-1": registry.MaxCounter, "9007199254740991.1": 0,
	} {
		got, ok := counter(jsontext.Value(input))
		if ok != (want != 0) || ok && got != want {
			t.Errorf("counter(%s) = %d, %t, want %d", input, got, ok, want)
		}
	}
}

func TestRejectUnsupportedJobIDs(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	const spec = `variable "target" { type = string }
job "catalog" {
  id = var.target
  task "server" { driver = "docker" }
}`
	body := func(id string) string {
		return fmt.Sprintf(`{"jobspec":%q,"variables":{"target":%q}}`, spec, id)
	}
	const literal = `job "catalog" {
  id = "literal/name"
  task "server" { driver = "docker" }
}`
	c.check(t, post(body("catalog.api")), true, 201)
	for _, id := range []string{".", "..", "...", "/", "a/b"} {
		t.Run(id, func(t *testing.T) {
			c.reject(t, db, post(body(id)), true, 400, "invalid_jobspec")
		})
	}
	c.reject(t, db, post(fmt.Sprintf(`{"jobspec":%q}`, literal)), true, 400, "invalid_jobspec")
}

func TestRegistrationPreservesLiteralEscapes(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	register := func(id, segment string) {
		t.Helper()
		spec := fmt.Sprintf("job %q {\n  namespace = \"team\"\n  task \"server\" { driver = \"docker\" }\n}", id)
		w := c.check(t, post(fmt.Sprintf(`{"jobspec":%q}`, spec)), true, 201)
		if loc := w.Header().Get("Location"); loc != "/v1/jobs/"+segment+"/versions/1?namespace=team" {
			t.Fatalf("location for %q: %q", id, loc)
		}
		w = c.check(t, httptest.NewRequest("GET", "/v1/jobs/"+segment+"?namespace=team", nil), true, 200)
		var job registry.Job
		if err := json.Unmarshal(w.Body.Bytes(), &job); err != nil || job.JobID != id {
			t.Fatalf("job for %q: %s, %v", id, w.Body, err)
		}
	}
	register("a%2Fb", "a%252Fb")
	register("catalog%2Eapi", "catalog%252Eapi")
	register("catalog.api", "catalog.api")
	c.reject(t, db, httptest.NewRequest("GET", "/v1/jobs/a%2Fb?namespace=team", nil), false, 400, "invalid_request")
}

func TestRegistrationLocation(t *testing.T) {
	c, _ := setupRegistration(t, nomad.NewEvaluator("global"))
	body := strings.Replace(databaseBody, `database\" {`, `a%2Fb?#\" {\n namespace = \"team\"`, 1)
	w := c.check(t, post(body), true, 201)
	if loc := w.Header().Get("Location"); loc != "/v1/jobs/a%252Fb%3F%23/versions/1?namespace=team" {
		t.Fatalf("Location %q", loc)
	}
}

func TestRegistrationStorageFailure(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	if _, err := db.ExecContext(t.Context(), `CREATE TRIGGER reject BEFORE INSERT ON versions
   BEGIN SELECT RAISE(ABORT, 'private-marker'); END`); err != nil {
		t.Fatal(err)
	}
	c.reject(t, db, post(databaseBody), true, 500, "internal_error")
}

func TestRegistrationSize(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	body := databaseBody + strings.Repeat(" ", (1<<20)-len(databaseBody))
	c.check(t, post(body), true, 201)
	r := post(body + " ")
	r.ContentLength = -1
	c.reject(t, db, r, true, 413, "request_too_large")
	c.check(t, post(databaseBody), true, 201)
}

type pausedEvaluator struct {
	entered, release chan struct{}
}

func (e pausedEvaluator) Evaluate(source, variables []byte) (nomad.Identity, error) {
	e.entered <- struct{}{}
	<-e.release
	return nomad.NewEvaluator("global").Evaluate(source, variables)
}

func TestEvaluationCapacity(t *testing.T) {
	e := pausedEvaluator{make(chan struct{}, 5), make(chan struct{})}
	c, db := setupRegistration(t, e)
	release := sync.OnceFunc(func() { close(e.release) })
	defer release()
	timer := time.AfterFunc(5*time.Second, release)
	defer timer.Stop()
	done := make(chan int, 4)
	for range 4 {
		go func() {
			w := httptest.NewRecorder()
			c.handler.ServeHTTP(w, post(databaseBody))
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
	c.reject(t, db, post(databaseBody), true, 503, "evaluation_busy")
	release()
	for range 4 {
		if status := <-done; status != 201 {
			t.Fatalf("admitted request returned %d", status)
		}
	}
	c.check(t, post(databaseBody), true, 201)
}

func TestRegistrationDeadline(t *testing.T) {
	cfg, err := config.Load("../../nomad-loom.hcl.example")
	if err != nil {
		t.Fatal(err)
	}
	cfg.HTTP.Port = 0
	cfg.Registry.MaxConcurrentEvaluations = 1
	cfg.Registry.MaxRegistrationBodySize = int64(len(databaseBody))
	cfg.Registry.RegistrationTimeout = 200 * time.Millisecond
	store, db := registrationStore(t)
	e := pausedEvaluator{make(chan struct{}, 2), make(chan struct{})}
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
	url := "http://" + h.srv.Addr + "/v1/jobs"
	check := func(body string, status int, code string, version int) {
		t.Helper()
		res, err := client.Post(url, "application/json", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var got struct {
			Code    string
			Version int
		}
		if err := json.NewDecoder(res.Body).Decode(&got); err != nil || res.StatusCode != status || got.Code != code || got.Version != version {
			t.Fatalf("got %d %+v, %v, want %d %q version %d", res.StatusCode, got, err, status, code, version)
		}
	}
	before := dataVersion(t, db)
	check(databaseBody+" ", 413, "request_too_large", 0)
	check(databaseBody, 503, "registration_timeout", 0)
	select {
	case <-e.entered:
	case <-time.After(time.Second):
		t.Fatal("evaluation never started")
	}
	check(databaseBody, 503, "evaluation_busy", 0)
	release()
	handler.workers.Wait()
	if dataVersion(t, db) != before {
		t.Fatal("late evaluation committed")
	}
	check(databaseBody, 201, "", 1)

	checkPartialUpload(t, h.srv.Addr, true, 400, "invalid_request")
	checkPartialUpload(t, h.srv.Addr, false, 503, "registration_timeout")
}

func checkPartialUpload(t *testing.T, address string, closeWrite bool, status int, code string) {
	t.Helper()
	checkPartialUploadPath(t, address, "/v1/jobs", closeWrite, status, code)
}

func checkPartialUploadPath(t *testing.T, address, path string, closeWrite bool, status int, code string) {
	t.Helper()
	conn, err := net.DialTimeout("tcp", address, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(3 * time.Second))
	fmt.Fprintf(conn, "POST %s HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 10\r\n\r\n{", path)
	if closeWrite {
		if err := conn.(*net.TCPConn).CloseWrite(); err != nil {
			t.Fatal(err)
		}
	}
	res, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var got struct{ Code string }
	if err := json.NewDecoder(res.Body).Decode(&got); err != nil || res.StatusCode != status || got.Code != code {
		t.Fatalf("partial upload: %d %q %v", res.StatusCode, got.Code, err)
	}
}

// A commit that has already started can finish after the deadline.
type delayedCommit struct{}

func (delayedCommit) SaveRegistration(ctx context.Context, _ registry.JobKey, _ registry.Registration) (registry.JobState, error) {
	<-ctx.Done()
	return registry.JobState{LastVersion: 1}, nil
}

func TestRegistrationCommitOutcome(t *testing.T) {
	cfg := config.Registry{MaxConcurrentEvaluations: 1, MaxRegistrationBodySize: 1024, RegistrationTimeout: 200 * time.Millisecond}
	handler := NewRegistrationHandler(cfg, nomad.NewEvaluator("global"), delayedCommit{})
	c := loadContract(t, handler)
	c.check(t, post(databaseBody), true, 201)
	ctx, cancel := context.WithDeadline(t.Context(), time.Now().Add(-time.Second))
	defer cancel()
	w := c.check(t, post(databaseBody).WithContext(ctx), true, 503)
	if !strings.Contains(w.Body.String(), "registration_timeout") {
		t.Fatalf("timeout: %s", w.Body)
	}
}

type panickingEvaluator struct{}

func (panickingEvaluator) Evaluate([]byte, []byte) (nomad.Identity, error) {
	panic("private-marker")
}

func TestEvaluationPanic(t *testing.T) {
	c, db := setupRegistration(t, panickingEvaluator{})
	c.reject(t, db, post(databaseBody), true, 500, "internal_error")
}

// Simulate an evaluator returning an identity that cannot be encoded as JSON.
type invalidIdentityEvaluator struct{}

func (invalidIdentityEvaluator) Evaluate([]byte, []byte) (nomad.Identity, error) {
	return nomad.Identity{Namespace: "default", JobID: "private-marker\xff"}, nil
}

func TestRegistrationEncodingFailureAfterCommit(t *testing.T) {
	c, db := setupRegistration(t, invalidIdentityEvaluator{})
	w := c.check(t, post(databaseBody), true, 500)
	var result struct{ Code, Message string }
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Code != "internal_error" || !strings.Contains(result.Message, "was registered") ||
		!strings.Contains(result.Message, "Do not retry") {
		t.Fatal("expected an error confirming registration and warning against a retry")
	}
	if strings.Contains(result.Message, "private-marker") || w.Result().Header.Get("Location") != "" {
		t.Fatal("error exposed the invalid identity")
	}
	var count int
	if err := db.QueryRowContext(t.Context(), "SELECT count(*) FROM versions").Scan(&count); err != nil || count != 1 {
		t.Fatalf("committed versions = %d, err = %v", count, err)
	}
}

type interruptedResponse struct {
	*httptest.ResponseRecorder
	statuses []int
	writes   int
}

func (w *interruptedResponse) WriteHeader(status int) {
	w.statuses = append(w.statuses, status)
	w.ResponseRecorder.WriteHeader(status)
}

func (w *interruptedResponse) Write(body []byte) (int, error) {
	w.writes++
	return len(body) / 2, net.ErrClosed
}

func TestRegistrationInterruptedResponse(t *testing.T) {
	c, _ := setupRegistration(t, nomad.NewEvaluator("global"))
	w := &interruptedResponse{ResponseRecorder: httptest.NewRecorder()}
	c.handler.ServeHTTP(w, post(databaseBody))
	if len(w.statuses) != 1 || w.statuses[0] != 201 || w.writes != 1 {
		t.Fatalf("statuses %v, write attempts %d", w.statuses, w.writes)
	}
	got := c.check(t, httptest.NewRequest("GET", "/v1/jobs/database", nil), true, 200)
	var job registry.Job
	if err := json.Unmarshal(got.Body.Bytes(), &job); err != nil || job.VersionCount != 1 || job.DefaultVersion != 1 || job.ModifyIndex != 1 {
		t.Fatalf("job after interrupted response: %+v, %v", job, err)
	}
}

func targetJSON(namespace, jobID, region string) string {
	return fmt.Sprintf(`{"namespace":%q,"job_id":%q,"region":%q}`, namespace, jobID, region)
}

func TestRegisterReviewedTarget(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	c.check(t, post(databaseBody), true, 201)
	matching := targetJSON("default", "api", "global")
	w := c.check(t, post(apiBody(`,"reviewed_target":`+matching)), true, 201)
	var got registeredVersion
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || got != (registeredVersion{"api", "default", 1}) {
		t.Fatalf("matching target registered %s", w.Body)
	}
	c.check(t, post(apiBody("")), true, 201)

	for _, target := range []string{
		targetJSON("other", "api", "global"),
		targetJSON("default", "other", "global"),
		targetJSON("default", "api", "other"),
	} {
		c.reject(t, db, post(apiBody(`,"modify_index":2,"reviewed_target":`+target)), true, 409, "target_mismatch")
	}
	c.reject(t, db, post(apiBody(`,"set_default":true,"modify_index":1,"reviewed_target":`+matching)), true, 409, "modify_index_conflict")
	c.reject(t, db, post(apiBody(`,"set_default":true,"reviewed_target":`+matching)), true, 400, "invalid_request")
	missing := strings.Replace(apiBody(`,"modify_index":2,"reviewed_target":`+matching), "database", "missing", 1)
	c.reject(t, db, post(missing), true, 409, "dependency_not_found")

	var last, index, def, versions int
	err := db.QueryRowContext(t.Context(), `
		SELECT last_version, modify_index, default_version, (SELECT count(*) FROM versions WHERE job_id = 'api')
		FROM jobs WHERE namespace = 'default' AND job_id = 'api'`).Scan(&last, &index, &def, &versions)
	if err != nil || last != 2 || index != 2 || def != 1 || versions != 2 {
		t.Fatalf("counters after rejected registrations: %d %d %d %d, %v", last, index, def, versions, err)
	}
}

type switchingEvaluator struct {
	mu         sync.Mutex
	calls      int
	identities []nomad.Identity
}

func (e *switchingEvaluator) Evaluate([]byte, []byte) (nomad.Identity, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	index := min(e.calls, len(e.identities)-1)
	e.calls++
	return e.identities[index], nil
}

func TestRegistrationAfterChangedEvaluation(t *testing.T) {
	first := nomad.Identity{Namespace: "default", JobID: "database", Region: "global"}
	second := nomad.Identity{Namespace: "team", JobID: "database", Region: "global"}
	e := &switchingEvaluator{identities: []nomad.Identity{first, second}}
	c, db := setupRegistration(t, e)

	w := c.check(t, postEvaluation(databaseBody), true, 200)
	var preview evaluatedTarget
	if err := json.Unmarshal(w.Body.Bytes(), &preview); err != nil || preview != (evaluatedTarget{"database", "default", "global"}) {
		t.Fatalf("preview %s, %v", w.Body, err)
	}
	body := func(target nomad.Identity) string {
		return strings.TrimSuffix(databaseBody, "}") + `,"reviewed_target":` +
			targetJSON(target.Namespace, target.JobID, target.Region) + "}"
	}
	c.reject(t, db, post(body(first)), true, 409, "target_mismatch")
	var count int
	if err := db.QueryRowContext(t.Context(), "SELECT count(*) FROM versions").Scan(&count); err != nil || count != 0 {
		t.Fatalf("versions after mismatch = %d, %v", count, err)
	}
	w = c.check(t, post(body(second)), true, 201)
	var registered registeredVersion
	if err := json.Unmarshal(w.Body.Bytes(), &registered); err != nil || registered != (registeredVersion{"database", "team", 1}) {
		t.Fatalf("fresh review registration %s, %v", w.Body, err)
	}
}

func TestRegistrationDiagnostics(t *testing.T) {
	c, db := setupRegistration(t, nomad.NewEvaluator("global"))
	invalidVariables := fmt.Sprintf(`{"jobspec":%q,"variables":{"n":["private-marker"]}}`, source)
	before := dataVersion(t, db)
	w := c.check(t, post(invalidVariables), true, 400)
	var failure errorResponse
	if err := json.Unmarshal(w.Body.Bytes(), &failure); err != nil {
		t.Fatal(err)
	}
	if failure.Code != "invalid_jobspec" || failure.Diagnostic == nil || failure.Diagnostic.Input != "variables" ||
		failure.Diagnostic.Line == nil || failure.Diagnostic.Column == nil ||
		*failure.Diagnostic.Line != 1 || *failure.Diagnostic.Column != 6 ||
		strings.Contains(w.Body.String(), "private-marker") {
		t.Fatalf("unexpected variable diagnostic %s", w.Body)
	}
	if dataVersion(t, db) != before {
		t.Fatal("rejected registration changed the registry")
	}

	w = c.check(t, post(fmt.Sprintf(`{"jobspec":%q}`, source)), true, 400)
	failure = errorResponse{}
	if err := json.Unmarshal(w.Body.Bytes(), &failure); err != nil || failure.Code != "invalid_jobspec" ||
		failure.Diagnostic == nil || failure.Diagnostic.Input != "variables" ||
		failure.Diagnostic.Line != nil || failure.Diagnostic.Column != nil {
		t.Fatalf("unexpected missing variable diagnostic %s, %v", w.Body, err)
	}

	c.check(t, post(databaseBody), true, 201)
	c.check(t, post(databaseBody), true, 201)
	conflict := strings.Replace(apiBody(""), "]", `,{"job_id":"database","version":2}]`, 1)
	before = dataVersion(t, db)
	w = c.check(t, post(conflict), true, 409)
	failure = errorResponse{}
	if err := json.Unmarshal(w.Body.Bytes(), &failure); err != nil || failure.Code != "dependency_conflict" ||
		failure.Message != `graph requires versions 1 and 2 of job "database"` || failure.Diagnostic != nil ||
		strings.Contains(w.Body.String(), "diagnostic") {
		t.Fatalf("dependency conflict contract changed: %s, %v", w.Body, err)
	}
	if dataVersion(t, db) != before {
		t.Fatal("dependency conflict changed the registry")
	}
}
