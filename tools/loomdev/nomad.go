package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

const (
	sandboxComposeFile    = "tools/nomad-sandbox/compose.yaml"
	sandboxProjectEnv     = "NOMAD_LOOM_SANDBOX_PROJECT"
	defaultSandboxProject = "nomad-loom-sandbox"
	sandboxStartupTimeout = 90 * time.Second
	sandboxPollInterval   = 500 * time.Millisecond
	sandboxProbeTimeout   = 2 * time.Second
)

var sandboxProjectName = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]*$`)

func (r runner) nomad(action string) error {
	project := os.Getenv(sandboxProjectEnv)
	if project == "" {
		project = defaultSandboxProject
	}
	if !sandboxProjectName.MatchString(project) {
		return fmt.Errorf("%s must start with a lowercase letter or digit and contain only lowercase letters, digits, hyphens or underscores", sandboxProjectEnv)
	}
	if err := r.requireDocker(); err != nil {
		return err
	}
	switch action {
	case "up":
		return r.nomadStart(project)
	case "down":
		return r.nomadDown(project)
	case "reset":
		return r.nomadReset(project)
	default:
		return errors.New("unknown nomad command")
	}
}

func (r runner) requireDocker() error {
	if _, err := exec.LookPath("docker"); err != nil {
		return fmt.Errorf("install Docker with the Compose plugin and check PATH: %w", err)
	}
	if err := r.externalCommand(io.Discard, "docker", "compose", "version"); err != nil {
		return fmt.Errorf("check Docker Compose plugin: %w", err)
	}
	return nil
}

func sandboxCompose(project string, args ...string) []string {
	base := []string{"docker", "compose", "-f", sandboxComposeFile, "-p", project}
	return append(base, args...)
}

func (r runner) nomadStart(project string) error {
	printStatus(r.log, "RUN", "compose up")
	if err := r.externalCommand(io.Discard, sandboxCompose(project, "up", "-d", "--build", "--pull", "never")...); err != nil {
		return fmt.Errorf("start Nomad sandbox: %w", err)
	}
	printStatus(r.log, "PASS", "compose up")

	printStatus(r.log, "RUN", "Nomad readiness")
	addr, err := r.sandboxAPIAddress(project)
	if err != nil {
		return err
	}
	if err := r.waitNomadReady(addr, sandboxStartupTimeout, sandboxPollInterval); err != nil {
		return fmt.Errorf("wait for Nomad sandbox: %w", err)
	}
	printStatus(r.log, "PASS", "Nomad readiness")
	r.printSandboxEndpoints(project, addr)
	return nil
}

func (r runner) nomadDown(project string) error {
	printStatus(r.log, "RUN", "compose down")
	if err := r.externalCommand(io.Discard, sandboxCompose(project, "down")...); err != nil {
		return fmt.Errorf("stop Nomad sandbox: %w", err)
	}
	printStatus(r.log, "PASS", "compose down")
	fmt.Fprintln(r.log, "Nomad definitions remain in the project volumes. Run `loomdev nomad up` to restart or `loomdev nomad reset` to remove them.")
	return nil
}

func (r runner) nomadReset(project string) error {
	printStatus(r.log, "RUN", "compose down -v")
	if err := r.externalCommand(io.Discard, sandboxCompose(project, "down", "-v")...); err != nil {
		return fmt.Errorf("reset Nomad sandbox: %w", err)
	}
	printStatus(r.log, "PASS", "compose down -v")
	return r.nomadStart(project)
}

func (r runner) sandboxAPIAddress(project string) (string, error) {
	var out strings.Builder
	if err := r.externalCommand(&out, sandboxCompose(project, "port", "nomad-server", "4646")...); err != nil {
		return "", fmt.Errorf("discover Nomad API port: %w", err)
	}
	addr := strings.TrimSpace(out.String())
	host, port, err := net.SplitHostPort(addr)
	if err != nil || host == "" || port == "" {
		return "", fmt.Errorf("discover Nomad API port: unexpected mapping %q", addr)
	}
	ip := net.ParseIP(host)
	if ip == nil || !ip.IsLoopback() {
		return "", fmt.Errorf("discover Nomad API port: expected a loopback mapping, got %q", addr)
	}
	return addr, nil
}

func (r runner) printSandboxEndpoints(project, addr string) {
	fmt.Fprintf(r.log, "Project: %s\n", project)
	fmt.Fprintf(r.log, "API: http://%s\n", addr)
	fmt.Fprintf(r.log, "UI: http://%s/ui/\n", addr)
}

func (r runner) waitNomadReady(addr string, timeout, interval time.Duration) error {
	ctx, cancel := context.WithTimeout(r.ctx, timeout)
	defer cancel()
	client := &http.Client{Timeout: sandboxProbeTimeout}
	reason := "waiting for Nomad readiness"
	for {
		ready, next := nomadReady(ctx, client, addr)
		if ready {
			return nil
		}
		if ctx.Err() == nil && next != "" {
			reason = next
		}
		if ctx.Err() != nil {
			return r.readinessStopped(timeout, reason)
		}
		timer := time.NewTimer(interval)
		select {
		case <-ctx.Done():
			timer.Stop()
			return r.readinessStopped(timeout, reason)
		case <-timer.C:
		}
	}
}

func (r runner) readinessStopped(timeout time.Duration, reason string) error {
	if r.ctx.Err() != nil {
		return fmt.Errorf("readiness wait interrupted: %w", r.ctx.Err())
	}
	return fmt.Errorf("did not become ready within %s: %s", timeout, reason)
}

func nomadReady(ctx context.Context, client *http.Client, addr string) (bool, string) {
	base := "http://" + addr
	var leader string
	if _, err := probeJSON(ctx, client, base+"/v1/status/leader", &leader); err != nil {
		return false, "leader unavailable: " + err.Error()
	}
	if strings.TrimSpace(leader) == "" || leader == "null" {
		return false, "no server leader elected"
	}

	var nodes []struct {
		ID                    string
		Status                string
		SchedulingEligibility string
	}
	if _, err := probeJSON(ctx, client, base+"/v1/nodes", &nodes); err != nil {
		return false, "client list unavailable: " + err.Error()
	}
	nodeID := ""
	for _, node := range nodes {
		if node.Status == "ready" && node.SchedulingEligibility == "eligible" && node.ID != "" {
			nodeID = node.ID
			break
		}
	}
	if nodeID == "" {
		return false, "no ready eligible Nomad client"
	}

	var node struct {
		Drivers       map[string]struct{ Healthy bool }
		NodeResources struct {
			Cpu struct{ CpuShares int64 }
		}
	}
	if _, err := probeJSON(ctx, client, base+"/v1/node/"+url.PathEscape(nodeID), &node); err != nil {
		return false, "client details unavailable: " + err.Error()
	}
	if !node.Drivers["raw_exec"].Healthy {
		return false, "raw_exec driver is not healthy"
	}
	if node.NodeResources.Cpu.CpuShares <= 0 {
		return false, "client reports no CPU capacity"
	}

	status, err := probeStatus(ctx, client, base+"/ui/")
	if err != nil {
		return false, "Nomad UI unavailable: " + err.Error()
	}
	if status != http.StatusOK {
		return false, fmt.Sprintf("Nomad UI returned HTTP %d", status)
	}
	return true, ""
}

func probeJSON(ctx context.Context, client *http.Client, target string, dst any) (int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return 0, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return resp.StatusCode, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return resp.StatusCode, err
	}
	if err := json.Unmarshal(body, dst); err != nil {
		return resp.StatusCode, fmt.Errorf("invalid response: %w", err)
	}
	return resp.StatusCode, nil
}

func probeStatus(ctx context.Context, client *http.Client, target string) (int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return 0, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<16))
	return resp.StatusCode, nil
}
