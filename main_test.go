package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/siri-sarvari/nomad-loom/internal/config"
	"github.com/siri-sarvari/nomad-loom/internal/nomad"
)

func TestRun(t *testing.T) {
	for _, tt := range []struct {
		name    string
		args    []string
		config  string
		code    int
		wantOut string
		wantErr string
	}{
		{name: "conventional", config: "http { port = 0 }", wantOut: "Nomad Loom\n", wantErr: "server configuration validated"},
		{
			name: "explicit", args: []string{"-config", "local.hcl"},
			config: `logging { level = "WARN" }
http { port = 0 }`, wantOut: "Nomad Loom\n",
		},
		{
			name: "invalid configuration", args: []string{"-config=local.hcl"},
			config: `token = "synthetic-secret"`, code: 1, wantErr: "line 1, column 1",
		},
		{name: "missing file", args: []string{"-config", "synthetic-secret.hcl"}, code: 1, wantErr: "cannot read configuration file"},
		{name: "empty path", args: []string{"-config="}, code: 2, wantErr: "non-empty path"},
		{name: "multiple files", args: []string{"-config=a", "-config=b"}, code: 2, wantErr: "one non-empty path"},
		{name: "positional path", args: []string{"local.hcl"}, code: 2, wantErr: "-config"},
		{name: "unknown flag", args: []string{"-token=synthetic-secret"}, code: 2, wantErr: "Usage:"},
		{name: "help", args: []string{"-help"}, wantErr: "-config"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Chdir(t.TempDir())
			if tt.config != "" {
				path := "local.hcl"
				if len(tt.args) == 0 {
					path = "nomad-loom.hcl"
				}
				if err := os.WriteFile(path, []byte(tt.config), 0600); err != nil {
					t.Fatal(err)
				}
			}

			var stdout, stderr strings.Builder
			code := runUntilStarted(t, tt.args, &stdout, &stderr)
			if code != tt.code || stdout.String() != tt.wantOut {
				t.Errorf("exit %d, stdout %q, want %d, %q", code, stdout.String(), tt.code, tt.wantOut)
			}
			got := stderr.String()
			if tt.wantErr == "" && got != "" || !strings.Contains(got, tt.wantErr) {
				t.Errorf("stderr = %q, want %q", got, tt.wantErr)
			}
			if strings.Contains(got, "synthetic-secret") {
				t.Error("stderr exposed a configuration value")
			}
		})
	}
}

func TestInvalidStoragePathPreventsStartup(t *testing.T) {
	t.Chdir(t.TempDir())
	const path = "synthetic-secret.hcl"
	const input = `logging { level = "DEBUG" }
http { port = 0 }
storage { path = 123456789 }`
	if err := os.WriteFile(path, []byte(input), 0600); err != nil {
		t.Fatal(err)
	}
	var stdout, stderr strings.Builder
	code := runUntilStarted(t, []string{"-config", path}, &stdout, &stderr)
	if code != 1 || stdout.Len() != 0 {
		t.Fatalf("exit %d, stdout %q", code, stdout.String())
	}
	if got := stderr.String(); !strings.Contains(got, "storage.path must be a string") || strings.Contains(got, "synthetic-secret") || strings.Contains(got, "123456789") {
		t.Errorf("expected safe storage.path diagnostic, got %q", got)
	}
	entries, err := os.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != path {
		t.Errorf("expected only configuration file, got %v", entries)
	}
}

func TestLogFiltering(t *testing.T) {
	levels := []slog.Level{slog.LevelDebug, slog.LevelInfo, slog.LevelWarn, slog.LevelError}
	for _, level := range levels {
		t.Run(level.String(), func(t *testing.T) {
			var out strings.Builder
			logger := newLogger(&out, config.Config{Logging: config.Logging{Format: "json", Level: level}})
			logger.Debug("details")
			logger.Info("ready")
			logger.Warn("retrying")
			logger.Error("failed")
			dec := json.NewDecoder(strings.NewReader(out.String()))
			for _, want := range levels {
				if want < level {
					continue
				}
				var record struct{ Level, Component, Msg string }
				if err := dec.Decode(&record); err != nil {
					t.Fatal(err)
				}
				if record.Level != want.String() || record.Component != "server" || record.Msg == "" {
					t.Fatalf("unexpected record %+v, want %s", record, want)
				}
			}
			if dec.More() {
				t.Fatal("unexpected extra log record")
			}
		})
	}
}

