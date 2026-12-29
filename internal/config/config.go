// Package config loads the server's HCL configuration.
package config

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"math"
	"math/big"
	"net/netip"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/hashicorp/hcl/v2"
	"github.com/hashicorp/hcl/v2/gohcl"
	"github.com/hashicorp/hcl/v2/hclsyntax"
	"github.com/zclconf/go-cty/cty"
)

const defaultPath = "nomad-loom.hcl"

// Config holds validated server settings.
type Config struct {
	HTTP         HTTP
	Registry     Registry
	Logging      Logging
	Nomad        Nomad
	Storage      Storage
	DrainTimeout time.Duration
}

// HTTP configures the listener.
type HTTP struct {
	Address      string
	Port         int
	WriteTimeout time.Duration
}

// Registry bounds evaluation and registration work per server.
type Registry struct {
	MaxConcurrentEvaluations int
	MaxRegistrationBodySize  int64
	RegistrationTimeout      time.Duration
}

// Logging configures server diagnostics.
type Logging struct {
	Format string
	Level  slog.Level
}

const (
	AuthenticationToken = "token"
	AuthenticationNone  = "none"
)

// Nomad configures the target cluster and optional server-side client.
type Nomad struct {
	Region         string
	Address        string
	UIAddress      string
	Authentication string
	TokenFile      string
	ClusterEpoch   string
	token          string
}

