package server

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/siri-sarvari/nomad-loom/internal/config"
	"github.com/siri-sarvari/nomad-loom/internal/nomad"
)

type staticNomadHealth struct {
	status nomad.Status
}

func (s staticNomadHealth) Snapshot(context.Context) nomad.Status { return s.status }
func (s staticNomadHealth) Region() string                        { return s.status.Region }
func (s staticNomadHealth) ClusterEpoch() string                  { return "test-epoch" }

type sequenceProber struct {
	mu     sync.Mutex
	result nomad.ProbeResult
	calls  int
}

func (p *sequenceProber) Probe(context.Context) nomad.ProbeResult {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.calls++
	return p.result
}

func (p *sequenceProber) Set(result nomad.ProbeResult) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.result = result
}

func (p *sequenceProber) Calls() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.calls
}

type statusClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *statusClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *statusClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func timestamp(value string) *string { return &value }

func readyAlways(context.Context) bool { return true }

func TestNomadStatusContract(t *testing.T) {
	states := []struct {
		name       string
		status     nomad.Status
		healthCode int
	}{
		{
			name: "disabled",
			status: nomad.Status{
				Configured: false, Region: "global", Status: nomad.StatusDisabled,
				Reachability: nomad.ReachabilityUnknown, Authentication: nomad.AuthenticationNotConfigured,
			},
			healthCode: 503,
		},
		{
			name: "online tokenless",
			status: nomad.Status{
				Configured: true, Region: "global", Status: nomad.StatusOnline,
				Reachability: nomad.ReachabilityReachable, ObservedAt: timestamp("2026-12-29T12:00:00Z"),
				Authentication: nomad.AuthenticationTokenless,
			},
			healthCode: 200,
		},
		{
			name: "online verified",
			status: nomad.Status{
				Configured: true, Region: "global", Status: nomad.StatusOnline,
				Reachability: nomad.ReachabilityReachable, ObservedAt: timestamp("2026-12-29T12:00:00Z"),
				Authentication: nomad.AuthenticationVerified,
			},
			healthCode: 200,
		},
		{
			name: "unavailable",
			status: nomad.Status{
				Configured: true, Region: "east", Status: nomad.StatusUnavailable,
				Reachability: nomad.ReachabilityUnreachable, ObservedAt: timestamp("2026-12-29T12:00:00Z"),
				Authentication: nomad.AuthenticationUnknown,
			},
			healthCode: 503,
		},
		{
			name: "authentication failed",
			status: nomad.Status{
				Configured: true, Region: "global", Status: nomad.StatusAuthenticationFailed,
				Reachability: nomad.ReachabilityReachable, ObservedAt: timestamp("2026-12-29T12:00:05Z"),
				Authentication: nomad.AuthenticationRejected, CredentialRejectedAt: timestamp("2026-12-29T12:00:00Z"),
			},
			healthCode: 503,
		},
	}
	for _, tt := range states {
		t.Run(tt.name, func(t *testing.T) {
			c := loadContract(t, routes(t.Context(), readyAlways, staticNomadHealth{tt.status}, &RegistrationHandler{}, nil))
			w := c.check(t, httptest.NewRequest("GET", "/v1/nomad/status", nil), true, 200)
			if w.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("Cache-Control = %q", w.Header().Get("Cache-Control"))
			}
			var got nomad.Status
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if !statusEqual(got, tt.status) {
				t.Fatalf("status = %+v, want %+v", got, tt.status)
			}

			req := httptest.NewRequest("GET", "/health/nomad", nil)
			health := httptest.NewRecorder()
			c.handler.ServeHTTP(health, req)
			if health.Code != tt.healthCode || health.Body.Len() != 0 {
				t.Fatalf("/health/nomad = %d %q, want %d and empty body", health.Code, health.Body.String(), tt.healthCode)
			}
		})
	}
}

func TestNomadStatusRejectsQueryParameters(t *testing.T) {
	c := loadContract(t, routes(t.Context(), readyAlways, staticNomadHealth{nomad.Status{
		Configured: false, Region: "global", Status: nomad.StatusDisabled,
		Reachability: nomad.ReachabilityUnknown, Authentication: nomad.AuthenticationNotConfigured,
	}}, &RegistrationHandler{}, nil))
	w := c.check(t, httptest.NewRequest("GET", "/v1/nomad/status?unexpected=1", nil), true, 400)
	if w.Body.String() != `{"code":"invalid_request","message":"Remove query parameters."}` {
		t.Fatalf("body = %q", w.Body.String())
	}
}

