//go:build unix

package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func fakeDocker(t *testing.T) string {
	t.Helper()
	bin := t.TempDir()
	calls := filepath.Join(t.TempDir(), "calls")
	script := `#!/bin/sh
printf '%s\n' "$*" >> "$FIXTURE_CALLS"
[ "$1" = "compose" ] || exit 1
shift
case "$1" in
  version) exit 0;;
esac
while [ $# -gt 0 ]; do
  case "$1" in
    -f|-p) shift 2;;
    *) break;;
  esac
done
[ $# -gt 0 ] || exit 1
sub="$1"
shift
case "$sub" in
  up) [ "$FIXTURE_NOMAD_FAIL" = "up" ] && exit 1; exit 0;;
  down) [ "$FIXTURE_NOMAD_FAIL" = "down" ] && exit 1; exit 0;;
  port)
    [ "$FIXTURE_NOMAD_FAIL" = "port" ] && exit 1
    [ -n "$FIXTURE_NOMAD_ADDR" ] || exit 1
    printf '%s\n' "$FIXTURE_NOMAD_ADDR"
    exit 0;;
  *) exit 1;;
esac
`
	if err := os.WriteFile(filepath.Join(bin, "docker"), []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	t.Setenv("FIXTURE_CALLS", calls)
	t.Setenv("FIXTURE_NOMAD_FAIL", "")
	t.Setenv("FIXTURE_NOMAD_ADDR", "")
	t.Setenv("NOMAD_LOOM_SANDBOX_PROJECT", "")
	return calls
}

func readCalls(t *testing.T, path string) []string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		t.Fatal(err)
	}
	text := strings.TrimSpace(string(data))
	if text == "" {
		return nil
	}
	return strings.Split(text, "\n")
}

