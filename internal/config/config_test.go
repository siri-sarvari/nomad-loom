package config

import (
	"os"
	"strings"
	"testing"
)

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
			wantErr: []string{defaultPath + ":1,1", "Unsupported argument", "unknown"},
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
			wantErr: []string{"custom.hcl:2,", "Unterminated template string"},
		},
		{
			name:    "unknown block",
			files:   map[string]string{defaultPath: "unknown {}"},
			wantErr: []string{defaultPath + ":1,1", "Unsupported block type", "unknown"},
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
				if err != nil || got != (Config{}) {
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