func TestNomadHealthIndependentOfLivenessAndReadiness(t *testing.T) {
	handler := routes(t.Context(), readyAlways, staticNomadHealth{nomad.Status{
		Configured: true, Region: "global", Status: nomad.StatusUnavailable,
		Reachability: nomad.ReachabilityUnreachable, Authentication: nomad.AuthenticationUnknown,
	}}, &RegistrationHandler{}, nil)
	client := http.Client{Timeout: time.Second}
	server := httptest.NewServer(handler)
	defer server.Close()
	for path, want := range map[string]int{"/health/live": 200, "/health/ready": 200, "/health/nomad": 503} {
		res, err := client.Get(server.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != want {
			t.Errorf("%s = %d, want %d", path, res.StatusCode, want)
		}
	}
}

func TestNomadHealthStateTransitions(t *testing.T) {
	clock := &statusClock{now: time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)}
	prober := &sequenceProber{}
	health := nomad.NewHealth(prober, nomad.HealthConfig{
		Enabled: true, Region: "west", Token: true, Now: clock.Now, RefreshAfter: 15 * time.Second,
	})
	c := loadContract(t, routes(t.Context(), readyAlways, health, &RegistrationHandler{}, nil))

	status := func(wantStatus, reachability, authentication string, observedAt string, rejectedAt *string) {
		t.Helper()
		w := c.check(t, httptest.NewRequest("GET", "/v1/nomad/status", nil), true, 200)
		var got nomad.Status
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		want := nomad.Status{
			Configured: true, Region: "west", Status: wantStatus,
			Reachability: reachability, ObservedAt: timestamp(observedAt),
			Authentication: authentication, CredentialRejectedAt: rejectedAt,
		}
		if !statusEqual(got, want) {
			t.Fatalf("status = %+v, want %+v", got, want)
		}
		checkHealth := httptest.NewRecorder()
		c.handler.ServeHTTP(checkHealth, httptest.NewRequest("GET", "/health/nomad", nil))
		wantCode := 503
		if wantStatus == nomad.StatusOnline {
			wantCode = 200
		}
		if checkHealth.Code != wantCode || checkHealth.Body.Len() != 0 {
			t.Fatalf("/health/nomad = %d %q, want %d and empty body", checkHealth.Code, checkHealth.Body.String(), wantCode)
		}
	}

	prober.Set(nomad.ProbeResult{Reachable: true, CredentialRejected: true})
	status(nomad.StatusAuthenticationFailed, nomad.ReachabilityReachable, nomad.AuthenticationRejected, "2026-12-29T12:00:00Z", timestamp("2026-12-29T12:00:00Z"))

	clock.Advance(15 * time.Second)
	prober.Set(nomad.ProbeResult{})
	status(nomad.StatusAuthenticationFailed, nomad.ReachabilityUnreachable, nomad.AuthenticationRejected, "2026-12-29T12:00:15Z", timestamp("2026-12-29T12:00:00Z"))

	clock.Advance(15 * time.Second)
	prober.Set(nomad.ProbeResult{Reachable: true})
	status(nomad.StatusAuthenticationFailed, nomad.ReachabilityReachable, nomad.AuthenticationRejected, "2026-12-29T12:00:30Z", timestamp("2026-12-29T12:00:00Z"))

	clock.Advance(15 * time.Second)
	prober.Set(nomad.ProbeResult{Reachable: true, CredentialAccepted: true})
	status(nomad.StatusOnline, nomad.ReachabilityReachable, nomad.AuthenticationVerified, "2026-12-29T12:00:45Z", nil)
}