func TestStartupDiagnostics(t *testing.T) {
	for _, tt := range []struct {
		name, input   string
		code, records int
		want          []string
	}{
		{"defaults", "http { port = 0 }", 0, 2, []string{`"level":"INFO"`, `"component":"server"`}},
		{"text debug", `logging {
  format = "text"
  level = "DEBUG"
}
# token=synthetic-secret
# job "private-job" {}
http { port = 0 }`, 0, 3, []string{"level=DEBUG", "component=server", "level=INFO"}},
		{"storage failure", `logging { format = "text" }
storage { path = "synthetic-secret/missing.db" }`, 1, 2, []string{"level=ERROR", "storage initialization failed", "cannot open SQLite database"}},
		{"invalid drain timeout", `drain_timeout = "synthetic-secret"`, 1, 1, []string{"drain_timeout", "positive duration"}},
		{"invalid level", `logging { level = "synthetic-secret" }`, 1, 1, []string{`"level":"ERROR"`, "logging.level"}},
		{"credentials", "logging { level = \"DEBUG\" }\npassword = \"synthetic-secret\"", 1, 1, []string{"Unsupported argument"}},
		{"jobspec", `job "private-job" { token = "synthetic-secret" }`, 1, 1, []string{"Unsupported block type"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Chdir(t.TempDir())
			const path = "synthetic-secret.hcl"
			if err := os.WriteFile(path, []byte(tt.input), 0600); err != nil {
				t.Fatal(err)
			}
			var stdout, stderr strings.Builder
			if code := runUntilStarted(t, []string{"-config", path}, &stdout, &stderr); code != tt.code {
				t.Fatalf("exit %d, stderr %q", code, stderr.String())
			}
			got := stderr.String()
			for _, want := range tt.want {
				if !strings.Contains(got, want) {
					t.Errorf("stderr %q missing %q", got, want)
				}
			}
			if strings.Count(got, "\n") != tt.records {
				t.Errorf("expected %d startup records, got %q", tt.records, got)
			}
			if strings.Contains(got, "synthetic-secret") || strings.Contains(got, "private-job") {
				t.Fatal("sensitive input in diagnostics")
			}
		})
	}
}

func TestDebugAttributes(t *testing.T) {
	for _, format := range []string{"json", "text"} {
		t.Run(format, func(t *testing.T) {
			var out strings.Builder
			logger := newLogger(&out, config.Config{Logging: config.Logging{Format: format, Level: slog.LevelDebug}})
			logger.With("token", "synthetic-token").Debug("details",
				"reason", "synthetic-reason", "password", "synthetic-password", "jobspec", `job "synthetic-job" {}`,
				"config", map[string]string{"key": "synthetic-key"},
				slog.Group("request", "reason", "synthetic-data"))
			if got := out.String(); !strings.Contains(got, "details") || strings.Contains(got, "synthetic-") {
				t.Fatalf("unexpected debug output %q", got)
			}
		})
	}
}

type bannerWriter struct {
	io.Writer
	stop context.CancelFunc
}

func (w bannerWriter) Write(p []byte) (int, error) {
	n, err := w.Writer.Write(p)
	w.stop()
	return n, err
}

func runUntilStarted(t *testing.T, args []string, stdout, stderr io.Writer) int {
	ctx, stop := context.WithCancel(t.Context())
	defer stop()
	return run(ctx, args, bannerWriter{stdout, stop}, stderr)
}

type failingComponent struct {
	startErr, closeErr error
	started, closed    bool
}

func (c *failingComponent) Start(context.Context, context.Context) error {
	c.started = true
	return c.startErr
}

func (c *failingComponent) StopAccepting() {}
func (c *failingComponent) Drained() <-chan struct{} {
	done := make(chan struct{})
	close(done)
	return done
}

func (c *failingComponent) Close() error {
	c.closed = true
	return c.closeErr
}

type closeFunc func() error

func (f closeFunc) Close() error { return f() }

