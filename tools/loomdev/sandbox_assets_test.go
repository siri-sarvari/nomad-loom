package main

import (
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
)

func TestSandboxAssetConstraints(t *testing.T) {
	root := filepath.Join("..", "nomad-sandbox")
	dockerfileBytes, err := os.ReadFile(filepath.Join(root, "Dockerfile"))
	if err != nil {
		t.Fatal(err)
	}
	composeBytes, err := os.ReadFile(filepath.Join(root, "compose.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	dockerfile := string(dockerfileBytes)
	compose := string(composeBytes)

	for _, required := range []string{
		"ARG NOMAD_VERSION=2.0.6",
		"FROM hashicorp/nomad:${NOMAD_VERSION}",
		"USER 10001:10001",
	} {
		if !strings.Contains(dockerfile, required) {
			t.Errorf("Dockerfile missing %q", required)
		}
	}
	userLines := regexp.MustCompile(`(?m)^\s*USER\s+(\S+)\s*$`).FindAllStringSubmatch(dockerfile, -1)
	if len(userLines) == 0 || userLines[len(userLines)-1][1] != "10001:10001" {
		t.Errorf("final Dockerfile USER = %v, want 10001:10001", userLines)
	}

	forbiddenCompose := regexp.MustCompile(`(?mi)^\s*(privileged|cap_add|cap_drop|network_mode|pid|ipc)\s*:`)
	if match := forbiddenCompose.FindString(compose); match != "" {
		t.Errorf("compose contains forbidden setting %q", strings.TrimSpace(match))
	}
	if strings.Contains(compose, "docker.sock") {
		t.Error("compose references the container engine socket")
	}

	var ports []string
	for _, match := range regexp.MustCompile(`(?m)^\s*-\s+"([^"]+)"\s*$`).FindAllStringSubmatch(compose, -1) {
		ports = append(ports, match[1])
	}
	wantPorts := []string{"127.0.0.1::4646", "127.0.0.1::20000-20031"}
	if !slices.Equal(ports, wantPorts) {
		t.Errorf("ports = %v, want loopback dynamic mappings %v", ports, wantPorts)
	}

	var mounts []string
	for _, match := range regexp.MustCompile(`(?m)^\s*-\s+([^"\s]+)\s*$`).FindAllStringSubmatch(compose, -1) {
		mounts = append(mounts, match[1])
	}
	wantMounts := []string{"server-data:/var/lib/nomad", "client-data:/var/lib/nomad-client"}
	if !slices.Equal(mounts, wantMounts) {
		t.Errorf("volume mounts = %v, want named project volumes %v", mounts, wantMounts)
	}
	if !strings.Contains(compose, "condition: service_healthy") {
		t.Error("compose does not gate client startup on server health")
	}
}
