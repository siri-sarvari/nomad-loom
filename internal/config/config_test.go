package config

import (
	"log/slog"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/hashicorp/hcl/v2/gohcl"
	"github.com/hashicorp/hcl/v2/hclparse"
)

func TestExampleConfig(t *testing.T) {
	const path = "../../nomad-loom.hcl.example"
	got, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}

	// Loading fills omitted settings with defaults, so check presence separately.
	file, diags := hclparse.NewParser().ParseHCLFile(path)
	if diags.HasErrors() {
		t.Fatal(diags)
	}
	schema, _ := gohcl.ImpliedBodySchema(rawConfig{})
	for i := range schema.Attributes {
		schema.Attributes[i].Required = true
	}
	if _, diags := file.Body.Content(schema); diags.HasErrors() {
		t.Fatal(diags)
	}

	t.Chdir(t.TempDir())
	defaults, err := Load("")
	if err != nil {
		t.Fatal(err)
	}
	if got != defaults {
		t.Errorf("example = %+v, want defaults %+v", got, defaults)
	}
}

func TestLoad(t *testing.T) {
	for _, tt := range []struct {
		name    string
		path    string
		files   map[string]string
		wantErr []string
	}{
		{name: "defaults"},
		{name: "empty conventional file", files: map[string]string{defaultPath: ""}},
		{
			name:    "invalid conventional file",
			files:   map[string]string{defaultPath: `unknown = "synthetic-secret"`},
			wantErr: []string{defaultPath, "line 1, column 1", "Unsupported argument"},
		},
		{
			name:  "explicit file overrides invalid conventional file",
			path:  "custom.hcl",
			files: map[string]string{defaultPath: "bad =", "custom.hcl": "# Use defaults.\n"},
		},
		{
			name:    "missing explicit file does not fall back",
			path:    "missing.hcl",
			files:   map[string]string{defaultPath: ""},
			wantErr: []string{"missing.hcl"},
		},
		{
			name:    "explicit conventional path is required",
			path:    defaultPath,
			wantErr: []string{defaultPath},
		},
		{
			name:    "malformed expression",
			path:    "custom.hcl",
			files:   map[string]string{"custom.hcl": "# comment\nkey = \"synthetic-secret"},
			wantErr: []string{"custom.hcl", "line 2,", "Unterminated template string"},
		},
		{
			name:    "unknown block",
			files:   map[string]string{defaultPath: "unknown {}"},
			wantErr: []string{defaultPath, "line 1, column 1", "Unsupported block type"},
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Chdir(t.TempDir())
			for name, content := range tt.files {
				if err := os.WriteFile(name, []byte(content), 0600); err != nil {
					t.Fatal(err)
				}
			}
			got, err := Load(tt.path)
			if tt.wantErr == nil {
				if err != nil || got != (Config{LogFormat: "json", LogLevel: slog.LevelInfo, StorageBackend: "sqlite", StoragePath: "nomad-loom.db", DrainTimeout: 30 * time.Second, HTTPAddress: "127.0.0.1", HTTPPort: 8080}) {
					t.Fatalf("Load() = (%+v, %v), want defaults and no error", got, err)
				}
				return
			}
			if err == nil {
				t.Fatal("Load() succeeded with invalid configuration")
			}
			if strings.Contains(err.Error(), "synthetic-secret") {
				t.Error("Load() error exposed a configuration value")
			}
			for _, part := range tt.wantErr {
				if !strings.Contains(err.Error(), part) {
					t.Errorf("Load() error = %v, want %q", err, part)
				}
			}
		})
	}
}

func TestUnreadableFile(t *testing.T) {
	t.Chdir(t.TempDir())
	// A directory reliably fails ReadFile even when running as root.
	if err := os.Mkdir(defaultPath, 0700); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"", defaultPath} {
		if _, err := Load(path); err == nil || !strings.Contains(err.Error(), defaultPath) {
			t.Errorf("Load(%q) error = %v, want read error naming %s", path, err, defaultPath)
		}
	}
}

