package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestHandlerResponses(t *testing.T) {
	for _, tc := range []struct {
		name, version, healthState string
		healthy                    bool
		healthStatus               int
		startupDelay               time.Duration
		elapsed                    time.Duration
	}{
		{name: "v1 healthy", version: "v1", healthy: true, healthState: "ok", healthStatus: http.StatusOK},
		{name: "v2 healthy", version: "v2", healthy: true, healthState: "ok", healthStatus: http.StatusOK},
		{name: "unhealthy", version: "v1", healthy: false, healthState: "unhealthy", healthStatus: http.StatusServiceUnavailable},
		{name: "starting", version: "v2", healthy: true, startupDelay: 5 * time.Second, elapsed: time.Second, healthState: "starting", healthStatus: http.StatusServiceUnavailable},
		{name: "started", version: "v2", healthy: true, startupDelay: 5 * time.Second, elapsed: 5 * time.Second, healthState: "ok", healthStatus: http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := config{service: "catalog-api", version: tc.version, port: 20000, healthy: tc.healthy, startupDelay: tc.startupDelay}
			started := time.Unix(1000, 0)
			now := func() time.Time { return started.Add(tc.elapsed) }
			handler := newHandler(cfg, now, started)

			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
			if rec.Code != http.StatusOK {
				t.Fatalf("root status = %d", rec.Code)
			}
			var root map[string]any
			if err := json.Unmarshal(rec.Body.Bytes(), &root); err != nil {
				t.Fatal(err)
			}
			if root["service"] != "catalog-api" || root["version"] != tc.version || root["port"] != float64(20000) {
				t.Fatalf("root response = %v", root)
			}

			rec = httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
			if rec.Code != tc.healthStatus {
				t.Fatalf("health status = %d, want %d", rec.Code, tc.healthStatus)
			}
			var health map[string]any
			if err := json.Unmarshal(rec.Body.Bytes(), &health); err != nil {
				t.Fatal(err)
			}
			if health["status"] != tc.healthState || health["version"] != tc.version {
				t.Fatalf("health response = %v", health)
			}

			rec = httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/missing", nil))
			if rec.Code != http.StatusNotFound {
				t.Fatalf("missing status = %d", rec.Code)
			}
		})
	}
}

func TestParseConfig(t *testing.T) {
	env := func(values map[string]string) func(string) (string, bool) {
		return func(key string) (string, bool) {
			value, ok := values[key]
			return value, ok
		}
	}
	cfg, err := parseConfig(nil, env(map[string]string{
		"SERVICE":         "demo",
		"VERSION":         "v2",
		"NOMAD_PORT_http": "20001",
		"HEALTHY":         "false",
		"STARTUP_DELAY":   "2s",
	}))
	if err != nil {
		t.Fatal(err)
	}
	want := config{service: "demo", version: "v2", port: 20001, healthy: false, startupDelay: 2 * time.Second}
	if cfg != want {
		t.Fatalf("config = %+v, want %+v", cfg, want)
	}
	cfg, err = parseConfig([]string{"-port=20002", "-version=v3", "-healthy=true", "-service=override", "-startup-delay=0s"}, env(map[string]string{"PORT": "20001"}))
	if err != nil {
		t.Fatal(err)
	}
	want = config{service: "override", version: "v3", port: 20002, healthy: true}
	if cfg != want {
		t.Fatalf("flag config = %+v, want %+v", cfg, want)
	}
	for _, tc := range []struct {
		name string
		args []string
		env  map[string]string
	}{
		{"bad port env", nil, map[string]string{"PORT": "nope"}},
		{"bad healthy env", nil, map[string]string{"HEALTHY": "nope"}},
		{"bad delay env", nil, map[string]string{"STARTUP_DELAY": "nope"}},
		{"port too low", []string{"-port=0"}, nil},
		{"port too high", []string{"-port=65536"}, nil},
		{"empty service", []string{"-service= "}, nil},
		{"empty version", []string{"-version= "}, nil},
		{"negative delay", []string{"-startup-delay=-1s"}, nil},
		{"extra arg", []string{"extra"}, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := parseConfig(tc.args, env(tc.env)); err == nil {
				t.Fatal("expected error")
			}
		})
	}
}
