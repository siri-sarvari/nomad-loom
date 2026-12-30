package nomad

import (
	"context"
	"encoding/json"
	"encoding/pem"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestClientProbeTokenOutcomes(t *testing.T) {
	for _, tt := range []struct {
		name     string
		selfCode int
		want     ProbeResult
	}{
		{name: "accepted", selfCode: http.StatusOK, want: ProbeResult{Reachable: true, CredentialAccepted: true}},
		{name: "unauthorized", selfCode: http.StatusUnauthorized, want: ProbeResult{Reachable: true, CredentialRejected: true}},
		{name: "forbidden", selfCode: http.StatusForbidden, want: ProbeResult{Reachable: true, CredentialRejected: true}},
		{name: "server failure", selfCode: http.StatusInternalServerError, want: ProbeResult{Reachable: true}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var mu sync.Mutex
			var leaderToken, selfToken string
			var leaderRegion, selfRegion string
			var selfCalls atomic.Int32
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/v1/status/leader":
					mu.Lock()
					leaderToken = r.Header.Get("X-Nomad-Token")
					leaderRegion = r.URL.Query().Get("region")
					mu.Unlock()
					_ = json.NewEncoder(w).Encode("127.0.0.1:4647")
				case "/v1/acl/token/self":
					selfCalls.Add(1)
					mu.Lock()
					selfToken = r.Header.Get("X-Nomad-Token")
					selfRegion = r.URL.Query().Get("region")
					mu.Unlock()
					w.WriteHeader(tt.selfCode)
					if tt.selfCode == http.StatusOK {
						_, _ = w.Write([]byte(`{"AccessorID":"synthetic-accessor","Name":"synthetic-name"}`))
					} else {
						_, _ = w.Write([]byte(`raw-upstream-diagnostic-marker`))
					}
				default:
					http.NotFound(w, r)
				}
			}))
			defer server.Close()
			client, err := NewClient(ClientOptions{
				Address:      server.URL,
				Region:       "west",
				Token:        "synthetic-token",
				ClusterEpoch: "epoch-1",
				httpClient:   server.Client(),
			})
			if err != nil {
				t.Fatal(err)
			}
			defer client.Close()
			if got := client.ClusterEpoch(); got != "epoch-1" {
				t.Fatalf("ClusterEpoch() = %q", got)
			}
			if got := client.Region(); got != "west" {
				t.Fatalf("Region() = %q", got)
			}
			got := client.Probe(t.Context())
			if got != tt.want {
				t.Fatalf("Probe() = %+v, want %+v", got, tt.want)
			}
			mu.Lock()
			defer mu.Unlock()
			if selfCalls.Load() != 1 || leaderToken != "" || selfToken != "synthetic-token" || leaderRegion != "west" || selfRegion != "west" {
				t.Fatalf("leader token %q, self token %q, regions %q/%q, self calls %d", leaderToken, selfToken, leaderRegion, selfRegion, selfCalls.Load())
			}
		})
	}
}

func TestClientProbeLeaderFailures(t *testing.T) {
	for _, tt := range []struct {
		name    string
		handler http.HandlerFunc
	}{
		{name: "no leader", handler: func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(`""`)) }},
		{name: "server failure", handler: func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusInternalServerError) }},
		{name: "invalid response", handler: func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(`not-json`)) }},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var selfCalls atomic.Int32
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/v1/acl/token/self" {
					selfCalls.Add(1)
					w.WriteHeader(http.StatusOK)
					return
				}
				tt.handler(w, r)
			}))
			defer server.Close()
			client, err := NewClient(ClientOptions{
				Address: server.URL, Region: "west", Token: "synthetic-token", httpClient: server.Client(),
			})
			if err != nil {
				t.Fatal(err)
			}
			defer client.Close()
			if got := client.Probe(t.Context()); got != (ProbeResult{}) {
				t.Fatalf("Probe() = %+v, want unreachable", got)
			}
			if selfCalls.Load() != 0 {
				t.Fatal("checked authentication without a regional leader")
			}
		})
	}
}

func TestClientDoesNotFollowRedirects(t *testing.T) {
	var targetCalls atomic.Int32
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		targetCalls.Add(1)
		_, _ = w.Write([]byte(`"127.0.0.1:4647"`))
	}))
	defer target.Close()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Location", target.URL+"/v1/status/leader")
		w.WriteHeader(http.StatusFound)
	}))
	defer server.Close()
	client, err := NewClient(ClientOptions{Address: server.URL, Region: "west"})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	if got := client.Probe(t.Context()); got != (ProbeResult{}) || targetCalls.Load() != 0 {
		t.Fatalf("Probe() = %+v, redirect target calls = %d", got, targetCalls.Load())
	}
}

