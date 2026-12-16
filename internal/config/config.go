// Package config loads the server's HCL configuration.
package config

import (
	"errors"
	"fmt"
	"io/fs"
	"os"

	"github.com/hashicorp/hcl/v2"
	"github.com/hashicorp/hcl/v2/gohcl"
	"github.com/hashicorp/hcl/v2/hclsyntax"
)

const defaultPath = "nomad-loom.hcl"

// Config gains settings as the corresponding server features are added.
type Config struct{}

// Load reads one file. An empty path selects the optional working-directory file.
func Load(path string) (Config, error) {
	if path == "" {
		path = defaultPath
		// A dangling symlink is a broken configuration, not an absent file.
		if _, err := os.Lstat(path); errors.Is(err, fs.ErrNotExist) {
			return Config{}, nil
		} else if err != nil {
			return Config{}, err
		}
	}

	src, err := os.ReadFile(path)
	if err != nil {
		return Config{}, err
	}

	file, diags := hclsyntax.ParseConfig(src, path, hcl.InitialPos)
	for _, diag := range diags {
		if diag.Severity == hcl.DiagError {
			// Parser details can quote input. Only show the location and summary.
			return Config{}, fmt.Errorf("%s: %s", diag.Subject, diag.Summary)
		}
	}

	var cfg Config
	if diags := gohcl.DecodeBody(file.Body, nil, &cfg); diags.HasErrors() {
		return Config{}, diags
	}
	return cfg, nil
}
