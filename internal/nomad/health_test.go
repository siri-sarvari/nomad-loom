package nomad

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type testClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *testClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

type scriptedProber struct {
	mu      sync.Mutex
	calls   int
	results []ProbeResult
}

func (p *scriptedProber) Probe(context.Context) ProbeResult {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.calls++
	index := p.calls - 1
	if index >= len(p.results) {
		index = len(p.results) - 1
	}
	if index < 0 {
		return ProbeResult{}
	}
	return p.results[index]
}

func (p *scriptedProber) Calls() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.calls
}

func TestHealthDisabled(t *testing.T) {
	h := NewHealth(nil, HealthConfig{Region: "west", ClusterEpoch: "epoch-1"})
	if h.Region() != "west" || h.ClusterEpoch() != "epoch-1" {
		t.Fatalf("runtime scope = %q/%q", h.Region(), h.ClusterEpoch())
	}
	got := h.Snapshot(t.Context())
	want := Status{
		Configured:     false,
		Region:         "west",
		Status:         StatusDisabled,
		Reachability:   ReachabilityUnknown,
		Authentication: AuthenticationNotConfigured,
	}
	if !equalStatus(got, want) {
		t.Fatalf("Snapshot() = %+v, want %+v", got, want)
	}
	body, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	if string(body) != `{"configured":false,"region":"west","status":"disabled","reachability":"unknown","observed_at":null,"authentication":"not_configured","credential_rejected_at":null}` {
		t.Fatalf("JSON = %s", body)
	}
}

func TestHealthTokenlessTTL(t *testing.T) {
	clock := &testClock{now: time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)}
	prober := &scriptedProber{results: []ProbeResult{{Reachable: true}}}
	h := NewHealth(prober, HealthConfig{
		Enabled:      true,
		Region:       "west",
		Now:          clock.Now,
		RefreshAfter: 15 * time.Second,
	})
	got := h.Snapshot(t.Context())
	if got.Status != StatusOnline || got.Reachability != ReachabilityReachable || got.Authentication != AuthenticationTokenless ||
		got.ObservedAt == nil || *got.ObservedAt != "2026-12-29T12:00:00Z" || got.CredentialRejectedAt != nil {
		t.Fatalf("first Snapshot() = %+v", got)
	}
	if prober.Calls() != 1 {
		t.Fatalf("calls = %d, want 1", prober.Calls())
	}
	clock.Advance(14 * time.Second)
	_ = h.Snapshot(t.Context())
	if prober.Calls() != 1 {
		t.Fatalf("cached calls = %d, want 1", prober.Calls())
	}
	clock.Advance(time.Second)
	prober.results = append(prober.results, ProbeResult{})
	got = h.Snapshot(t.Context())
	if got.Status != StatusUnavailable || got.Reachability != ReachabilityUnreachable || got.Authentication != AuthenticationTokenless ||
		got.ObservedAt == nil || *got.ObservedAt != "2026-12-29T12:00:15Z" {
		t.Fatalf("refreshed Snapshot() = %+v", got)
	}
	if prober.Calls() != 2 {
		t.Fatalf("refresh calls = %d, want 2", prober.Calls())
	}
}

func TestHealthRetainsCredentialFailureThroughOutageAndLeaderSuccess(t *testing.T) {
	clock := &testClock{now: time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)}
	prober := &scriptedProber{}
	h := NewHealth(prober, HealthConfig{
		Enabled:      true,
		Region:       "west",
		Token:        true,
		Now:          clock.Now,
		RefreshAfter: 15 * time.Second,
	})
	refresh := func(result ProbeResult) Status {
		t.Helper()
		prober.mu.Lock()
		prober.results = append(prober.results, result)
		prober.mu.Unlock()
		clock.Advance(15 * time.Second)
		return h.Snapshot(t.Context())
	}

	rejected := refresh(ProbeResult{Reachable: true, CredentialRejected: true})
	if rejected.Status != StatusAuthenticationFailed || rejected.Reachability != ReachabilityReachable ||
		rejected.Authentication != AuthenticationRejected || rejected.ObservedAt == nil ||
		*rejected.ObservedAt != "2026-12-29T12:00:15Z" || rejected.CredentialRejectedAt == nil ||
		*rejected.CredentialRejectedAt != "2026-12-29T12:00:15Z" {
		t.Fatalf("rejected Snapshot() = %+v", rejected)
	}

	outage := refresh(ProbeResult{})
	if outage.Status != StatusAuthenticationFailed || outage.Reachability != ReachabilityUnreachable ||
		outage.Authentication != AuthenticationRejected || outage.ObservedAt == nil ||
		*outage.ObservedAt != "2026-12-29T12:00:30Z" || outage.CredentialRejectedAt == nil ||
		*outage.CredentialRejectedAt != "2026-12-29T12:00:15Z" {
		t.Fatalf("outage Snapshot() = %+v", outage)
	}

	leaderOnly := refresh(ProbeResult{Reachable: true})
	if leaderOnly.Status != StatusAuthenticationFailed || leaderOnly.Reachability != ReachabilityReachable ||
		leaderOnly.Authentication != AuthenticationRejected || leaderOnly.ObservedAt == nil ||
		*leaderOnly.ObservedAt != "2026-12-29T12:00:45Z" || leaderOnly.CredentialRejectedAt == nil ||
		*leaderOnly.CredentialRejectedAt != "2026-12-29T12:00:15Z" {
		t.Fatalf("leader-only Snapshot() = %+v", leaderOnly)
	}

	verified := refresh(ProbeResult{Reachable: true, CredentialAccepted: true})
	if verified.Status != StatusOnline || verified.Reachability != ReachabilityReachable ||
		verified.Authentication != AuthenticationVerified || verified.ObservedAt == nil ||
		*verified.ObservedAt != "2026-12-29T12:01:00Z" || verified.CredentialRejectedAt != nil {
		t.Fatalf("verified Snapshot() = %+v", verified)
	}
	if prober.Calls() != 4 {
		t.Fatalf("calls = %d, want 4", prober.Calls())
	}
}