func TestComponentDiagnostics(t *testing.T) {
	for _, phase := range []string{"startup", "shutdown"} {
		t.Run(phase, func(t *testing.T) {
			ctx, stop := context.WithCancel(t.Context())
			defer stop()
			component := &failingComponent{}
			cause := errors.New("synthetic-secret")
			if phase == "startup" {
				component.startErr = cause
			} else {
				component.closeErr = cause
			}
			storeClosed := false
			store := closeFunc(func() error {
				if component.closed != (phase == "shutdown") {
					t.Error("unexpected component state when closing storage")
				}
				storeClosed = true
				return nil
			})
			var stdout, stderr strings.Builder
			code := serve(ctx, newLogger(&stderr, config.Config{}), bannerWriter{&stdout, stop}, store, time.Second, component)
			if code != 1 || !storeClosed {
				t.Fatalf("exit %d, storage closed %v", code, storeClosed)
			}
			if (stdout.Len() > 0) != (phase == "shutdown") {
				t.Errorf("unexpected stdout %q", stdout.String())
			}
			got := stderr.String()
			if !strings.Contains(got, "failingComponent "+phase+" failed") || strings.Contains(got, "synthetic-secret") {
				t.Errorf("unexpected diagnostics %q", got)
			}
		})
	}
}

func TestStorageFailurePreventsComponentStartup(t *testing.T) {
	t.Chdir(t.TempDir())
	if err := os.WriteFile("nomad-loom.hcl", []byte(`storage { path = "missing/loom.db" }`), 0600); err != nil {
		t.Fatal(err)
	}
	var stderr strings.Builder
	c := &failingComponent{startErr: errors.New("unexpected startup")}
	code := run(t.Context(), nil, io.Discard, &stderr, c)
	if code != 1 || !strings.Contains(stderr.String(), "storage initialization failed") || c.started {
		t.Fatalf("exit %d, started %v, stderr %q", code, c.started, stderr.String())
	}
}

type busyComponent struct{ failingComponent }

func (*busyComponent) Drained() <-chan struct{} { return nil }

func TestConfiguredDrainTimeout(t *testing.T) {
	t.Chdir(t.TempDir())
	if err := os.WriteFile("nomad-loom.hcl", []byte(`drain_timeout = "750ms"
http { port = 0 }`), 0600); err != nil {
		t.Fatal(err)
	}
	synctest.Test(t, func(t *testing.T) {
		ctx, stop := context.WithCancel(t.Context())
		defer stop()
		var stderr strings.Builder
		start := time.Now()
		code := run(ctx, nil, bannerWriter{io.Discard, stop}, &stderr, &busyComponent{})
		if code != 0 || !strings.Contains(stderr.String(), "shutdown deadline reached") {
			t.Fatalf("exit %d, stderr %q", code, stderr.String())
		}
		if elapsed := time.Since(start); elapsed != 750*time.Millisecond {
			t.Errorf("elapsed %v, want 750ms", elapsed)
		}
	})
}

func configureTestHTTP(t *testing.T) {
	t.Helper()
	t.Chdir(t.TempDir())
	if err := os.WriteFile("nomad-loom.hcl", []byte("http { port = 0 }"), 0600); err != nil {
		t.Fatal(err)
	}
}

func startTestHTTP(t *testing.T) (string, func()) {
	t.Helper()
	base, shutdown, _ := startTestHTTPLogs(t)
	return base, shutdown
}

func startTestHTTPLogs(t *testing.T) (string, func(), *strings.Builder) {
	t.Helper()
	ctx, stop := context.WithTimeout(t.Context(), 10*time.Second)

	started := make(chan struct{})
	done := make(chan int, 1)
	logs := new(strings.Builder)
	go func() {
		done <- run(ctx, nil, bannerWriter{io.Discard, func() { close(started) }}, logs)
	}()
	select {
	case <-started:
	case code := <-done:
		stop()
		t.Fatalf("exit %d before startup: %s", code, logs.String())
	case <-ctx.Done():
		stop()
		t.Fatal("startup timeout")
	}
	shutdown := sync.OnceFunc(func() {
		stop()
		if code := <-done; code != 0 {
			t.Errorf("shutdown exit %d: %s", code, logs.String())
		}
		if strings.Contains(logs.String(), "private-marker") {
			t.Error("registration inputs leaked into server log")
		}
	})
	t.Cleanup(shutdown)
	var record struct {
		Port int `json:"http_port"`
	}
	dec := json.NewDecoder(strings.NewReader(logs.String()))
	for dec.More() {
		if err := dec.Decode(&record); err != nil {
			t.Fatal(err)
		}
	}
	return fmt.Sprintf("http://127.0.0.1:%d", record.Port), shutdown, logs
}

