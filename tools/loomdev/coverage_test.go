//go:build unix

package main

import (
	"io"
	"os"
	"strings"
	"testing"
)

func TestVerifyCoverage(t *testing.T) {
	t.Chdir(t.TempDir())
	t.Setenv("CGO_ENABLED", "0")
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	write(t, "go.mod", "module fixture\n\ngo 1.27.0\n")
	write(t, "coverage.out", "existing report")
	for _, dir := range []string{"child", "tools/dev"} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	// Two suites cover different functions in a package without its own tests.
	write(t, "child/child.go", `package child
func A() int {return 1}
func B() int {return 2}
func C() int {return 3}
`)
	write(t, "root.go", `package fixture
import "fixture/child"
func Run() int {return child.A()}
`)
	write(t, "root_test.go", `package fixture
import "testing"
func TestRoot(t *testing.T) {Run()}
`)
	write(t, "tools/dev/dev.go", `package dev
func Unused() int {x:=1; return x}
`)
	write(t, "tools/dev/dev_test.go", `package dev
import ("testing"; "fixture/child")
func TestChild(t *testing.T) {child.B()}
`)
	var log, table strings.Builder
	err := run(t.Context(), []string{"verify", "coverage"}, &log, &table)
	if err != nil || !strings.HasSuffix(log.String(), "PASS verify coverage\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	const want = "| Go package | Statement coverage |\n" +
		"| --- | ---: |\n" +
		"| `fixture` | 100.0% |\n" +
		"| `fixture/child` | 66.7% |\n" +
		"| `fixture/tools/dev` | 0.0% |\n" +
		"| **Total** | 50.0% |\n" +
		"| **Product** | 75.0% |\n"
	if table.String() != want {
		t.Errorf("want:\n%sgot:\n%s", want, table.String())
	}
	if data, err := os.ReadFile("coverage.out"); err != nil || string(data) != "existing report" {
		t.Errorf("existing report changed: %q, %v", data, err)
	}
	if files, err := os.ReadDir(tmp); err != nil || len(files) > 0 {
		t.Errorf("temporary files: %v, %v", files, err)
	}
}

func TestInvalidCoverageProfile(t *testing.T) {
	t.Chdir(t.TempDir())
	write(t, "go.mod", "module fixture\n\ngo 1.27.0\n")
	write(t, "root.go", "package fixture\n")
	r := runner{t.Context(), t.TempDir(), io.Discard}
	for _, profile := range []string{"", "mode: set\n", "mode: invalid\nfixture/root.go:1.1,1.2 1 1\n", "mode: set\nfixture/root.go:broken\n"} {
		if profile != "" {
			write(t, "profile", profile)
		}
		var table strings.Builder
		if err := r.coverageSummary("profile", &table); err == nil || table.Len() != 0 {
			t.Errorf("profile %q: err=%v, output=%q", profile, err, table.String())
		}
	}
}

func TestMissingCoverageTotal(t *testing.T) {
	for _, output := range []string{"", "fixture/root.go:1: Run 100.0%\n", "total: (statements) ???\n"} {
		if _, err := statementTotal(output); err == nil {
			t.Errorf("accepted incomplete cover output %q", output)
		}
	}
}
