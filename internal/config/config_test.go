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
	var raw rawConfig
	if diags := gohcl.DecodeBody(file.Body, nil, &raw); diags.HasErrors() {
		t.Fatal(diags)
	}
	if raw.HTTP == nil || raw.HTTP.Address == nil || raw.HTTP.Port == nil ||
		raw.Logging == nil || raw.Logging.Format == nil || raw.Logging.Level == nil ||
		raw.Nomad == nil || raw.Nomad.Region == nil ||
		raw.Nomad.Address != nil || raw.Nomad.UIAddress != nil || raw.Nomad.Authentication != nil ||
		raw.Nomad.TokenFile != nil || raw.Nomad.ClusterEpoch != nil ||
		raw.Storage == nil || raw.Storage.Backend == nil || raw.Storage.Path == nil ||
		raw.Registry == nil || raw.Registry.MaxConcurrentEvaluations == nil ||
		raw.Registry.MaxRegistrationBodySize == nil || raw.Registry.RegistrationTimeout == nil ||
		raw.DrainTimeout == nil {
		t.Fatal("example must set all settings with defaults and leave optional connection settings unset")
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

func expectedDefaults() Config {
	return Config{
		HTTP:         HTTP{Address: "127.0.0.1", Port: 8080, WriteTimeout: 15 * time.Second},
		Registry:     Registry{MaxConcurrentEvaluations: 4, MaxRegistrationBodySize: 1 << 20, RegistrationTimeout: 10 * time.Second},
		Logging:      Logging{Format: "json", Level: slog.LevelInfo},
		Nomad:        Nomad{Region: "global"},
		Storage:      Storage{Backend: "sqlite", Path: "nomad-loom.db"},
		DrainTimeout: 30 * time.Second,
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
				if err != nil || got != expectedDefaults() {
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
	defaults := expectedDefaults()
	custom := Config{
		HTTP:         HTTP{Address: "::1", Port: 65535, WriteTimeout: 15 * time.Second},
		Registry:     Registry{MaxConcurrentEvaluations: 2, MaxRegistrationBodySize: 2048, RegistrationTimeout: 13 * time.Second},
		Logging:      Logging{Format: "text", Level: slog.LevelDebug},
		Nomad:        Nomad{Region: "west-1"},
		Storage:      Storage{Backend: "sqlite", Path: "data/loom.db"},
		DrainTimeout: 500 * time.Millisecond,
	}
	ephemeral := defaults
	ephemeral.HTTP.Port = 0
	warn := defaults
	warn.Logging.Level = slog.LevelWarn
	errorLevel := defaults
	errorLevel.Logging.Level = slog.LevelError
	for _, tt := range []struct {
		input string
		want  Config
	}{
		{"http {}\nlogging {}\nstorage {}", defaults},
		{"nomad {}", defaults},
		{"registry {}", defaults},
		{`registry { max_registration_body_size = "1048576B" }`, defaults},
		{`logging { level = "INFO" }`, defaults},
		{`http { port = 0 }`, ephemeral},
		{`logging { level = "WARN" }`, warn},
		{`logging { level = "ERROR" }`, errorLevel},
		{`http {
  address = "::1"
  port = 65534 + 1
}
logging {
  format = "text"
  level = "debug"
}
nomad { region = "west-1" }
registry {
 max_concurrent_evaluations = 2
 max_registration_body_size = "2KiB"
 registration_timeout = "13s"
}
storage { path = true ? "data/loom.db" : "other.db" }
drain_timeout = "500ms"`, custom},
	} {
		t.Run(tt.input, func(t *testing.T) {
			t.Chdir(t.TempDir())
			if err := os.WriteFile(defaultPath, []byte(tt.input), 0600); err != nil {
				t.Fatal(err)
			}
			if got, err := Load(""); err != nil || got != tt.want {
				t.Fatalf("Load() = (%+v, %v), want %+v", got, err, tt.want)
			}
		})
	}
}

func TestInvalidSettings(t *testing.T) {
	for _, tt := range []struct{ input, wantErr string }{
		{"http {}\nport = 0", "Unsupported argument"},
		{"http {}\nhttp {}", "Duplicate http block"},
		{"nomad {}\nnomad {}", "Duplicate nomad block"},
		{`nomad "synthetic-secret" {}`, "Extraneous label for nomad"},
		{`nomad { region = null }`, "nomad.region must be a string"},
		{`nomad { region = 123 }`, "nomad.region must be a string"},
		{`nomad { region = "" }`, "nomad.region"},
		{`nomad { region = "synthetic-secret " }`, "nomad.region"},
		{`nomad { region = "west\u0000" }`, "nomad.region"},
		{`storage "synthetic-secret" {}`, "Extraneous label"},
		{`storage { synthetic-secret = true }`, "Unsupported argument"},
		{"logging {\n synthetic-secret {}\n}", "Unsupported block type"},
		{"http {\nport = 0\nport = 1\n}", "Attribute redefined"},
		{"drain_timeout = \"1s\"\ndrain_timeout = \"2s\"", "Attribute redefined"},
		{`http { address = "" }`, "http.address"},
		{`http { address = "synthetic-secret" }`, "http.address"},
		{`http { address = "fe80::1%eth0" }`, "http.address"},
		{`http { address = null }`, "http.address must be a string"},
		{`http { write_timeout = "20s" }`, "Unsupported argument"},
		{"registry {}\nregistry {}", "Duplicate registry block"},
		{`registry { max_concurrent_evaluations = 0 }`, "registry.max_concurrent_evaluations"},
		{`registry { max_concurrent_evaluations = 1.5 }`, "registry.max_concurrent_evaluations"},
		{`registry { max_concurrent_evaluations = "4" }`, "registry.max_concurrent_evaluations"},
		{`registry { max_concurrent_evaluations = 1e99 }`, "registry.max_concurrent_evaluations"},
		{`registry { max_registration_body_size = "0B" }`, "registry.max_registration_body_size"},
		{`registry { max_registration_body_size = "8796093022208MiB" }`, "registry.max_registration_body_size"},
		{`registry { max_registration_body_size = "synthetic-secret" }`, "registry.max_registration_body_size"},
		{`registry { max_registration_body_size = null }`, "registry.max_registration_body_size"},
		{`registry { registration_timeout = "0s" }`, "registry.registration_timeout"},
		{`registry { registration_timeout = "13.000000001s" }`, "at most 13s"},
		{`registry { registration_timeout = "15s" }`, "HTTP write timeout"},
		{`registry { registration_timeout = "30s" }`, "HTTP write timeout"},
		{`registry { registration_timeout = "synthetic-secret" }`, "registry.registration_timeout"},
		{`http { port = -1 }`, "http.port"},
		{`http { port = 65536 }`, "http.port"},
		{`http { port = 1e99 }`, "http.port"},
		{`http { port = 1.5 }`, "http.port"},
		{`http { port = "8080" }`, "http.port"},
		{`http { port = false }`, "http.port"},
		{`http { port = null }`, "http.port"},
		{`drain_timeout = "0s"`, "drain_timeout"},
		{`drain_timeout = "-1s"`, "drain_timeout"},
		{`drain_timeout = ""`, "drain_timeout"},
		{`drain_timeout = 30`, "drain_timeout must be a string"},
		{`drain_timeout = null`, "drain_timeout"},
		{`drain_timeout = "unlimited"`, "drain_timeout"},
		{`drain_timeout = "999999999999h"`, "drain_timeout"},
		{`drain_timeout = "synthetic-secret"`, "drain_timeout"},
		{`storage { backend = "synthetic-secret" }`, "storage.backend"},
		{`storage { backend = 0 }`, "storage.backend must be a string"},
		{`storage { path = "" }`, "storage.path"},
		{`storage { path = ":memory:" }`, "storage.path"},
		{`storage { path = "file:synthetic-secret?mode=memory" }`, "storage.path"},
		{`storage { path = false }`, "storage.path must be a string"},
		{`storage { path = 123 }`, "storage.path must be a string"},
		{`storage { path = null }`, "storage.path must be a string"},
		{`storage { path = synthetic-secret }`, "storage.path"},
		{`logging { level = "INFO+1" }`, "logging.level"},
		{`logging { format = "" }`, "logging.format"},
		{`logging { format = "synthetic-secret" }`, "logging.format"},
		{`logging { format = false }`, "logging.format must be a string"},
		{`logging { level = "synthetic-secret" }`, "logging.level"},
		{`logging { level = ["synthetic-secret"] }`, "logging.level must be a string"},
	} {
		t.Run(tt.input, func(t *testing.T) {
			t.Chdir(t.TempDir())
			if err := os.WriteFile(defaultPath, []byte(tt.input), 0600); err != nil {
				t.Fatal(err)
			}
			_, err := Load("")
			if err == nil || !strings.Contains(LogReason(err), tt.wantErr) || strings.Contains(err.Error(), "synthetic-secret") {
				t.Fatalf("want safe error containing %q, got %v", tt.wantErr, err)
			}
		})
	}
}

func TestNomadConnectionSettings(t *testing.T) {
	t.Run("explicit tokenless", func(t *testing.T) {
		t.Chdir(t.TempDir())
		input := `nomad {
  address = "https://nomad.example.test:4646/"
  ui_address = "https://nomad-ui.example.test:4646/ui"
  authentication = "none"
  cluster_epoch = "epoch-1"
}`
		if err := os.WriteFile(defaultPath, []byte(input), 0600); err != nil {
			t.Fatal(err)
		}
		got, err := Load("")
		if err != nil {
			t.Fatal(err)
		}
		want := Nomad{
			Region:         "global",
			Address:        "https://nomad.example.test:4646",
			UIAddress:      "https://nomad-ui.example.test:4646/ui",
			Authentication: AuthenticationNone,
			ClusterEpoch:   "epoch-1",
		}
		if got.Nomad != want || got.Nomad.Token() != "" {
			t.Fatalf("Nomad = %+v, want %+v", got.Nomad, want)
		}
	})

	t.Run("explicit token", func(t *testing.T) {
		t.Chdir(t.TempDir())
		if err := os.WriteFile("nomad.token", []byte("  synthetic-token\n"), 0600); err != nil {
			t.Fatal(err)
		}
		input := `nomad {
  address = "https://nomad.example.test:4646"
  authentication = "token"
  token_file = "nomad.token"
  cluster_epoch = "epoch-2"
}`
		if err := os.WriteFile(defaultPath, []byte(input), 0600); err != nil {
			t.Fatal(err)
		}
		got, err := Load("")
		if err != nil {
			t.Fatal(err)
		}
		want := Nomad{
			Region:         "global",
			Address:        "https://nomad.example.test:4646",
			Authentication: AuthenticationToken,
			TokenFile:      "nomad.token",
			ClusterEpoch:   "epoch-2",
			token:          "synthetic-token",
		}
		if got.Nomad != want || got.Nomad.Token() != "synthetic-token" {
			t.Fatalf("Nomad token settings = %+v, token = %q", got.Nomad, got.Nomad.Token())
		}
	})

	t.Run("ui address without address", func(t *testing.T) {
		t.Chdir(t.TempDir())
		input := `nomad { ui_address = "http://nomad-ui.example.test:4646/ui/" }`
		if err := os.WriteFile(defaultPath, []byte(input), 0600); err != nil {
			t.Fatal(err)
		}
		got, err := Load("")
		if err != nil {
			t.Fatal(err)
		}
		want := Nomad{Region: "global", UIAddress: "http://nomad-ui.example.test:4646/ui/"}
		if got.Nomad != want {
			t.Fatalf("Nomad = %+v, want %+v", got.Nomad, want)
		}
	})
}

func TestInvalidNomadConnectionSettings(t *testing.T) {
	block := func(lines ...string) string {
		return "nomad {\n" + strings.Join(lines, "\n") + "\n}"
	}
	for _, tt := range []struct {
		name    string
		input   string
		files   map[string]string
		wantErr string
	}{
		{name: "authentication without address", input: block(`authentication = "none"`), wantErr: "nomad.authentication requires nomad.address"},
		{name: "token file without address", input: block(`token_file = "missing-token-file"`), wantErr: "nomad.token_file requires nomad.address"},
		{name: "cluster epoch without address", input: block(`cluster_epoch = "epoch"`), wantErr: "nomad.cluster_epoch requires nomad.address"},
		{name: "missing authentication", input: block(`address = "http://nomad.example.test:4646"`, `cluster_epoch = "epoch"`), wantErr: "nomad.authentication is required"},
		{name: "invalid authentication", input: block(`address = "http://nomad.example.test:4646"`, `authentication = "synthetic-secret"`, `cluster_epoch = "epoch"`), wantErr: "nomad.authentication must be token or none"},
		{name: "authentication type", input: block(`address = "http://nomad.example.test:4646"`, `authentication = 1`, `cluster_epoch = "epoch"`), wantErr: "nomad.authentication must be a string"},
		{name: "missing cluster epoch", input: block(`address = "http://nomad.example.test:4646"`, `authentication = "none"`), wantErr: "nomad.cluster_epoch is required"},
		{name: "blank cluster epoch", input: block(`address = "http://nomad.example.test:4646"`, `authentication = "none"`, `cluster_epoch = " \t "`), wantErr: "nomad.cluster_epoch must be nonblank"},
		{name: "cluster epoch type", input: block(`address = "http://nomad.example.test:4646"`, `authentication = "none"`, `cluster_epoch = true`), wantErr: "nomad.cluster_epoch must be a string"},
		{name: "address scheme", input: block(`address = "ftp://nomad.example.test"`, `authentication = "none"`, `cluster_epoch = "epoch"`), wantErr: "nomad.address must be"},
		{name: "address relative", input: block(`address = "nomad.example.test:4646"`, `authentication = "none"`, `cluster_epoch = "epoch"`), wantErr: "nomad.address must be"},
		{name: "address path", input: block(`address = "https://nomad.example.test:4646/api"`, `authentication = "none"`, `cluster_epoch = "epoch"`), wantErr: "nomad.address must be"},
		{name: "address userinfo", input: block(`address = "https://user:pass@nomad.example.test"`, `authentication = "none"`, `cluster_epoch = "epoch"`), wantErr: "nomad.address must be"},
		{name: "address query", input: block(`address = "https://nomad.example.test?region=west"`, `authentication = "none"`, `cluster_epoch = "epoch"`), wantErr: "nomad.address must be"},
		{name: "address fragment", input: block(`address = "https://nomad.example.test#ui"`, `authentication = "none"`, `cluster_epoch = "epoch"`), wantErr: "nomad.address must be"},
		{name: "address whitespace", input: block(`address = "https://nomad.example.test "`, `authentication = "none"`, `cluster_epoch = "epoch"`), wantErr: "nomad.address must be"},
		{name: "address type", input: block(`address = 4646`, `authentication = "none"`, `cluster_epoch = "epoch"`), wantErr: "nomad.address must be a string"},
		{name: "ui address scheme", input: block(`ui_address = "ftp://nomad-ui.example.test"`), wantErr: "nomad.ui_address must be"},
		{name: "ui address relative", input: block(`ui_address = "/ui"`), wantErr: "nomad.ui_address must be"},
		{name: "ui address userinfo", input: block(`ui_address = "https://user@nomad-ui.example.test/ui"`), wantErr: "nomad.ui_address must be"},
		{name: "ui address query", input: block(`ui_address = "https://nomad-ui.example.test/ui?tab=jobs"`), wantErr: "nomad.ui_address must be"},
		{name: "ui address fragment", input: block(`ui_address = "https://nomad-ui.example.test/ui#jobs"`), wantErr: "nomad.ui_address must be"},
		{name: "ui address type", input: block(`ui_address = false`), wantErr: "nomad.ui_address must be a string"},
		{name: "token requires https", input: block(`address = "http://nomad.example.test:4646"`, `authentication = "token"`, `token_file = "nomad.token"`, `cluster_epoch = "epoch"`), files: map[string]string{"nomad.token": "synthetic-token"}, wantErr: "https"},
		{name: "token missing cluster epoch", input: block(`address = "https://nomad.example.test:4646"`, `authentication = "token"`, `token_file = "nomad.token"`), files: map[string]string{"nomad.token": "synthetic-token"}, wantErr: "nomad.cluster_epoch is required"},
		{name: "token blank cluster epoch", input: block(`address = "https://nomad.example.test:4646"`, `authentication = "token"`, `token_file = "nomad.token"`, `cluster_epoch = "  "`), files: map[string]string{"nomad.token": "synthetic-token"}, wantErr: "nomad.cluster_epoch must be nonblank"},
		{name: "token missing file attribute", input: block(`address = "https://nomad.example.test:4646"`, `authentication = "token"`, `cluster_epoch = "epoch"`), wantErr: "nomad.token_file is required"},
		{name: "token unreadable file", input: block(`address = "https://nomad.example.test:4646"`, `authentication = "token"`, `token_file = "missing-token-file"`, `cluster_epoch = "epoch"`), wantErr: "nomad.token_file must be a readable file"},
		{name: "token file type", input: block(`address = "https://nomad.example.test:4646"`, `authentication = "token"`, `token_file = 1`, `cluster_epoch = "epoch"`), wantErr: "nomad.token_file must be a string"},
		{name: "token empty file", input: block(`address = "https://nomad.example.test:4646"`, `authentication = "token"`, `token_file = "nomad.token"`, `cluster_epoch = "epoch"`), files: map[string]string{"nomad.token": " \n\t"}, wantErr: "nomad.token_file must be a readable file"},
		{name: "token multiple words", input: block(`address = "https://nomad.example.test:4646"`, `authentication = "token"`, `token_file = "nomad.token"`, `cluster_epoch = "epoch"`), files: map[string]string{"nomad.token": "synthetic-token another"}, wantErr: "nomad.token_file must be a readable file"},
		{name: "token too large", input: block(`address = "https://nomad.example.test:4646"`, `authentication = "token"`, `token_file = "nomad.token"`, `cluster_epoch = "epoch"`), files: map[string]string{"nomad.token": strings.Repeat("a", 4097)}, wantErr: "nomad.token_file must be a readable file"},
		{name: "tokenless forbids token file", input: block(`address = "http://nomad.example.test:4646"`, `authentication = "none"`, `token_file = "nomad.token"`, `cluster_epoch = "epoch"`), files: map[string]string{"nomad.token": "synthetic-token"}, wantErr: "nomad.token_file must not be set"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Chdir(t.TempDir())
			for name, content := range tt.files {
				if err := os.WriteFile(name, []byte(content), 0600); err != nil {
					t.Fatal(err)
				}
			}
			if err := os.WriteFile(defaultPath, []byte(tt.input), 0600); err != nil {
				t.Fatal(err)
			}
			got, err := Load("")
			if err == nil {
				t.Fatalf("Load() = %+v, want error", got)
			}
			reason := LogReason(err)
			if !strings.Contains(reason, tt.wantErr) || strings.Contains(reason, "synthetic-token") || strings.Contains(reason, "missing-token-file") {
				t.Fatalf("LogReason(%v) = %q, want safe message containing %q", err, reason, tt.wantErr)
			}
			if strings.Contains(err.Error(), "synthetic-token") || strings.Contains(err.Error(), "missing-token-file") {
				t.Fatalf("error exposed token material: %v", err)
			}
		})
	}
}