func TestHTTPRestart(t *testing.T) {
	configureTestHTTP(t)
	for i := range 2 {
		t.Run(fmt.Sprintf("start-%d", i), func(t *testing.T) {
			base, _ := startTestHTTP(t)
			client := http.Client{Timeout: 2 * time.Second}
			check := func(path string, want int) {
				t.Helper()
				res, err := client.Get(base + "/health/" + path)
				if err != nil {
					t.Fatal(err)
				}
				defer res.Body.Close()
				body, err := io.ReadAll(res.Body)
				if err != nil || len(body) != 0 || res.StatusCode != want {
					t.Fatalf("%s: status %d, body %q, err %v", path, res.StatusCode, body, err)
				}
			}
			res, err := client.Post(base+"/v1/jobs", "application/json", strings.NewReader(`{"jobspec":"private-marker","variables":{"value":"private-marker"}}`))
			if err != nil {
				t.Fatal(err)
			}
			res.Body.Close()
			if res.StatusCode != 400 {
				t.Errorf("invalid registration status %d", res.StatusCode)
			}
			check("live", 200)
			check("ready", 200)
			if i == 0 {
				db, err := sql.Open("sqlite", "nomad-loom.db?_txlock=immediate")
				if err != nil {
					t.Fatal(err)
				}
				defer db.Close()
				tx, err := db.Begin()
				if err != nil {
					t.Fatal(err)
				}
				defer tx.Rollback()
				check("ready", 503)
				check("live", 200)
				if err := tx.Rollback(); err != nil {
					t.Fatal(err)
				}
				check("ready", 200)
			}
		})
	}
}

func TestHTTPBindFailure(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	t.Chdir(t.TempDir())
	cfg := fmt.Sprintf("http { port = %d }", ln.Addr().(*net.TCPAddr).Port)
	if err := os.WriteFile("nomad-loom.hcl", []byte(cfg), 0600); err != nil {
		t.Fatal(err)
	}
	var out, logs strings.Builder
	if code := runUntilStarted(t, nil, &out, &logs); code != 1 || out.Len() != 0 || !strings.Contains(logs.String(), "HTTP startup failed") {
		t.Fatalf("exit %d, stdout %q, stderr %q", code, out.String(), logs.String())
	}
	if !strings.Contains(logs.String(), "http.address and http.port") || strings.Contains(logs.String(), ln.Addr().String()) {
		t.Fatalf("expected safe listener guidance, got %q", logs.String())
	}
}

