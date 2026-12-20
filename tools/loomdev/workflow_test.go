//go:build unix

package main

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func passingModule(t *testing.T) {
	t.Helper()
	t.Chdir(t.TempDir())
	write(t, "go.mod", "module fixture\n\ngo 1.27.0\n")
	write(t, "fixture.go", "package fixture\n\nfunc Value() int { return 1 }\n")
	write(t, "fixture_test.go", `package fixture

import "testing"

func TestValue(t *testing.T) { Value() }
`)
}

func TestExecutable(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "loomdev")
	var log strings.Builder
	r := runner{t.Context(), dir, &log}
	if err := r.command(io.Discard, "go", "build", "-o", bin, "."); err != nil {
		t.Fatalf("%v\n%s", err, log.String())
	}
	passingModule(t)
	log.Reset()
	if err := r.command(io.Discard, bin, "test", ".", "TestValue"); err != nil || !strings.HasSuffix(log.String(), "PASS test\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}

	write(t, "fixture.go", "package fixture\n\nfunc Value() int { return undefinedName }\n")
	log.Reset()
	err := r.command(io.Discard, bin, "verify", "quick")
	var exit *exec.ExitError
	if !errors.As(err, &exit) || exit.ExitCode() != 1 || !strings.Contains(log.String(), "undefinedName") || !strings.Contains(log.String(), "build:") || !strings.HasSuffix(log.String(), "FAIL verify quick\n") {
		t.Fatalf("expected build failure and exit 1, got %v\n%s", err, log.String())
	}
}

func TestSilentPackage(t *testing.T) {
	passingModule(t)
	if err := os.Mkdir("child", 0700); err != nil {
		t.Fatal(err)
	}
	write(t, "child/child.go", "package child\n")
	write(t, "child/helper_test.go", `package child

import "testing"

func TestMain(m *testing.M) {}
func Testhelper()           {}
`)
	write(t, "child/excluded_test.go", "//go:build ignore\n\npackage child\n\nimport \"testing\"\n\nfunc TestExcluded(t *testing.T) {}\n")
	var log strings.Builder
	if err := run(t.Context(), []string{"verify", "quick"}, &log, io.Discard); err != nil {
		t.Fatalf("helper-only package: %v\n%s", err, log.String())
	}
	write(t, "child/child_test.go", `package child_test

import "testing"

func TestMustFail(t *testing.T) { t.Fatal("should fail") }
`)
	log.Reset()
	err := run(t.Context(), []string{"verify", "quick"}, &log, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "fixture/child") || !strings.Contains(err.Error(), "TestMustFail") || !strings.HasSuffix(log.String(), "FAIL verify quick\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}
}

type cancelOnCoverage struct {
	log    strings.Builder
	cancel context.CancelFunc
}

func (w *cancelOnCoverage) Write(p []byte) (int, error) {
	n, err := w.log.Write(p)
	if strings.Contains(w.log.String(), "PASS coverage\n") {
		w.cancel()
	}
	return n, err
}

func TestCoverageFailures(t *testing.T) {
	passingModule(t)
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	write(t, "coverage.out", "existing report")
	write(t, "nomad-loom.hcl", "existing settings")
	args := []string{"verify", "coverage"}
	t.Run("cancel before summary", func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		log := &cancelOnCoverage{cancel: cancel}
		var out strings.Builder
		err := run(ctx, args, log, &out)
		if !errors.Is(err, context.Canceled) || out.Len() != 0 || !strings.HasSuffix(log.log.String(), "FAIL verify coverage\n") {
			t.Fatalf("%v\n%s", err, log.log.String())
		}
	})
	t.Run("report write", func(t *testing.T) {
		file, err := os.Open("coverage.out")
		if err != nil {
			t.Fatal(err)
		}
		defer file.Close()
		var log strings.Builder
		err = run(t.Context(), args, &log, file)
		var pathErr *os.PathError
		if !errors.As(err, &pathErr) || pathErr.Op != "write" || !strings.Contains(err.Error(), "coverage summary") || !strings.Contains(log.String(), "PASS coverage\n") || !strings.HasSuffix(log.String(), "FAIL verify coverage\n") {
			t.Fatalf("%v\n%s", err, log.String())
		}
	})
	for name, want := range map[string]string{"coverage.out": "existing report", "nomad-loom.hcl": "existing settings"} {
		if got, err := os.ReadFile(name); err != nil || string(got) != want {
			t.Errorf("%s changed: %q, %v", name, got, err)
		}
	}
	if entries, err := os.ReadDir(tmp); err != nil || len(entries) != 0 {
		t.Errorf("temporary files: %v, %v", entries, err)
	}
}

func TestSilentDeclarations(t *testing.T) {
	dir := t.TempDir()
	pkg := packageInfo{ImportPath: "fixture", Dir: dir, TestGoFiles: []string{"fixture_test.go"}}
	for _, tc := range []struct {
		name, decl string
		runnable   bool
	}{
		{"benchmark", "func BenchmarkA(b *testing.B) {}", false},
		{"method", "func (s suite) TestMethod(t *testing.T) {}", false},
		{"example without output", "func Example() {}", false},
		{"example with empty output", "func Example() {\n// Output:\n}", true},
		{"ordinary TestMain", "func TestMain(t *testing.T) {}", true},
		{"fuzz seeds", "func FuzzInput(f *testing.F) {}", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			write(t, filepath.Join(dir, "fixture_test.go"), "package fixture\n"+tc.decl+"\n")
			err := pkg.checkSilent()
			if (err != nil) != tc.runnable {
				t.Fatalf("runnable=%t, got %v", tc.runnable, err)
			}
		})
	}
}