func TestNomadStatusRestartWhileOfflineClearsRejection(t *testing.T) {
	clock := &statusClock{now: time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)}
	first := nomad.NewHealth(&sequenceProber{result: nomad.ProbeResult{Reachable: true, CredentialRejected: true}}, nomad.HealthConfig{
		Enabled: true, Region: "west", Token: true, Now: clock.Now,
	})
	if got := first.Snapshot(t.Context()); got.CredentialRejectedAt == nil || got.Status != nomad.StatusAuthenticationFailed {
		t.Fatalf("first status = %+v", got)
	}

	clock.Advance(15 * time.Second)
	restarted := nomad.NewHealth(&sequenceProber{}, nomad.HealthConfig{
		Enabled: true, Region: "west", Token: true, Now: clock.Now,
	})
	c := loadContract(t, routes(t.Context(), readyAlways, restarted, &RegistrationHandler{}, nil))
	w := c.check(t, httptest.NewRequest("GET", "/v1/nomad/status", nil), true, 200)
	var got nomad.Status
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	want := nomad.Status{
		Configured: true, Region: "west", Status: nomad.StatusUnavailable,
		Reachability: nomad.ReachabilityUnreachable, ObservedAt: timestamp("2026-12-29T12:00:15Z"),
		Authentication: nomad.AuthenticationUnknown,
	}
	if !statusEqual(got, want) {
		t.Fatalf("restarted status = %+v, want %+v", got, want)
	}
	health := httptest.NewRecorder()
	c.handler.ServeHTTP(health, httptest.NewRequest("GET", "/health/nomad", nil))
	if health.Code != 503 || health.Body.Len() != 0 {
		t.Fatalf("/health/nomad = %d %q", health.Code, health.Body.String())
	}
}

func TestNomadProbeIsIndependentOfRegistryReads(t *testing.T) {
	store, _ := registrationStore(t)
	clock := &statusClock{now: time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)}
	prober := &sequenceProber{result: nomad.ProbeResult{Reachable: true}}
	health := nomad.NewHealth(prober, nomad.HealthConfig{
		Enabled: true, Region: "global", Now: clock.Now, RefreshAfter: 15 * time.Second,
	})
	h := routes(t.Context(), store.Ready, health, &RegistrationHandler{}, store)

	for _, path := range []string{"/v1/namespaces", "/v1/jobs?namespace=default"} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		if rec.Code != 200 {
			t.Fatalf("%s = %d %q", path, rec.Code, rec.Body.String())
		}
	}
	if prober.Calls() != 0 {
		t.Fatalf("registry reads triggered %d Nomad probes", prober.Calls())
	}

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/health/nomad", nil))
	if rec.Code != 200 || rec.Body.Len() != 0 {
		t.Fatalf("/health/nomad = %d %q", rec.Code, rec.Body.String())
	}
	if prober.Calls() != 1 {
		t.Fatalf("health probe calls = %d, want 1", prober.Calls())
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/v1/nomad/status", nil))
	if rec.Code != 200 {
		t.Fatalf("/v1/nomad/status = %d %q", rec.Code, rec.Body.String())
	}
	if prober.Calls() != 1 {
		t.Fatalf("fresh status reused cache, calls = %d, want 1", prober.Calls())
	}

	clock.Advance(14 * time.Second)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/v1/nomad/status", nil))
	if prober.Calls() != 1 {
		t.Fatalf("cached status calls = %d, want 1", prober.Calls())
	}
	clock.Advance(time.Second)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/v1/nomad/status", nil))
	if prober.Calls() != 2 {
		t.Fatalf("expired status calls = %d, want 2", prober.Calls())
	}
}

func statusEqual(a, b nomad.Status) bool {
	if a.Configured != b.Configured || a.Region != b.Region || a.Status != b.Status ||
		a.Reachability != b.Reachability || a.Authentication != b.Authentication {
		return false
	}
	if (a.ObservedAt == nil) != (b.ObservedAt == nil) || (a.ObservedAt != nil && *a.ObservedAt != *b.ObservedAt) {
		return false
	}
	if (a.CredentialRejectedAt == nil) != (b.CredentialRejectedAt == nil) ||
		(a.CredentialRejectedAt != nil && *a.CredentialRejectedAt != *b.CredentialRejectedAt) {
		return false
	}
	return true
}

func TestHTTPServerCarriesNomadRuntimeScope(t *testing.T) {
	runtime := nomad.NewHealth(nil, nomad.HealthConfig{Region: "west", ClusterEpoch: "epoch-42"})
	h := NewHTTP(
		config.HTTP{Address: "127.0.0.1", WriteTimeout: time.Second},
		readyAlways, runtime, &RegistrationHandler{}, nil, func() {}, slog.New(slog.DiscardHandler),
	)
	if h.nomadRuntime.Region() != "west" || h.nomadRuntime.ClusterEpoch() != "epoch-42" {
		t.Fatalf("runtime scope = %q/%q", h.nomadRuntime.Region(), h.nomadRuntime.ClusterEpoch())
	}
}
