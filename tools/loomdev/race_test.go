//go:build unix && race

package main

import (
	"io"
	"path/filepath"
	"strings"
	"testing"
)

// Run these integrations in the race suite so quick needs no C compiler.
func TestDoctorCompiler(t *testing.T) {
	profileFixture(t)
	var log strings.Builder
	if err := run(t.Context(), []string{"doctor"}, &log, io.Discard); err != nil ||
		!strings.Contains(log.String(), "PASS offline dependencies\n") ||
		!strings.Contains(log.String(), "PASS race build\n") || !strings.HasSuffix(log.String(), "PASS doctor\n") {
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
	for _, stage := range []string{"formatting", "build", "vet", "coverage", "race", "verify go", "verify web", "verify docs"} {
		if !strings.Contains(log.String(), "PASS "+stage+"\n") {
			t.Errorf("missing %s\n%s", stage, log.String())
		}
	}
	write(t, "race_test.go", `//go:build race

package fixture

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