func TestHTTPNomadDisabled(t *testing.T) {
	configureTestHTTP(t)
	base, shutdown, _ := startTestHTTPLogs(t)
	client := http.Client{Timeout: 2 * time.Second}
	for path, want := range map[string]int{"/health/live": 200, "/health/ready": 200, "/health/nomad": 503} {
		res, err := client.Get(base + path)
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(res.Body)
		res.Body.Close()
		if err != nil || res.StatusCode != want || len(data) != 0 {
			t.Fatalf("%s: status %d, body %q, err %v", path, res.StatusCode, data, err)
		}
	}
	res, err := client.Get(base + "/v1/nomad/status")
	if err != nil {
		t.Fatal(err)
	}
	var got nomad.Status
	if err := json.NewDecoder(res.Body).Decode(&got); err != nil {
		res.Body.Close()
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 200 || got.Configured || got.Status != nomad.StatusDisabled ||
		got.Region != "global" || got.Reachability != nomad.ReachabilityUnknown ||
		got.Authentication != nomad.AuthenticationNotConfigured || got.ObservedAt != nil || got.CredentialRejectedAt != nil {
		t.Fatalf("status = %d %+v", res.StatusCode, got)
	}
	shutdown()
}

func TestHTTPNomadOfflineStartupStartsAndRedactsConfiguration(t *testing.T) {
	t.Chdir(t.TempDir())
	const token = "synthetic-token-marker"
	const uiAddress = "https://nomad-ui.example.test:4646/ui"
	if err := os.WriteFile("nomad.token", []byte(token), 0600); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`raw-upstream-diagnostic-marker`))
	}))
	server.Config.ErrorLog = log.New(io.Discard, "", 0)
	server.StartTLS()
	defer server.Close()
	input := fmt.Sprintf(`http { port = 0 }
nomad {
  region = "west"
  address = %q
  ui_address = %q
  authentication = "token"
  token_file = "nomad.token"
  cluster_epoch = "epoch-1"
}`, server.URL, uiAddress)
	if err := os.WriteFile("nomad-loom.hcl", []byte(input), 0600); err != nil {
		t.Fatal(err)
	}
	base, shutdown, logs := startTestHTTPLogs(t)
	client := http.Client{Timeout: 3 * time.Second}

	res, err := client.Get(base + "/health/nomad")
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(res.Body)
	res.Body.Close()
	if err != nil || res.StatusCode != 503 || len(body) != 0 {
		t.Fatalf("/health/nomad: status %d, body %q, err %v", res.StatusCode, body, err)
	}
	for _, path := range []string{"/health/live", "/health/ready"} {
		res, err := client.Get(base + path)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode != 200 || len(body) != 0 {
			t.Fatalf("%s: status %d, body %q", path, res.StatusCode, body)
		}
	}

	res, err = client.Get(base + "/v1/nomad/status")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := io.ReadAll(res.Body)
	res.Body.Close()
	if err != nil || res.StatusCode != 200 {
		t.Fatalf("/v1/nomad/status: status %d, body %q, err %v", res.StatusCode, raw, err)
	}
	var got nomad.Status
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	if !got.Configured || got.Region != "west" || got.Status != nomad.StatusUnavailable ||
		got.Reachability != nomad.ReachabilityUnreachable || got.Authentication != nomad.AuthenticationUnknown ||
		got.ObservedAt == nil || got.CredentialRejectedAt != nil {
		t.Fatalf("status = %+v", got)
	}
	shutdown()
	host := strings.TrimPrefix(server.URL, "https://")
	for _, marker := range []string{token, host, uiAddress, "raw-upstream-diagnostic-marker"} {
		if strings.Contains(string(raw), marker) {
			t.Fatalf("status response exposed %q: %s", marker, raw)
		}
		if strings.Contains(logs.String(), marker) {
			t.Fatalf("logs exposed %q: %s", marker, logs.String())
		}
	}
}

func TestHTTPNomadTokenlessOnline(t *testing.T) {
	t.Chdir(t.TempDir())
	var regionMu sync.Mutex
	var region string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/status/leader" {
			http.NotFound(w, r)
			return
		}
		regionMu.Lock()
		region = r.URL.Query().Get("region")
		regionMu.Unlock()
		_, _ = w.Write([]byte(`"127.0.0.1:4647"`))
	}))
	defer server.Close()
	input := fmt.Sprintf(`http { port = 0 }
nomad {
  region = "west"
  address = %q
  ui_address = "https://nomad-ui.example.test:4646/ui"
  authentication = "none"
  cluster_epoch = "epoch-1"
}`, server.URL)
	if err := os.WriteFile("nomad-loom.hcl", []byte(input), 0600); err != nil {
		t.Fatal(err)
	}
	base, shutdown, logs := startTestHTTPLogs(t)
	client := http.Client{Timeout: 3 * time.Second}
	res, err := client.Get(base + "/health/nomad")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || len(body) != 0 {
		t.Fatalf("/health/nomad: status %d, body %q", res.StatusCode, body)
	}
	res, err = client.Get(base + "/v1/nomad/status")
	if err != nil {
		t.Fatal(err)
	}
	var got nomad.Status
	if err := json.NewDecoder(res.Body).Decode(&got); err != nil {
		res.Body.Close()
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 200 || got.Status != nomad.StatusOnline || got.Reachability != nomad.ReachabilityReachable ||
		got.Authentication != nomad.AuthenticationTokenless || got.ObservedAt == nil || got.CredentialRejectedAt != nil {
		t.Fatalf("status = %d %+v", res.StatusCode, got)
	}
	regionMu.Lock()
	gotRegion := region
	regionMu.Unlock()
	if gotRegion != "west" {
		t.Fatalf("region = %q, want west", gotRegion)
	}
	shutdown()
	if host := strings.TrimPrefix(server.URL, "http://"); strings.Contains(logs.String(), host) {
		t.Fatalf("logs exposed internal address %q: %s", host, logs.String())
	}
}

