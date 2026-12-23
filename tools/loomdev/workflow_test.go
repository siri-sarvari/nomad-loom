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
	fixtureModule(t)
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
	if err := r.command(io.Discard, bin, "test", "go", ".", "TestValue"); err != nil ||
		!strings.HasSuffix(log.String(), "PASS test go\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}

	write(t, "fixture.go", "package fixture\n\nfunc Value() int { return undefinedName }\n")
	log.Reset()
	err := r.command(io.Discard, bin, "verify", "go", "--quick")
	var exit *exec.ExitError
	if !errors.As(err, &exit) ||
		exit.ExitCode() != 1 ||
		!strings.Contains(log.String(), "undefinedName") ||
		!strings.Contains(log.String(), "build:") ||
		!strings.HasSuffix(log.String(), "FAIL verify go --quick\n") {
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
	if err := run(t.Context(), []string{"verify", "go", "--quick"}, &log, io.Discard); err != nil {
		t.Fatalf("helper-only package: %v\n%s", err, log.String())
	}
	write(t, "child/child_test.go", `package child_test

import "testing"

func TestMustFail(t *testing.T) { t.Fatal("should fail") }
`)
	log.Reset()
	err := run(t.Context(), []string{"verify", "go", "--quick"}, &log, io.Discard)
	if err == nil ||
		!strings.Contains(err.Error(), "fixture/child") ||
		!strings.Contains(err.Error(), "TestMustFail") ||
		!strings.HasSuffix(log.String(), "FAIL verify go --quick\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}
}

type cancelOnCoverage struct {
	strings.Builder
	cancel context.CancelFunc
}

func (w *cancelOnCoverage) Write(p []byte) (int, error) {
	n, err := w.Builder.Write(p)
	if strings.Contains(w.String(), "PASS coverage\n") {
		w.cancel()
	}
	return n, err
}

func TestCoverageFailures(t *testing.T) {
	passingModule(t)
	args := []string{"coverage", "go"}
	t.Run("cancel before summary", func(t *testing.T) {
		checkWorkspace(t)
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		log := &cancelOnCoverage{cancel: cancel}
		var out strings.Builder
		err := run(ctx, args, log, &out)
		if !errors.Is(err, context.Canceled) || out.Len() != 0 || !strings.HasSuffix(log.String(), "FAIL coverage go\n") {
			t.Fatalf("%v\n%s", err, log.String())
		}
	})
	t.Run("report write", func(t *testing.T) {
		checkWorkspace(t)
		file, err := os.Open("coverage.out")
		if err != nil {
			t.Fatal(err)
		}
		defer file.Close()
		var log strings.Builder
		err = run(t.Context(), args, &log, file)
		var pathErr *os.PathError
		if !errors.As(err, &pathErr) ||
			pathErr.Op != "write" ||
			!strings.Contains(err.Error(), "coverage summary") ||
			!strings.Contains(log.String(), "PASS coverage\n") ||
			!strings.HasSuffix(log.String(), "FAIL coverage go\n") {
			t.Fatalf("%v\n%s", err, log.String())
		}
	})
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

func executableModule(t *testing.T) {
	t.Helper()
	fixtureModule(t)
	write(t, "fixture.go", `package main

func Value() int { return 1 }

func main() {}
`)
	write(t, "fixture_test.go", `package main

import "testing"

func TestValue(t *testing.T) {
	if Value() != 1 {
		t.Fatal("unexpected value")
	}
}
`)
}

func profileFixture(t *testing.T) {
	t.Helper()
	executableModule(t)
	isolateGit(t)
	trackDocs(t)
	fakeWeb(t)
	write(t, "web/fixture.go", "package web\n")
	write(t, "web/fixture_test.go", "//go:build embedded\n\npackage web\n\nimport \"testing\"\n\nfunc TestFixture(t *testing.T) {}\n")
	fakeBrowserReport(t, makePlaywrightReport(t, validProjects(), validSpecs(), 4, 0, 0, 0))
	commitFixture(t)
}

func TestQuickProfile(t *testing.T) {
	for _, tc := range []struct{ name, failure, want string }{
		{"success", "", "PASS verify quick"},
		{"missing suite", "missing-check:quick", "missing Vitest"},
		{"broken link", "", "missing.md"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			profileFixture(t)
			t.Setenv("FIXTURE_FAILURE", tc.failure)
			if tc.name == "broken link" {
				write(t, guide, "[broken](missing.md)")
			}
			var log, table strings.Builder
			err := run(t.Context(), []string{"verify", "quick"}, &log, &table)
			if (err == nil) != (tc.name == "success") || !strings.Contains(log.String(), tc.want) || table.Len() != 0 {
				t.Fatalf("%v\n%s", err, log.String())
			}
			if err == nil {
				for _, scope := range []string{"go --quick", "web --quick", "docs"} {
					if strings.Count(log.String(), "PASS verify "+scope+"\n") != 1 {
						t.Fatal(log.String())
					}
				}
				if strings.Contains(log.String(), "RUN go build\n") || strings.Contains(log.String(), "RUN npm ci\n") || strings.Contains(log.String(), "RUN npm run build\n") {
					t.Errorf("quick verification built the executable: %s", log.String())
				}
				if _, err := os.Stat(filepath.Join("web", "dist")); !os.IsNotExist(err) {
					t.Errorf("quick web verification bundled assets: %v", err)
				}
			} else if !strings.HasSuffix(log.String(), "FAIL verify quick\n") {
				t.Fatal(log.String())
			}
		})
	}
}

func TestHelp(t *testing.T) {
	var out strings.Builder
	if err := run(t.Context(), []string{"--help"}, io.Discard, &out); err != nil {
		t.Fatal(err)
	}
	for _, cmd := range []string{"doctor", "verify quick", "verify all", "verify go [--quick]", "verify web [--quick]", "verify browser [--reuse]", "verify docs", "build", "test go PACKAGE TEST", "test web FILE TITLE", "coverage go"} {
		if !strings.Contains(out.String(), cmd) {
			t.Errorf("missing %s in %s", cmd, out.String())
		}
	}
}

func TestDoctorRequiresCommit(t *testing.T) {
	passingModule(t)
	isolateGit(t)
	trackDocs(t)
	fakeWeb(t)
	t.Setenv("CGO_ENABLED", "0")
	var log strings.Builder
	err := run(t.Context(), []string{"doctor"}, &log, io.Discard)
	if err == nil || !strings.Contains(log.String(), "FAIL doctor build\n") || !strings.Contains(log.String(), "PASS doctor docs\n") || !strings.Contains(err.Error(), "Git checkout with a commit") {
		t.Fatalf("%v\n%s", err, log.String())
	}
}

func TestDoctorBlockedTemp(t *testing.T) {
	profileFixture(t)
	dir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("TMPDIR", filepath.Join(dir, "go.mod"))
	var log strings.Builder
	if err := run(t.Context(), []string{"doctor"}, &log, io.Discard); err == nil {
		t.Fatal(log.String())
	}
	for _, want := range []string{"temporary directory", "FAIL doctor go", "FAIL doctor web", "PASS doctor docs", "FAIL doctor build", "FAIL doctor\n"} {
		if !strings.Contains(log.String(), want) {
			t.Errorf("missing %q in %s", want, log.String())
		}
	}
}