func TestSettings(t *testing.T) {
	for _, tt := range []struct {
		input   string
		want    Config
		wantErr string
	}{
		{`log_format = "text"`, Config{"text", slog.LevelInfo, "sqlite", "nomad-loom.db", 30 * time.Second, "127.0.0.1", 8080}, ""},
		{`log_level = "debug"`, Config{"json", slog.LevelDebug, "sqlite", "nomad-loom.db", 30 * time.Second, "127.0.0.1", 8080}, ""},
		{`log_level = "INFO"`, Config{"json", slog.LevelInfo, "sqlite", "nomad-loom.db", 30 * time.Second, "127.0.0.1", 8080}, ""},
		{`log_level = "WARN"`, Config{"json", slog.LevelWarn, "sqlite", "nomad-loom.db", 30 * time.Second, "127.0.0.1", 8080}, ""},
		{`log_level = "ERROR"`, Config{"json", slog.LevelError, "sqlite", "nomad-loom.db", 30 * time.Second, "127.0.0.1", 8080}, ""},
		{`storage_path = "data/loom.db"`, Config{"json", slog.LevelInfo, "sqlite", "data/loom.db", 30 * time.Second, "127.0.0.1", 8080}, ""},
		{`drain_timeout = "500ms"`, Config{"json", slog.LevelInfo, "sqlite", "nomad-loom.db", 500 * time.Millisecond, "127.0.0.1", 8080}, ""},
		{`drain_timeout = "1m"`, Config{"json", slog.LevelInfo, "sqlite", "nomad-loom.db", time.Minute, "127.0.0.1", 8080}, ""},
		{`http_address = "::1"
http_port = 65535`, Config{"json", slog.LevelInfo, "sqlite", "nomad-loom.db", 30 * time.Second, "::1", 65535}, ""},
		{`http_address = ""`, Config{}, "http_address"},
		{`http_address = "synthetic-secret"`, Config{}, "http_address"},
		{`http_port = -1`, Config{}, "http_port"},
		{`http_port = 65536`, Config{}, "http_port"},
		{`drain_timeout = "0s"`, Config{}, "drain_timeout"},
		{`drain_timeout = "-1s"`, Config{}, "drain_timeout"},
		{`drain_timeout = ""`, Config{}, "drain_timeout"},
		{`drain_timeout = 30`, Config{}, "drain_timeout"},
		{`drain_timeout = "unlimited"`, Config{}, "drain_timeout"},
		{`drain_timeout = "999999999999h"`, Config{}, "drain_timeout"},
		{`drain_timeout = "synthetic-secret"`, Config{}, "drain_timeout"},
		{`storage_backend = "synthetic-secret"`, Config{}, "storage_backend"},
		{`storage_path = ""`, Config{}, "storage_path"},
		{`storage_path = ":memory:"`, Config{}, "storage_path"},
		{`storage_path = "file:synthetic-secret?mode=memory"`, Config{}, "storage_path"},
		{`log_level = "INFO+1"`, Config{}, "log_level"},
		{`log_format = ""`, Config{}, "log_format"},
		{`log_format = "synthetic-secret"`, Config{}, "log_format"},
		{`log_level = "synthetic-secret"`, Config{}, "log_level"},
		{`log_level = ["synthetic-secret"]`, Config{}, defaultPath},
	} {
		t.Run(tt.input, func(t *testing.T) {
			t.Chdir(t.TempDir())
			if err := os.WriteFile(defaultPath, []byte(tt.input), 0600); err != nil {
				t.Fatal(err)
			}
			got, err := Load("")
			if tt.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tt.wantErr) || strings.Contains(err.Error(), "synthetic-secret") {
					t.Fatalf("want safe error containing %q, got %v", tt.wantErr, err)
				}
			} else if err != nil || got != tt.want {
				t.Fatalf("Load() = (%+v, %v), want %+v", got, err, tt.want)
			}
		})
	}
}