func nomadTestServer(t *testing.T, mode string, leaderFailures *atomic.Int32) *httptest.Server {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/status/leader":
			if leaderFailures != nil && leaderFailures.Add(-1) > 0 {
				_, _ = io.WriteString(w, `""`)
				return
			}
			if mode == "no-leader" {
				_, _ = io.WriteString(w, `""`)
				return
			}
			_, _ = io.WriteString(w, `"127.0.0.1:4647"`)
		case "/v1/nodes":
			if mode == "no-client" {
				_, _ = io.WriteString(w, `[]`)
				return
			}
			status, eligibility := "ready", "eligible"
			if mode == "not-ready" {
				status = "down"
			}
			if mode == "ineligible" {
				eligibility = "ineligible"
			}
			fmt.Fprintf(w, `[{"ID":"node-1","Status":%q,"SchedulingEligibility":%q}]`, status, eligibility)
		case "/v1/node/node-1":
			healthy := mode != "raw-exec"
			cpu := 10000
			if mode == "no-cpu" {
				cpu = 0
			}
			fmt.Fprintf(w, `{"Drivers":{"raw_exec":{"Healthy":%t}},"NodeResources":{"Cpu":{"CpuShares":%d}}}`, healthy, cpu)
		case "/ui/":
			if mode == "ui" {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			_, _ = io.WriteString(w, "<!doctype html>")
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	return server
}

func TestNomadCommands(t *testing.T) {
	const prefix = "compose -f tools/nomad-sandbox/compose.yaml -p "
	t.Run("up", func(t *testing.T) {
		fixtureModule(t)
		server := nomadTestServer(t, "ready", nil)
		calls := fakeDocker(t)
		t.Setenv("FIXTURE_NOMAD_ADDR", server.Listener.Addr().String())
		var log strings.Builder
		if err := run(t.Context(), []string{"nomad", "up"}, &log, io.Discard); err != nil {
			t.Fatalf("%v\n%s", err, log.String())
		}
		want := []string{
			"compose version",
			prefix + "nomad-loom-sandbox up -d --build --pull never",
			prefix + "nomad-loom-sandbox port nomad-server 4646",
		}
		if got := readCalls(t, calls); strings.Join(got, "\n") != strings.Join(want, "\n") {
			t.Fatalf("calls = %q, want %q", got, want)
		}
		for _, want := range []string{"PASS compose up\n", "PASS Nomad readiness\n", "Project: nomad-loom-sandbox\n", "API: http://" + server.Listener.Addr().String() + "\n", "UI: http://" + server.Listener.Addr().String() + "/ui/\n", "PASS nomad up\n"} {
			if !strings.Contains(log.String(), want) {
				t.Errorf("missing %q in %s", want, log.String())
			}
		}
	})
	t.Run("project override", func(t *testing.T) {
		fixtureModule(t)
		server := nomadTestServer(t, "ready", nil)
		calls := fakeDocker(t)
		t.Setenv("NOMAD_LOOM_SANDBOX_PROJECT", "other-project")
		t.Setenv("FIXTURE_NOMAD_ADDR", server.Listener.Addr().String())
		var log strings.Builder
		if err := run(t.Context(), []string{"nomad", "up"}, &log, io.Discard); err != nil {
			t.Fatalf("%v\n%s", err, log.String())
		}
		want := []string{
			"compose version",
			prefix + "other-project up -d --build --pull never",
			prefix + "other-project port nomad-server 4646",
		}
		if got := readCalls(t, calls); strings.Join(got, "\n") != strings.Join(want, "\n") {
			t.Fatalf("calls = %q, want %q", got, want)
		}
		if !strings.Contains(log.String(), "Project: other-project\n") {
			t.Fatal(log.String())
		}
	})
	t.Run("invalid project", func(t *testing.T) {
		fixtureModule(t)
		calls := fakeDocker(t)
		t.Setenv("NOMAD_LOOM_SANDBOX_PROJECT", "Bad/Project")
		var log strings.Builder
		if err := run(t.Context(), []string{"nomad", "up"}, &log, io.Discard); err == nil || !strings.Contains(err.Error(), "NOMAD_LOOM_SANDBOX_PROJECT") {
			t.Fatalf("unexpected result: %v\n%s", err, log.String())
		}
		if got := readCalls(t, calls); len(got) != 0 {
			t.Fatalf("docker calls = %q", got)
		}
	})
	t.Run("down preserves volumes", func(t *testing.T) {
		fixtureModule(t)
		calls := fakeDocker(t)
		var log strings.Builder
		if err := run(t.Context(), []string{"nomad", "down"}, &log, io.Discard); err != nil {
			t.Fatalf("%v\n%s", err, log.String())
		}
		want := []string{
			"compose version",
			prefix + "nomad-loom-sandbox down",
		}
		if got := readCalls(t, calls); strings.Join(got, "\n") != strings.Join(want, "\n") {
			t.Fatalf("calls = %q, want %q", got, want)
		}
		if !strings.Contains(log.String(), "definitions remain") || !strings.HasSuffix(log.String(), "PASS nomad down\n") {
			t.Fatal(log.String())
		}
	})
	t.Run("down custom project", func(t *testing.T) {
		fixtureModule(t)
		calls := fakeDocker(t)
		t.Setenv("NOMAD_LOOM_SANDBOX_PROJECT", "other-project")
		var log strings.Builder
		if err := run(t.Context(), []string{"nomad", "down"}, &log, io.Discard); err != nil {
			t.Fatalf("%v\n%s", err, log.String())
		}
		want := []string{
			"compose version",
			prefix + "other-project down",
		}
		if got := readCalls(t, calls); strings.Join(got, "\n") != strings.Join(want, "\n") {
			t.Fatalf("calls = %q, want %q", got, want)
		}
	})
	t.Run("reset removes project volumes then starts fresh", func(t *testing.T) {
		fixtureModule(t)
		server := nomadTestServer(t, "ready", nil)
		calls := fakeDocker(t)
		t.Setenv("FIXTURE_NOMAD_ADDR", server.Listener.Addr().String())
		var log strings.Builder
		if err := run(t.Context(), []string{"nomad", "reset"}, &log, io.Discard); err != nil {
			t.Fatalf("%v\n%s", err, log.String())
		}
		want := []string{
			"compose version",
			prefix + "nomad-loom-sandbox down -v",
			prefix + "nomad-loom-sandbox up -d --build --pull never",
			prefix + "nomad-loom-sandbox port nomad-server 4646",
		}
		if got := readCalls(t, calls); strings.Join(got, "\n") != strings.Join(want, "\n") {
			t.Fatalf("calls = %q, want %q", got, want)
		}
		if !strings.Contains(log.String(), "API: http://"+server.Listener.Addr().String()+"\n") || !strings.HasSuffix(log.String(), "PASS nomad reset\n") {
			t.Fatal(log.String())
		}
	})
	t.Run("reset custom project", func(t *testing.T) {
		fixtureModule(t)
		server := nomadTestServer(t, "ready", nil)
		calls := fakeDocker(t)
		t.Setenv("NOMAD_LOOM_SANDBOX_PROJECT", "other-project")
		t.Setenv("FIXTURE_NOMAD_ADDR", server.Listener.Addr().String())
		var log strings.Builder
		if err := run(t.Context(), []string{"nomad", "reset"}, &log, io.Discard); err != nil {
			t.Fatalf("%v\n%s", err, log.String())
		}
		want := []string{
			"compose version",
			prefix + "other-project down -v",
			prefix + "other-project up -d --build --pull never",
			prefix + "other-project port nomad-server 4646",
		}
		if got := readCalls(t, calls); strings.Join(got, "\n") != strings.Join(want, "\n") {
			t.Fatalf("calls = %q, want %q", got, want)
		}
	})
	for _, tc := range []struct {
		name, failure string
		args          []string
		want, verdict string
	}{
		{"up failure", "up", []string{"nomad", "up"}, "start Nomad sandbox", "FAIL nomad up"},
		{"down failure", "down", []string{"nomad", "down"}, "stop Nomad sandbox", "FAIL nomad down"},
		{"reset failure", "down", []string{"nomad", "reset"}, "reset Nomad sandbox", "FAIL nomad reset"},
		{"port failure", "port", []string{"nomad", "up"}, "discover Nomad API port", "FAIL nomad up"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fixtureModule(t)
			server := nomadTestServer(t, "ready", nil)
			calls := fakeDocker(t)
			t.Setenv("FIXTURE_NOMAD_FAIL", tc.failure)
			t.Setenv("FIXTURE_NOMAD_ADDR", server.Listener.Addr().String())
			var log strings.Builder
			err := run(t.Context(), tc.args, &log, io.Discard)
			if err == nil || !strings.Contains(err.Error(), tc.want) || !strings.HasSuffix(log.String(), tc.verdict+"\n") {
				t.Fatalf("unexpected result: %v\n%s", err, log.String())
			}
			if tc.name == "reset failure" {
				for _, call := range readCalls(t, calls) {
					if strings.Contains(call, " up ") {
						t.Fatalf("reset started sandbox after down failure: %q", calls)
					}
				}
			}
		})
	}
	t.Run("missing docker", func(t *testing.T) {
		fixtureModule(t)
		t.Setenv("PATH", t.TempDir())
		var log strings.Builder
		if err := run(t.Context(), []string{"nomad", "up"}, &log, io.Discard); err == nil || !strings.Contains(err.Error(), "install Docker") || !strings.HasSuffix(log.String(), "FAIL nomad up\n") {
			t.Fatalf("unexpected result: %v\n%s", err, log.String())
		}
	})
	t.Run("invalid arguments", func(t *testing.T) {
		fixtureModule(t)
		for _, args := range [][]string{{"nomad", "status"}, {"nomad", "up", "extra"}} {
			var log strings.Builder
			if err := run(t.Context(), args, &log, io.Discard); err == nil || !strings.HasSuffix(log.String(), "FAIL loomdev\n") {
				t.Errorf("%v: %v\n%s", args, err, log.String())
			}
		}
	})
}