func TestHealthRestartWhileOfflineClearsRejection(t *testing.T) {
	clock := &testClock{now: time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)}
	first := NewHealth(&scriptedProber{results: []ProbeResult{{Reachable: true, CredentialRejected: true}}}, HealthConfig{
		Enabled: true, Region: "west", Token: true, Now: clock.Now,
	})
	if got := first.Snapshot(t.Context()); got.CredentialRejectedAt == nil || got.Status != StatusAuthenticationFailed {
		t.Fatalf("first Snapshot() = %+v", got)
	}

	clock.Advance(15 * time.Second)
	restarted := NewHealth(&scriptedProber{results: []ProbeResult{{}}}, HealthConfig{
		Enabled: true, Region: "west", Token: true, Now: clock.Now,
	})
	got := restarted.Snapshot(t.Context())
	if got.Status != StatusUnavailable || got.Reachability != ReachabilityUnreachable ||
		got.Authentication != AuthenticationUnknown || got.CredentialRejectedAt != nil ||
		got.ObservedAt == nil || *got.ObservedAt != "2026-12-29T12:00:15Z" {
		t.Fatalf("restarted Snapshot() = %+v", got)
	}
}

func TestHealthLeaderFailureAndTokenlessDoNotRejectCredential(t *testing.T) {
	prober := &scriptedProber{results: []ProbeResult{{Reachable: false}}}
	h := NewHealth(prober, HealthConfig{Enabled: true, Region: "west", Token: true})
	got := h.Snapshot(t.Context())
	if got.Status != StatusUnavailable || got.Authentication != AuthenticationUnknown || got.CredentialRejectedAt != nil {
		t.Fatalf("Snapshot() = %+v", got)
	}

	prober = &scriptedProber{results: []ProbeResult{{Reachable: true, CredentialRejected: true}}}
	h = NewHealth(prober, HealthConfig{Enabled: true, Region: "west"})
	got = h.Snapshot(t.Context())
	if got.Status != StatusOnline || got.Authentication != AuthenticationTokenless || got.CredentialRejectedAt != nil {
		t.Fatalf("tokenless Snapshot() = %+v", got)
	}
}

func TestHealthCoalescesConcurrentProbes(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})
	var calls atomic.Int32
	prober := proberFunc(func(context.Context) ProbeResult {
		if calls.Add(1) == 1 {
			close(started)
		}
		<-release
		return ProbeResult{Reachable: true}
	})
	clock := &testClock{now: time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)}
	h := NewHealth(prober, HealthConfig{Enabled: true, Region: "west", Now: clock.Now})

	const workers = 5
	results := make(chan Status, workers)
	var wg sync.WaitGroup
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results <- h.Snapshot(t.Context())
		}()
	}
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("probe did not start")
	}
	time.Sleep(20 * time.Millisecond)
	close(release)
	wg.Wait()
	close(results)
	for got := range results {
		if got.Status != StatusOnline {
			t.Fatalf("Snapshot() = %+v", got)
		}
	}
	if calls.Load() != 1 {
		t.Fatalf("probe calls = %d, want 1", calls.Load())
	}
}

func TestHealthProbeTimeout(t *testing.T) {
	prober := proberFunc(func(ctx context.Context) ProbeResult {
		<-ctx.Done()
		return ProbeResult{}
	})
	h := NewHealth(prober, HealthConfig{
		Enabled: true, Region: "west", ProbeTimeout: 20 * time.Millisecond,
	})
	start := time.Now()
	got := h.Snapshot(t.Context())
	if got.Status != StatusUnavailable || got.Reachability != ReachabilityUnreachable || time.Since(start) > time.Second {
		t.Fatalf("Snapshot() = %+v after %v", got, time.Since(start))
	}
}

type proberFunc func(context.Context) ProbeResult

func (f proberFunc) Probe(ctx context.Context) ProbeResult { return f(ctx) }

