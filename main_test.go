package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"os"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/siri-sarvari/nomad-loom/internal/config"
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
		{name: "defaults", wantOut: "Nomad Loom\n", wantErr: "server configuration validated"},
		{
			name: "explicit", args: []string{"-config", "local.hcl"},
			config: `log_level = "WARN"`, wantOut: "Nomad Loom\n",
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
				if err := os.WriteFile("local.hcl", []byte(tt.config), 0600); err != nil {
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

func TestLogFiltering(t *testing.T) {
	levels := []slog.Level{slog.LevelDebug, slog.LevelInfo, slog.LevelWarn, slog.LevelError}
	for _, level := range levels {
		t.Run(level.String(), func(t *testing.T) {
			var out strings.Builder
			logger := newLogger(&out, config.Config{LogFormat: "json", LogLevel: level})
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
		{"defaults", "", 0, 1, []string{`"level":"INFO"`, `"component":"server"`}},
		{"text debug", `log_format = "text"
log_level = "DEBUG"
# token=synthetic-secret
# job "private-job" {}`, 0, 2, []string{"level=DEBUG", "component=server", "level=INFO"}},
		{"storage failure", `log_format = "text"
storage_path = "synthetic-secret/missing.db"`, 1, 2, []string{"level=ERROR", "storage initialization failed", "cannot open SQLite database"}},
		{"invalid drain timeout", `drain_timeout = "synthetic-secret"`, 1, 1, []string{"drain_timeout", "positive duration"}},
		{"invalid level", `log_level = "synthetic-secret"`, 1, 1, []string{`"level":"ERROR"`, "log_level"}},
		{"credentials", "log_level = \"DEBUG\"\npassword = \"synthetic-secret\"", 1, 1, []string{"Unsupported argument"}},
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
			logger := newLogger(&out, config.Config{LogFormat: format, LogLevel: slog.LevelDebug})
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
	if err := os.WriteFile("nomad-loom.hcl", []byte(`storage_path = "missing/loom.db"`), 0600); err != nil {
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
	if err := os.WriteFile("nomad-loom.hcl", []byte(`drain_timeout = "750ms"`), 0600); err != nil {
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
