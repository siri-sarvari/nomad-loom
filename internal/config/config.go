// Package config loads the server's HCL configuration.
package config

import (
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"strings"

	"github.com/hashicorp/hcl/v2"
	"github.com/hashicorp/hcl/v2/gohcl"
	"github.com/hashicorp/hcl/v2/hclsyntax"
)

const defaultPath = "nomad-loom.hcl"

// Config holds validated server settings.
type Config struct {
	LogFormat string
	LogLevel  slog.Level
}

// Load reads one file. An empty path selects the optional working-directory file.
func Load(path string) (Config, error) {
	cfg := Config{LogFormat: "json", LogLevel: slog.LevelInfo}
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

	raw := struct {
		Format string `hcl:"log_format,optional"`
		Level  string `hcl:"log_level,optional"`
	}{cfg.LogFormat, cfg.LogLevel.String()}
	if diags := gohcl.DecodeBody(file.Body, nil, &raw); diags.HasErrors() {
		return Config{}, diagnosticError(diags)
	}

	switch raw.Format {
	case "json", "text":
		cfg.LogFormat = raw.Format
	default:
		return Config{}, fmt.Errorf("%s: log_format must be json or text", path)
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
		return Config{}, fmt.Errorf("%s: log_level must be DEBUG, INFO, WARN or ERROR", path)
	}
	return cfg, nil
}

// HCL diagnostic details can quote values from the input.
func diagnosticError(diags hcl.Diagnostics) error {
	for _, diag := range diags {
		if diag.Severity == hcl.DiagError {
			return fmt.Errorf("%s: %s", diag.Subject, diag.Summary)
		}
	}
	return nil
}
