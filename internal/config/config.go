// Package config loads the server's HCL configuration.
package config

import (
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/netip"
	"os"
	"strings"
	"time"

	"github.com/hashicorp/hcl/v2"
	"github.com/hashicorp/hcl/v2/gohcl"
	"github.com/hashicorp/hcl/v2/hclsyntax"
)

const defaultPath = "nomad-loom.hcl"

// Config holds validated server settings.
type Config struct {
	LogFormat      string
	LogLevel       slog.Level
	StorageBackend string
	StoragePath    string
	DrainTimeout   time.Duration
	HTTPAddress    string
	HTTPPort       int
}

type rawConfig struct {
	Format       string `hcl:"log_format,optional"`
	Level        string `hcl:"log_level,optional"`
	Backend      string `hcl:"storage_backend,optional"`
	Path         string `hcl:"storage_path,optional"`
	DrainTimeout string `hcl:"drain_timeout,optional"`
	HTTPAddress  string `hcl:"http_address,optional"`
	HTTPPort     int    `hcl:"http_port,optional"`
}

// Load reads one file. An empty path selects the optional working-directory file.
func Load(path string) (Config, error) {
	cfg := Config{
		LogFormat:      "json",
		LogLevel:       slog.LevelInfo,
		StorageBackend: "sqlite",
		StoragePath:    "nomad-loom.db",
		DrainTimeout:   30 * time.Second,
		HTTPAddress:    "127.0.0.1",
		HTTPPort:       8080,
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

	raw := rawConfig{
		Format:       cfg.LogFormat,
		Level:        cfg.LogLevel.String(),
		Backend:      cfg.StorageBackend,
		Path:         cfg.StoragePath,
		DrainTimeout: cfg.DrainTimeout.String(),
		HTTPAddress:  cfg.HTTPAddress,
		HTTPPort:     cfg.HTTPPort,
	}
	if diags := gohcl.DecodeBody(file.Body, nil, &raw); diags.HasErrors() {
		return Config{}, diagnosticError(diags)
	}

	if raw.Backend != "sqlite" {
		return Config{}, diagnostic{path, "storage_backend must be sqlite"}
	}
	if strings.TrimSpace(raw.Path) == "" || strings.ContainsRune(raw.Path, 0) || raw.Path == ":memory:" || strings.HasPrefix(raw.Path, "file:") {
		return Config{}, diagnostic{path, "storage_path must be a local database file path"}
	}
	cfg.StorageBackend, cfg.StoragePath = raw.Backend, raw.Path

	cfg.DrainTimeout, err = time.ParseDuration(raw.DrainTimeout)
	if err != nil || cfg.DrainTimeout <= 0 {
		return Config{}, diagnostic{path, "drain_timeout must be a positive duration such as 30s"}
	}

	if ip, err := netip.ParseAddr(raw.HTTPAddress); err != nil || ip.Zone() != "" {
		return Config{}, diagnostic{path, "http_address must be an IPv4 or IPv6 address without a zone"}
	}
	if raw.HTTPPort < 0 || raw.HTTPPort > 65535 {
		return Config{}, diagnostic{path, "http_port must be between 0 and 65535"}
	}
	cfg.HTTPAddress, cfg.HTTPPort = raw.HTTPAddress, raw.HTTPPort

	switch raw.Format {
	case "json", "text":
		cfg.LogFormat = raw.Format
	default:
		return Config{}, diagnostic{path, "log_format must be json or text"}
	}
	switch strings.ToUpper(raw.Level) {
	case "DEBUG":
		cfg.LogLevel = slog.LevelDebug
	case "INFO":
		cfg.LogLevel = slog.LevelInfo
	case "WARN":
		cfg.LogLevel = slog.LevelWarn
	case "ERROR":
		cfg.LogLevel = slog.LevelError
	default:
		return Config{}, diagnostic{path, "log_level must be DEBUG, INFO, WARN or ERROR"}
	}
	return cfg, nil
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

// HCL diagnostic details can quote values from the input.
func diagnosticError(diags hcl.Diagnostics) error {
	for _, diag := range diags {
		if diag.Severity == hcl.DiagError {
			if diag.Subject == nil {
				return diagnostic{"configuration", diag.Summary}
			}
			pos := diag.Subject.Start
			return diagnostic{diag.Subject.Filename, fmt.Sprintf("line %d, column %d: %s", pos.Line, pos.Column, diag.Summary)}
		}
	}
	return nil
}