func TestSandboxAPIAddress(t *testing.T) {
	for _, tc := range []struct {
		name, mapping, want string
		ok                  bool
	}{
		{name: "ipv4 loopback", mapping: "127.0.0.1:51820", want: "127.0.0.1:51820", ok: true},
		{name: "ipv6 loopback", mapping: "[::1]:51820", want: "[::1]:51820", ok: true},
		{name: "wildcard", mapping: "0.0.0.0:51820", ok: false},
		{name: "hostname", mapping: "localhost:51820", ok: false},
		{name: "missing port", mapping: "127.0.0.1", ok: false},
		{name: "multi-line", mapping: "127.0.0.1:51820\n127.0.0.1:51821", ok: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fixtureModule(t)
			fakeDocker(t)
			t.Setenv("FIXTURE_NOMAD_ADDR", tc.mapping)
			r := runner{ctx: t.Context(), log: io.Discard}
			got, err := r.sandboxAPIAddress("nomad-loom-sandbox")
			if tc.ok {
				if err != nil || got != tc.want {
					t.Fatalf("sandboxAPIAddress = %q, %v; want %q", got, err, tc.want)
				}
			} else if err == nil || !strings.Contains(err.Error(), "discover Nomad API port") {
				t.Fatalf("sandboxAPIAddress = %q, %v; want discovery error", got, err)
			}
		})
	}
	t.Run("empty mapping", func(t *testing.T) {
		fixtureModule(t)
		fakeDocker(t)
		r := runner{ctx: t.Context(), log: io.Discard}
		if got, err := r.sandboxAPIAddress("nomad-loom-sandbox"); err == nil || !strings.Contains(err.Error(), "discover Nomad API port") {
			t.Fatalf("sandboxAPIAddress = %q, %v; want discovery error", got, err)
		}
	})
}

