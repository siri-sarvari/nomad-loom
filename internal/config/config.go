// Package config loads the server's HCL configuration.
package config

import (
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"math/big"
	"net/netip"
	"os"
	"strings"
	"time"
	"unicode"

	"github.com/hashicorp/hcl/v2"
	"github.com/hashicorp/hcl/v2/gohcl"
	"github.com/hashicorp/hcl/v2/hclsyntax"
	"github.com/zclconf/go-cty/cty"
)

const defaultPath = "nomad-loom.hcl"

// Config holds validated server settings.
type Config struct {
	HTTP         HTTP
	Logging      Logging
	Nomad        Nomad
	Storage      Storage
	DrainTimeout time.Duration
}

// HTTP configures the listener.
type HTTP struct {
	Address string
	Port    int
}

// Logging configures server diagnostics.
type Logging struct {
	Format string
	Level  slog.Level
}

// Nomad identifies the target for registered jobs.
type Nomad struct {
	Region string
}

// Storage selects the database.
type Storage struct {
	Backend string
	Path    string
}

// Capture attributes before gohcl can coerce their values. Only omitted
// attributes are nil, so an explicit null cannot select a default.
type rawConfig struct {
	HTTP *struct {
		Address *hcl.Attribute `hcl:"address,optional"`
		Port    *hcl.Attribute `hcl:"port,optional"`
	} `hcl:"http,block"`
	Logging *struct {
		Format *hcl.Attribute `hcl:"format,optional"`
		Level  *hcl.Attribute `hcl:"level,optional"`
	} `hcl:"logging,block"`
	Nomad *struct {
		Region *hcl.Attribute `hcl:"region,optional"`
	} `hcl:"nomad,block"`
	Storage *struct {
		Backend *hcl.Attribute `hcl:"backend,optional"`
		Path    *hcl.Attribute `hcl:"path,optional"`
	} `hcl:"storage,block"`
	DrainTimeout *hcl.Attribute `hcl:"drain_timeout,optional"`
}