// Token returns the credential read at startup. Never log or return it.
func (n Nomad) Token() string { return n.token }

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
	Registry *struct {
		MaxConcurrentEvaluations *hcl.Attribute `hcl:"max_concurrent_evaluations,optional"`
		MaxRegistrationBodySize  *hcl.Attribute `hcl:"max_registration_body_size,optional"`
		RegistrationTimeout      *hcl.Attribute `hcl:"registration_timeout,optional"`
	} `hcl:"registry,block"`
	Logging *struct {
		Format *hcl.Attribute `hcl:"format,optional"`
		Level  *hcl.Attribute `hcl:"level,optional"`
	} `hcl:"logging,block"`
	Nomad *struct {
		Region         *hcl.Attribute `hcl:"region,optional"`
		Address        *hcl.Attribute `hcl:"address,optional"`
		UIAddress      *hcl.Attribute `hcl:"ui_address,optional"`
		Authentication *hcl.Attribute `hcl:"authentication,optional"`
		TokenFile      *hcl.Attribute `hcl:"token_file,optional"`
		ClusterEpoch   *hcl.Attribute `hcl:"cluster_epoch,optional"`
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
		HTTP:         HTTP{Address: "127.0.0.1", Port: 8080, WriteTimeout: 15 * time.Second},
		Registry:     Registry{MaxConcurrentEvaluations: 4, MaxRegistrationBodySize: 1 << 20, RegistrationTimeout: 10 * time.Second},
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

	if block := raw.Registry; block != nil {
		if attr := block.MaxConcurrentEvaluations; attr != nil {
			const reason = "registry.max_concurrent_evaluations must be a positive whole number"
			value, diags := attr.Expr.Value(nil)
			if diags.HasErrors() || value.IsNull() || !value.IsKnown() || value.Type() != cty.Number {
				return Config{}, at(attr.Range, reason)
			}
			n, accuracy := value.AsBigFloat().Int64()
			if accuracy != big.Exact || n < 1 || n > math.MaxInt {
				return Config{}, at(attr.Range, reason)
			}
			cfg.Registry.MaxConcurrentEvaluations = int(n)
		}
		if attr := block.MaxRegistrationBodySize; attr != nil {
			size, err := stringValue(attr, "registry.max_registration_body_size")
			if err != nil {
				return Config{}, err
			}
			bytes, ok := bodySize(size)
			if !ok {
				return Config{}, at(attr.Range, "registry.max_registration_body_size must be a positive whole number followed by B, KiB or MiB")
			}
			cfg.Registry.MaxRegistrationBodySize = bytes
		}
		if attr := block.RegistrationTimeout; attr != nil {
			value, err := stringValue(attr, "registry.registration_timeout")
			if err != nil {
				return Config{}, err
			}
			timeout, err := time.ParseDuration(value)
			const responseMargin = 2 * time.Second
			maximum := cfg.HTTP.WriteTimeout - responseMargin
			if err != nil || timeout <= 0 || timeout > maximum {
				return Config{}, at(attr.Range, fmt.Sprintf("registry.registration_timeout must be positive and at most %s to leave %s before the HTTP write timeout", maximum, responseMargin))
			}
			cfg.Registry.RegistrationTimeout = timeout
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

	if block := raw.Nomad; block != nil {
		if block.Region != nil {
			attr := block.Region
			region, err := stringValue(attr, "nomad.region")
			if err != nil {
				return Config{}, err
			}
			if region == "" || strings.ContainsFunc(region, unicode.IsSpace) || strings.ContainsFunc(region, unicode.IsControl) {
				return Config{}, at(attr.Range, "nomad.region must be nonempty and contain no whitespace or control characters")
			}
			cfg.Nomad.Region = region
		}
		if block.Address != nil {
			address, err := stringValue(block.Address, "nomad.address")
			if err != nil {
				return Config{}, err
			}
			u, ok := parseHTTPURL(address, false)
			if !ok {
				return Config{}, at(block.Address.Range, "nomad.address must be an absolute http or https origin without a path, credentials, query or fragment")
			}
			cfg.Nomad.Address = u.Scheme + "://" + u.Host
		}
		if block.UIAddress != nil {
			uiAddress, err := stringValue(block.UIAddress, "nomad.ui_address")
			if err != nil {
				return Config{}, err
			}
			u, ok := parseHTTPURL(uiAddress, true)
			if !ok {
				return Config{}, at(block.UIAddress.Range, "nomad.ui_address must be an absolute http or https base URL without credentials, query or fragment")
			}
			cfg.Nomad.UIAddress = u.String()
		}

		if block.Address == nil {
			if block.Authentication != nil {
				return Config{}, at(block.Authentication.Range, "nomad.authentication requires nomad.address")
			}
			if block.TokenFile != nil {
				return Config{}, at(block.TokenFile.Range, "nomad.token_file requires nomad.address")
			}
			if block.ClusterEpoch != nil {
				return Config{}, at(block.ClusterEpoch.Range, "nomad.cluster_epoch requires nomad.address")
			}
		} else {
			if block.Authentication == nil {
				return Config{}, at(block.Address.Range, "nomad.authentication is required when nomad.address is set")
			}
			authentication, err := stringValue(block.Authentication, "nomad.authentication")
			if err != nil {
				return Config{}, err
			}
			if authentication != AuthenticationToken && authentication != AuthenticationNone {
				return Config{}, at(block.Authentication.Range, "nomad.authentication must be token or none")
			}
			cfg.Nomad.Authentication = authentication

			if block.ClusterEpoch == nil {
				return Config{}, at(block.Address.Range, "nomad.cluster_epoch is required when nomad.address is set")
			}
			epoch, err := stringValue(block.ClusterEpoch, "nomad.cluster_epoch")
			if err != nil {
				return Config{}, err
			}
			if strings.TrimSpace(epoch) == "" {
				return Config{}, at(block.ClusterEpoch.Range, "nomad.cluster_epoch must be nonblank")
			}
			cfg.Nomad.ClusterEpoch = epoch

			switch authentication {
			case AuthenticationToken:
				if !strings.HasPrefix(cfg.Nomad.Address, "https://") {
					return Config{}, at(block.Address.Range, "nomad.address must use https when nomad.authentication is token")
				}
				if block.TokenFile == nil {
					return Config{}, at(block.Address.Range, "nomad.token_file is required when nomad.authentication is token")
				}
				tokenPath, err := stringValue(block.TokenFile, "nomad.token_file")
				if err != nil {
					return Config{}, err
				}
				token, ok := readTokenFile(tokenPath)
				if !ok {
					return Config{}, at(block.TokenFile.Range, "nomad.token_file must be a readable file containing one nonblank token")
				}
				cfg.Nomad.TokenFile = tokenPath
				cfg.Nomad.token = token
			case AuthenticationNone:
				if block.TokenFile != nil {
					return Config{}, at(block.TokenFile.Range, "nomad.token_file must not be set when nomad.authentication is none")
				}
			}
		}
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

func parseHTTPURL(raw string, allowPath bool) (*url.URL, bool) {
	if raw == "" || strings.ContainsAny(raw, "?#") ||
		strings.ContainsFunc(raw, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) {
		return nil, false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Opaque != "" || u.User != nil || u.Host == "" || u.Hostname() == "" ||
		u.RawQuery != "" || u.ForceQuery || u.Fragment != "" {
		return nil, false
	}
	u.Scheme = strings.ToLower(u.Scheme)
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil, false
	}
	path := u.EscapedPath()
	if path == "/" {
		path = ""
	}
	if !allowPath && path != "" {
		return nil, false
	}
	return u, true
}

func readTokenFile(path string) (string, bool) {
	if strings.TrimSpace(path) == "" {
		return "", false
	}
	// Reject obvious non-regular paths before opening so a FIFO cannot block.
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		return "", false
	}
	f, err := openTokenFile(path)
	if err != nil {
		return "", false
	}
	defer f.Close()
	// Recheck after opening in case the path was replaced during the race.
	info, err = f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return "", false
	}
	data, err := io.ReadAll(io.LimitReader(f, 4097))
	if err != nil || len(data) == 0 || len(data) > 4096 {
		return "", false
	}
	token := strings.TrimSpace(string(data))
	if token == "" || !utf8.ValidString(token) ||
		strings.ContainsFunc(token, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) {
		return "", false
	}
	return token, true
}

func bodySize(value string) (int64, bool) {
	suffix := strings.TrimLeft(value, "0123456789")
	unit := map[string]int64{"B": 1, "KiB": 1 << 10, "MiB": 1 << 20}[suffix]
	if unit == 0 {
		return 0, false
	}
	n, err := strconv.ParseUint(strings.TrimSuffix(value, suffix), 10, 63)
	if err != nil || n == 0 || n > uint64(math.MaxInt64/unit) {
		return 0, false
	}
	return int64(n) * unit, true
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
			"Duplicate registry block", "Extraneous label for registry",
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
