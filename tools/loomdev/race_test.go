//go:build unix && race

package main

import (
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Run these integrations in the race suite so quick needs no C compiler.
func TestEmbeddingFailureProfile(t *testing.T) {
	profileFixture(t)
	write(t, "broken_embedded.go", "//go:build embedded\n\npackage main\n\nvar _ = missingEmbeddedSymbol\n")
	var log, table strings.Builder
	err := run(t.Context(), []string{"verify", "all"}, &log, &table)
	if err == nil || !strings.Contains(err.Error(), "go build:") ||
		!strings.HasSuffix(log.String(), "FAIL verify all\n") ||
		strings.Contains(log.String(), "PASS go build\n") ||
		strings.Contains(log.String(), "executable:") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	for _, stage := range []string{"PASS verify go\n", "PASS verify web\n", "PASS verify docs\n"} {
		if !strings.Contains(log.String(), stage) {
			t.Errorf("missing %s in %s", stage, log.String())
		}
	}
}

func TestDoctorCompiler(t *testing.T) {
	profileFixture(t)
	var log strings.Builder
	if err := run(t.Context(), []string{"doctor"}, &log, io.Discard); err != nil ||
		!strings.Contains(log.String(), "PASS offline dependencies\n") ||
		!strings.Contains(log.String(), "PASS race build\n") || !strings.Contains(log.String(), "PASS doctor build\n") || !strings.HasSuffix(log.String(), "PASS doctor\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	missing := filepath.Join(t.TempDir(), "missing-cc")
	t.Setenv("CC", missing)
	log.Reset()
	err := run(t.Context(), []string{"doctor"}, &log, io.Discard)
	if err == nil ||
		!strings.Contains(err.Error(), missing) ||
		!strings.Contains(err.Error(), "race build") ||
		!strings.HasSuffix(log.String(), "FAIL doctor\n") {
		t.Fatalf("expected compiler failure, got %v\n%s", err, log.String())
	}
}

func TestFullVerification(t *testing.T) {
	profileFixture(t)
	var log, table strings.Builder
	if err := run(t.Context(), []string{"verify", "all"}, &log, &table); err != nil ||
		!strings.HasSuffix(log.String(), "PASS verify all\n") ||
		!strings.Contains(table.String(), "| **Product** | 100.0% |") {
		t.Fatalf("%v\n%s%s", err, log.String(), table.String())
	}
	for _, stage := range []string{"formatting", "build", "vet", "coverage", "race", "verify go", "verify web", "verify docs", "web bundle", "go build", "embedded serving", "browser tests", "verify browser"} {
		if !strings.Contains(log.String(), "PASS "+stage+"\n") {
			t.Errorf("missing %s\n%s", stage, log.String())
		}
	}
	if !strings.Contains(log.String(), "executable: ./nomad-loom\n") {
		t.Errorf("missing executable path\n%s", log.String())
	}
	if !strings.Contains(log.String(), "artifact: ./nomad-loom (web bundle revision ") {
		t.Errorf("missing artifact report\n%s", log.String())
	}
	calls, err := os.ReadFile(filepath.Join("web", "calls"))
	if err != nil || string(calls) != "ci --include=dev\nrun check\nrun integration\nrun browser\n" {
		t.Errorf("aggregate repeated frontend build: %q, %v", calls, err)
	}
	if manifest := readBundleManifest(t); manifest.Format != webFormat || manifest.Commit == "" || len(manifest.Files) == 0 {
		t.Errorf("unexpected aggregate manifest: %+v", manifest)
	}
}

func TestBrowserProfileFailure(t *testing.T) {
	profileFixture(t)
	t.Setenv("FIXTURE_FAILURE", "browser-exit")
	var log, table strings.Builder
	err := run(t.Context(), []string{"verify", "all"}, &log, &table)
	if err == nil || !strings.HasSuffix(log.String(), "FAIL verify all\n") || !strings.Contains(err.Error(), "verify browser:") ||
		!strings.Contains(log.String(), "PASS build\n") || !strings.Contains(log.String(), "PASS go build\n") ||
		!strings.Contains(log.String(), "RUN npm run browser\n") || table.String() == "" {
		t.Fatalf("%v\n%s%s", err, log.String(), table.String())
	}
	if manifest := readBundleManifest(t); manifest.Format != webFormat || manifest.Commit == "" || len(manifest.Files) == 0 {
		t.Errorf("unexpected aggregate manifest: %+v", manifest)
	}
}

func TestFullVerificationRace(t *testing.T) {
	profileFixture(t)
	write(t, "race_test.go", `//go:build race

package main

import "testing"

func TestRaceOnly(t *testing.T) { t.Fatal("race-only failure") }
`)
	for _, mode := range []string{"verify go --quick", "coverage go", "verify all"} {
		t.Run(mode, func(t *testing.T) {
			var log, table strings.Builder
			err := run(t.Context(), strings.Fields(mode), &log, &table)
			if mode != "verify all" {
				if err != nil || !strings.HasSuffix(log.String(), "PASS "+mode+"\n") {
					t.Fatalf("%v\n%s", err, log.String())
				}
				return
			}
			if err == nil ||
				!strings.Contains(err.Error(), "race:") ||
				!strings.Contains(log.String(), "race-only failure") ||
				!strings.Contains(log.String(), "PASS coverage\n") ||
				!strings.HasSuffix(log.String(), "FAIL verify all\n") ||
				table.Len() != 0 {
				t.Fatalf("%v\n%s%s", err, log.String(), table.String())
			}
		})
	}
}