func TestWaitNomadReady(t *testing.T) {
	t.Run("ready", func(t *testing.T) {
		server := nomadTestServer(t, "ready", nil)
		r := runner{ctx: t.Context(), log: io.Discard}
		if err := r.waitNomadReady(server.Listener.Addr().String(), 200*time.Millisecond, 10*time.Millisecond); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("recovers", func(t *testing.T) {
		var failures atomic.Int32
		failures.Store(2)
		server := nomadTestServer(t, "ready", &failures)
		r := runner{ctx: t.Context(), log: io.Discard}
		if err := r.waitNomadReady(server.Listener.Addr().String(), 500*time.Millisecond, 10*time.Millisecond); err != nil {
			t.Fatal(err)
		}
	})
	for _, tc := range []struct{ mode, want string }{
		{"no-leader", "no server leader elected"},
		{"no-client", "no ready eligible Nomad client"},
		{"not-ready", "no ready eligible Nomad client"},
		{"ineligible", "no ready eligible Nomad client"},
		{"raw-exec", "raw_exec driver is not healthy"},
		{"no-cpu", "no CPU capacity"},
		{"ui", "Nomad UI returned HTTP 503"},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			server := nomadTestServer(t, tc.mode, nil)
			r := runner{ctx: t.Context(), log: io.Discard}
			err := r.waitNomadReady(server.Listener.Addr().String(), 80*time.Millisecond, 10*time.Millisecond)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error = %v, want %q", err, tc.want)
			}
		})
	}
	t.Run("unreachable", func(t *testing.T) {
		server := httptest.NewServer(http.NotFoundHandler())
		addr := server.Listener.Addr().String()
		server.Close()
		r := runner{ctx: t.Context(), log: io.Discard}
		err := r.waitNomadReady(addr, 80*time.Millisecond, 10*time.Millisecond)
		if err == nil || !strings.Contains(err.Error(), "leader unavailable") {
			t.Fatalf("error = %v", err)
		}
	})
	t.Run("canceled", func(t *testing.T) {
		server := nomadTestServer(t, "no-leader", nil)
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		r := runner{ctx: ctx, log: io.Discard}
		err := r.waitNomadReady(server.Listener.Addr().String(), 80*time.Millisecond, 10*time.Millisecond)
		if err == nil || !strings.Contains(err.Error(), "readiness wait interrupted") {
			t.Fatalf("error = %v", err)
		}
	})
}