// Load reads one file. An empty path selects the optional working-directory file.
func Load(path string) (Config, error) {
	cfg := Config{
		HTTP:         HTTP{Address: "127.0.0.1", Port: 8080},
		Logging:      Logging{Format: "json", Level: slog.LevelInfo},
		Nomad:        Nomad{Region: "global"},
		Storage:      Storage{Backend: "sqlite", Path: "nomad-loom.db"},
		DrainTimeout: 30 * time.Second,
	}
	if path == "" {
		path = defaultPath
		// A dangling symlink is a broken configuration, not an absent file.
		if _, err := os.Lstat(path); errors.Is(err, fs.ErrNotExist) {
			return cfg, nil
		} else if err != nil {
			return Config{}, err
		}
	}

	src, err := os.ReadFile(path)
	if err != nil {
		return Config{}, err
	}

	file, diags := hclsyntax.ParseConfig(src, path, hcl.InitialPos)
	if diags.HasErrors() {
		return Config{}, diagnosticError(diags)
	}

	var raw rawConfig
	if diags := gohcl.DecodeBody(file.Body, nil, &raw); diags.HasErrors() {
		return Config{}, diagnosticError(diags)
	}

	if raw.HTTP != nil {
		if attr := raw.HTTP.Address; attr != nil {
			address, err := stringValue(attr, "http.address")
			if err != nil {
				return Config{}, err
			}
			if ip, err := netip.ParseAddr(address); err != nil || ip.Zone() != "" {
				return Config{}, at(attr.Range, "http.address must be an IPv4 or IPv6 address without a zone")
			}
			cfg.HTTP.Address = address
		}
		if attr := raw.HTTP.Port; attr != nil {
			const reason = "http.port must be a whole number between 0 and 65535"
			value, diags := attr.Expr.Value(nil)
			if diags.HasErrors() || value.IsNull() || !value.IsKnown() || value.Type() != cty.Number {
				return Config{}, at(attr.Range, reason)
			}
			port, accuracy := value.AsBigFloat().Int64()
			if accuracy != big.Exact || port < 0 || port > 65535 {
				return Config{}, at(attr.Range, reason)
			}
			cfg.HTTP.Port = int(port)
		}
	}

	if raw.Logging != nil {
		if attr := raw.Logging.Format; attr != nil {
			format, err := stringValue(attr, "logging.format")
			if err != nil {
				return Config{}, err
			}
			if format != "json" && format != "text" {
				return Config{}, at(attr.Range, "logging.format must be json or text")
			}
			cfg.Logging.Format = format
		}
		if attr := raw.Logging.Level; attr != nil {
			level, err := stringValue(attr, "logging.level")
			if err != nil {
				return Config{}, err
			}
			switch strings.ToUpper(level) {
			case "DEBUG":
				cfg.Logging.Level = slog.LevelDebug
			case "INFO":
				cfg.Logging.Level = slog.LevelInfo
			case "WARN":
				cfg.Logging.Level = slog.LevelWarn
			case "ERROR":
				cfg.Logging.Level = slog.LevelError
			default:
				return Config{}, at(attr.Range, "logging.level must be DEBUG, INFO, WARN or ERROR")
			}
		}
	}

	if raw.Nomad != nil && raw.Nomad.Region != nil {
		attr := raw.Nomad.Region
		region, err := stringValue(attr, "nomad.region")
		if err != nil {
			return Config{}, err
		}
		if region == "" || strings.ContainsFunc(region, unicode.IsSpace) || strings.ContainsFunc(region, unicode.IsControl) {
			return Config{}, at(attr.Range, "nomad.region must be nonempty and contain no whitespace or control characters")
		}
		cfg.Nomad.Region = region
	}

	if raw.Storage != nil {
		if attr := raw.Storage.Backend; attr != nil {
			backend, err := stringValue(attr, "storage.backend")
			if err != nil {
				return Config{}, err
			}
			if backend != "sqlite" {
				return Config{}, at(attr.Range, "storage.backend must be sqlite")
			}
			cfg.Storage.Backend = backend
		}
		if attr := raw.Storage.Path; attr != nil {
			path, err := stringValue(attr, "storage.path")
			if err != nil {
				return Config{}, err
			}
			if strings.TrimSpace(path) == "" || strings.ContainsRune(path, 0) || path == ":memory:" || strings.HasPrefix(path, "file:") {
				return Config{}, at(attr.Range, "storage.path must be a local database file path")
			}
			cfg.Storage.Path = path
		}
	}
	if attr := raw.DrainTimeout; attr != nil {
		timeout, err := stringValue(attr, "drain_timeout")
		if err != nil {
			return Config{}, err
		}
		cfg.DrainTimeout, err = time.ParseDuration(timeout)
		if err != nil || cfg.DrainTimeout <= 0 {
			return Config{}, at(attr.Range, "drain_timeout must be a positive duration such as 30s")
		}
	}
	return cfg, nil
}

func stringValue(attr *hcl.Attribute, name string) (string, error) {
	value, diags := attr.Expr.Value(nil)
	if diags.HasErrors() || value.IsNull() || !value.IsKnown() || value.Type() != cty.String {
		return "", at(attr.Range, name+" must be a string")
	}
	return value.AsString(), nil
}

type diagnostic struct {
	path, reason string
}

func (d diagnostic) Error() string {
	return d.path + ": " + d.reason
}

// LogReason describes a load failure without copying the supplied path into logs.
func LogReason(err error) string {
	switch e := err.(type) {
	case diagnostic:
		return e.reason
	case *fs.PathError:
		switch {
		case errors.Is(e, fs.ErrNotExist):
			return "cannot read configuration file: file not found"
		case errors.Is(e, fs.ErrPermission):
			return "cannot read configuration file: permission denied"
		default:
			return "cannot read configuration file"
		}
	default:
		return "cannot load configuration"
	}
}

func at(r hcl.Range, reason string) error {
	return diagnostic{r.Filename, fmt.Sprintf("line %d, column %d: %s", r.Start.Line, r.Start.Column, reason)}
}

// Only forward known static messages. HCL diagnostics can quote input.
func diagnosticError(diags hcl.Diagnostics) error {
	for _, diag := range diags {
		if diag.Severity != hcl.DiagError {
			continue
		}
		reason := "Invalid HCL syntax"
		switch diag.Summary {
		case "Unsupported argument", "Unsupported block type", "Attribute redefined", "Unterminated template string",
			"Duplicate http block", "Duplicate logging block", "Duplicate nomad block", "Duplicate storage block",
			"Extraneous label for http", "Extraneous label for logging", "Extraneous label for nomad", "Extraneous label for storage":
			reason = diag.Summary
		}
		if diag.Subject == nil {
			return diagnostic{"configuration", reason}
		}
		return at(*diag.Subject, reason)
	}
	return nil
}