func equalStatus(a, b Status) bool {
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

func TestHealthRecoveryAgainstSimulatedNomad(t *testing.T) {
	var mu sync.Mutex
	leader := true
	selfCode := http.StatusForbidden
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/status/leader":
			mu.Lock()
			available := leader
			mu.Unlock()
			if !available {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			_, _ = w.Write([]byte(`"127.0.0.1:4647"`))
		case "/v1/acl/token/self":
			mu.Lock()
			code := selfCode
			mu.Unlock()
			w.WriteHeader(code)
			if code == http.StatusOK {
				_, _ = w.Write([]byte(`{"AccessorID":"synthetic-accessor","Type":"client"}`))
			} else {
				_, _ = w.Write([]byte(`raw-authentication-diagnostic-marker`))
			}
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	client, err := NewClient(ClientOptions{
		Address: server.URL, Region: "west", Token: "synthetic-token", ClusterEpoch: "epoch-1", httpClient: server.Client(),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()

	clock := &testClock{now: time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)}
	health := NewHealth(client, HealthConfig{
		Enabled: true, Region: "west", Token: true, Now: clock.Now, RefreshAfter: 15 * time.Second,
	})
	set := func(leaderOn bool, code int) {
		mu.Lock()
		leader = leaderOn
		selfCode = code
		mu.Unlock()
	}
	snapshot := func(wantStatus, reachability, authentication string, observedAt string, rejectedAt *string) Status {
		t.Helper()
		clock.Advance(15 * time.Second)
		got := health.Snapshot(t.Context())
		want := Status{
			Configured: true, Region: "west", Status: wantStatus, Reachability: reachability,
			ObservedAt: formatTimestamp(mustTime(t, observedAt)), Authentication: authentication,
			CredentialRejectedAt: nil,
		}
		if rejectedAt != nil {
			want.CredentialRejectedAt = formatTimestamp(mustTime(t, *rejectedAt))
		}
		if !equalStatus(got, want) {
			t.Fatalf("Snapshot() = %+v, want %+v", got, want)
		}
		return got
	}

	set(true, http.StatusForbidden)
	snapshot(StatusAuthenticationFailed, ReachabilityReachable, AuthenticationRejected, "2026-12-29T12:00:15Z", ptrString("2026-12-29T12:00:15Z"))

	set(false, http.StatusForbidden)
	snapshot(StatusAuthenticationFailed, ReachabilityUnreachable, AuthenticationRejected, "2026-12-29T12:00:30Z", ptrString("2026-12-29T12:00:15Z"))

	set(true, http.StatusInternalServerError)
	snapshot(StatusAuthenticationFailed, ReachabilityReachable, AuthenticationRejected, "2026-12-29T12:00:45Z", ptrString("2026-12-29T12:00:15Z"))

	set(true, http.StatusOK)
	snapshot(StatusOnline, ReachabilityReachable, AuthenticationVerified, "2026-12-29T12:01:00Z", nil)
}

func mustTime(t *testing.T, value string) time.Time {
	t.Helper()
	parsed, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		t.Fatal(err)
	}
	return parsed
}

func ptrString(value string) *string { return &value }

func TestHealthVerifiedRequiresCurrentSuccessfulSelfCheck(t *testing.T) {
	clock := &testClock{now: time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)}
	prober := &scriptedProber{}
	health := NewHealth(prober, HealthConfig{
		Enabled: true, Region: "west", Token: true, Now: clock.Now, RefreshAfter: 15 * time.Second,
	})
	refresh := func(result ProbeResult) Status {
		t.Helper()
		prober.mu.Lock()
		prober.results = append(prober.results, result)
		prober.mu.Unlock()
		clock.Advance(15 * time.Second)
		return health.Snapshot(t.Context())
	}

	verified := refresh(ProbeResult{Reachable: true, CredentialAccepted: true})
	if verified.Status != StatusOnline || verified.Authentication != AuthenticationVerified || verified.CredentialRejectedAt != nil {
		t.Fatalf("verified Snapshot() = %+v", verified)
	}

	leaderOnly := refresh(ProbeResult{Reachable: true})
	if leaderOnly.Status != StatusUnavailable || leaderOnly.Reachability != ReachabilityReachable ||
		leaderOnly.Authentication != AuthenticationUnknown || leaderOnly.CredentialRejectedAt != nil ||
		leaderOnly.ObservedAt == nil || *leaderOnly.ObservedAt != "2026-12-29T12:00:30Z" {
		t.Fatalf("leader-only Snapshot() = %+v", leaderOnly)
	}

	outage := refresh(ProbeResult{})
	if outage.Status != StatusUnavailable || outage.Reachability != ReachabilityUnreachable ||
		outage.Authentication != AuthenticationUnknown || outage.CredentialRejectedAt != nil ||
		outage.ObservedAt == nil || *outage.ObservedAt != "2026-12-29T12:00:45Z" {
		t.Fatalf("outage Snapshot() = %+v", outage)
	}
}