func TestInvalidNomadTokenFilePreventsStartup(t *testing.T) {
	t.Chdir(t.TempDir())
	input := `http { port = 0 }
nomad {
  address = "https://nomad.example.test:4646"
  authentication = "token"
  token_file = "synthetic-token-file-path"
  cluster_epoch = "epoch-1"
}`
	if err := os.WriteFile("nomad-loom.hcl", []byte(input), 0600); err != nil {
		t.Fatal(err)
	}
	var stdout, stderr strings.Builder
	code := runUntilStarted(t, nil, &stdout, &stderr)
	if code != 1 || stdout.Len() != 0 {
		t.Fatalf("exit %d, stdout %q", code, stdout.String())
	}
	if got := stderr.String(); !strings.Contains(got, "nomad.token_file") || strings.Contains(got, "synthetic-token-file-path") {
		t.Fatalf("stderr = %q", got)
	}
	entries, err := os.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "nomad-loom.hcl" {
		t.Fatalf("startup created files before rejecting token file: %v", entries)
	}
}

func TestConfiguredNomadRuntimeCarriesEpoch(t *testing.T) {
	t.Chdir(t.TempDir())
	input := `nomad {
  region = "west"
  address = "http://127.0.0.1:4646"
  authentication = "none"
  cluster_epoch = "epoch-42"
}`
	if err := os.WriteFile("nomad-loom.hcl", []byte(input), 0600); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Load("")
	if err != nil {
		t.Fatal(err)
	}
	runtime := newNomadRuntime(cfg, nil)
	if runtime.Region() != "west" || runtime.ClusterEpoch() != "epoch-42" {
		t.Fatalf("runtime scope = %q/%q", runtime.Region(), runtime.ClusterEpoch())
	}
}

func TestHTTPNomadRedactsUpstreamDiagnostics(t *testing.T) {
	t.Chdir(t.TempDir())
	t.Setenv("NOMAD_TOKEN", "synthetic-environment-token")
	const marker = "raw-upstream-diagnostic-marker"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/status/leader" {
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte(marker))
			return
		}
		http.NotFound(w, r)
	}))
	defer server.Close()
	input := fmt.Sprintf(`http { port = 0 }
nomad {
  address = %q
  authentication = "none"
  cluster_epoch = "epoch-1"
}`, server.URL)
	if err := os.WriteFile("nomad-loom.hcl", []byte(input), 0600); err != nil {
		t.Fatal(err)
	}
	base, shutdown, logs := startTestHTTPLogs(t)
	client := http.Client{Timeout: 3 * time.Second}
	res, err := client.Get(base + "/v1/nomad/status")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := io.ReadAll(res.Body)
	res.Body.Close()
	if err != nil || res.StatusCode != 200 {
		t.Fatalf("/v1/nomad/status: status %d, body %q, err %v", res.StatusCode, raw, err)
	}
	var got nomad.Status
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	if got.Status != nomad.StatusUnavailable || got.Reachability != nomad.ReachabilityUnreachable ||
		got.Authentication != nomad.AuthenticationTokenless || got.ObservedAt == nil || got.CredentialRejectedAt != nil {
		t.Fatalf("status = %+v", got)
	}
	shutdown()
	host := strings.TrimPrefix(server.URL, "http://")
	for _, value := range []string{marker, "synthetic-environment-token", host} {
		if strings.Contains(string(raw), value) {
			t.Fatalf("status response exposed %q: %s", value, raw)
		}
		if strings.Contains(logs.String(), value) {
			t.Fatalf("logs exposed %q: %s", value, logs.String())
		}
	}
}
