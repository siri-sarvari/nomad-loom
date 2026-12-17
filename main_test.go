package main

import (
	"encoding/json"
	"log/slog"
	"os"
	"strings"
	"testing"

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
			config: `token = "synthetic-secret"`, code: 1, wantErr: "local.hcl:1,1",
		},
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
			code := run(tt.args, &stdout, &stderr)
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
		name, input string
		code        int
		want        []string
	}{
		{"defaults", "", 0, []string{`"level":"INFO"`, `"component":"server"`}},
		{"text debug", `log_format = "text"
log_level = "DEBUG"
# token=synthetic-secret
# job "private-job" {}`, 0, []string{"level=DEBUG", "component=server", "level=INFO"}},
		{"invalid level", `log_level = "synthetic-secret"`, 1, []string{`"level":"ERROR"`, "log_level"}},
		{"credentials", "log_level = \"DEBUG\"\npassword = \"synthetic-secret\"", 1, []string{"Unsupported argument"}},
		{"jobspec", `job "private-job" { token = "synthetic-secret" }`, 1, []string{"Unsupported block type"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Chdir(t.TempDir())
			if err := os.WriteFile("nomad-loom.hcl", []byte(tt.input), 0600); err != nil {
				t.Fatal(err)
			}
			var stdout, stderr strings.Builder
			if code := run(nil, &stdout, &stderr); code != tt.code {
				t.Fatalf("exit %d, stderr %q", code, stderr.String())
			}
			got := stderr.String()
			for _, want := range tt.want {
				if !strings.Contains(got, want) {
					t.Errorf("stderr %q missing %q", got, want)
				}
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
				"password", "synthetic-password", "jobspec", `job "synthetic-job" {}`,
				"config", map[string]string{"key": "synthetic-key"},
				slog.Group("request", "reason", "synthetic-data"))
			if got := out.String(); !strings.Contains(got, "details") || strings.Contains(got, "synthetic-") {
				t.Fatalf("unexpected debug output %q", got)
			}
		})
	}
}