func TestClientTokenlessIgnoresEnvironmentAndToken(t *testing.T) {
	t.Setenv("NOMAD_TOKEN", "environment-marker")
	t.Setenv("NOMAD_ADDR", "http://127.0.0.1:1")
	t.Setenv("NOMAD_REGION", "environment-region")
	t.Setenv("NOMAD_SKIP_VERIFY", "true")
	var mu sync.Mutex
	var tokenHeader, region string
	var selfCalls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/status/leader" {
			selfCalls.Add(1)
			http.NotFound(w, r)
			return
		}
		mu.Lock()
		tokenHeader = r.Header.Get("X-Nomad-Token")
		region = r.URL.Query().Get("region")
		mu.Unlock()
		_, _ = w.Write([]byte(`"127.0.0.1:4647"`))
	}))
	defer server.Close()
	client, err := NewClient(ClientOptions{
		Address:      server.URL,
		Region:       "configured-region",
		ClusterEpoch: "epoch-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	want := ProbeResult{Reachable: true}
	if got := client.Probe(t.Context()); got != want {
		t.Fatalf("Probe() = %+v, want %+v", got, want)
	}
	mu.Lock()
	defer mu.Unlock()
	if tokenHeader != "" || region != "configured-region" || selfCalls.Load() != 0 {
		t.Fatalf("token header %q, region %q, self calls %d", tokenHeader, region, selfCalls.Load())
	}
}

func TestClientTokenUsesExplicitCredential(t *testing.T) {
	t.Setenv("NOMAD_TOKEN", "environment-marker")
	t.Setenv("NOMAD_ADDR", "https://environment.invalid:4646")
	var tokenHeaders []string
	var mu sync.Mutex
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		tokenHeaders = append(tokenHeaders, r.Header.Get("X-Nomad-Token"))
		mu.Unlock()
		switch r.URL.Path {
		case "/v1/status/leader":
			_, _ = w.Write([]byte(`"127.0.0.1:4647"`))
		case "/v1/acl/token/self":
			_, _ = w.Write([]byte(`{"AccessorID":"synthetic-accessor"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	client, err := NewClient(ClientOptions{
		Address: server.URL, Region: "west", Token: "synthetic-token", httpClient: server.Client(),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	if got := client.Probe(t.Context()); !got.Reachable || !got.CredentialAccepted || got.CredentialRejected {
		t.Fatalf("Probe() = %+v", got)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(tokenHeaders) != 2 || tokenHeaders[0] != "" || tokenHeaders[1] != "synthetic-token" {
		t.Fatalf("token headers = %q", tokenHeaders)
	}
	for _, header := range tokenHeaders {
		if strings.Contains(header, "environment-marker") {
			t.Fatal("environment token was sent")
		}
	}
}

func TestClientVerifiesTLSForTokenMode(t *testing.T) {
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`"127.0.0.1:4647"`))
	}))
	server.Config.ErrorLog = log.New(io.Discard, "", 0)
	server.StartTLS()
	defer server.Close()
	caFile := filepath.Join(t.TempDir(), "synthetic-ca.pem")
	caPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw})
	if err := os.WriteFile(caFile, caPEM, 0600); err != nil {
		t.Fatal(err)
	}
	// Nomad environment TLS and auth settings must not disable verification or
	// supply credentials when Loom builds its explicit client configuration.
	t.Setenv("NOMAD_SKIP_VERIFY", "true")
	t.Setenv("NOMAD_CACERT", caFile)
	t.Setenv("NOMAD_HTTP_AUTH", "synthetic-user:synthetic-password")
	client, err := NewClient(ClientOptions{Address: server.URL, Region: "west", Token: "synthetic-token"})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	if got := client.Probe(t.Context()); got != (ProbeResult{}) {
		t.Fatalf("Probe() = %+v, want unreachable with untrusted certificate", got)
	}
	if _, err := NewClient(ClientOptions{Address: "http://127.0.0.1:4646", Region: "west", Token: "synthetic-token"}); err == nil {
		t.Fatal("token client accepted HTTP")
	}
}

func TestClientProbeRespectsContext(t *testing.T) {
	started := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		<-r.Context().Done()
	}))
	defer server.Close()
	client, err := NewClient(ClientOptions{Address: server.URL, Region: "west"})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	start := time.Now()
	got := client.Probe(ctx)
	<-started
	if got != (ProbeResult{}) || time.Since(start) > time.Second {
		t.Fatalf("Probe() = %+v after %v", got, time.Since(start))
	}
}

func TestScopedPermissionDenialDoesNotRejectGlobalCredential(t *testing.T) {
	var jobCalls atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/status/leader":
			_, _ = w.Write([]byte(`"127.0.0.1:4647"`))
		case "/v1/acl/token/self":
			_, _ = w.Write([]byte(`{"AccessorID":"synthetic-accessor","Type":"client","Policies":[]}`))
		case "/v1/jobs":
			jobCalls.Add(1)
			w.WriteHeader(http.StatusForbidden)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	client, err := NewClient(ClientOptions{
		Address: server.URL, Region: "west", Token: "synthetic-token", httpClient: server.Client(),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	if got := client.Probe(t.Context()); !got.Reachable || !got.CredentialAccepted || got.CredentialRejected {
		t.Fatalf("Probe() = %+v", got)
	}
	health := NewHealth(client, HealthConfig{Enabled: true, Region: "west", Token: true, ClusterEpoch: "epoch-1"})
	if got := health.Snapshot(t.Context()); got.Status != StatusOnline || got.Authentication != AuthenticationVerified || got.CredentialRejectedAt != nil {
		t.Fatalf("Snapshot() = %+v", got)
	}
	if jobCalls.Load() != 0 {
		t.Fatal("health probe called a scoped job endpoint")
	}
}
