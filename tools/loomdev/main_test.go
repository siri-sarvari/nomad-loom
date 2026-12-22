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
	"time"
)

func write(t *testing.T, name, content string) {
	t.Helper()
	if err := os.WriteFile(name, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
}

func commitFixture(t *testing.T) string {
	t.Helper()
	for _, args := range [][]string{
		{"init", "-q"},
		{"add", "-A"},
		{"-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "fixture"},
	} {
		if out, err := exec.Command("git", args...).CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v: %s", args, err, out)
		}
	}
	out, err := exec.Command("git", "rev-parse", "HEAD").Output()
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSpace(string(out))
}

func fixtureModule(t *testing.T) {
	t.Helper()
	t.Chdir(t.TempDir())
	write(t, "go.mod", "module fixture\n\ngo 1.27.0\n")
}

func checkWorkspace(t *testing.T) {
	t.Helper()
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	files := map[string]string{"coverage.out": "existing report", "nomad-loom.hcl": "existing settings"}
	for name, content := range files {
		write(t, name, content)
	}
	t.Cleanup(func() {
		for name, want := range files {
			if got, err := os.ReadFile(name); err != nil || string(got) != want {
				t.Errorf("%s changed: %q, %v", name, got, err)
			}
		}
		if entries, err := os.ReadDir(tmp); err != nil || len(entries) != 0 {
			t.Errorf("temporary files: %v, %v", entries, err)
		}
	})
}

func TestWorkflows(t *testing.T) {
	fixtureModule(t)
	t.Setenv("GOFLAGS", "-run=Nothing")
	const good = `package fixture

import "testing"

func TestParent(t *testing.T) {
	t.Run("a;$(false).*", func(t *testing.T) {})
	t.Run("skip", func(t *testing.T) { t.Skip("optional") })
}
`
	if err := os.Mkdir("empty", 0700); err != nil {
		t.Fatal(err)
	}
	write(t, "empty/empty.go", "package empty\n")
	for _, tc := range []struct {
		name, source string
		args         []string
		want         string
		verdict      string
	}{
		{"quick", good, []string{"verify", "go", "--quick"}, "SKIP fixture TestParent/skip", "PASS verify go --quick"},
		{"format", good + "\n", []string{"verify", "go", "--quick"}, "fixture_test.go", "FAIL verify go --quick"},
		{"vet", good + "\nfunc TestVet(t *testing.T) { t.Errorf(\"%d\", \"s\") }\n", []string{"verify", "go", "--quick"}, "vet:", "FAIL verify go --quick"},
		{"literal", good, []string{"test", "go", ".", "TestParent/a;$(false).*"}, "1 package, 2 passed", "PASS test go"},
		{"file", good, []string{"test", "go", "./fixture_test.go", "TestParent"}, "package directory", "FAIL test go"},
		{"missing test", good, []string{"test", "go", ".", "TestMissing"}, "no match", "FAIL test go"},
		{"missing child", good, []string{"test", "go", ".", "TestParent/missing"}, "no match", "FAIL test go"},
		{"skip", good, []string{"test", "go", ".", "TestParent/skip"}, "required test", "FAIL test go"},
		{"coverage failure", good + "\nfunc TestBad(t *testing.T) { t.Fatal(\"broken assertion\") }\n", []string{"coverage", "go"}, "broken assertion", "FAIL coverage go"},
		{"assertion", good + "\nfunc TestBad(t *testing.T) { t.Fatal(\"broken assertion\") }\n", []string{"test", "go", ".", "TestBad"}, "broken assertion", "FAIL test go"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			checkWorkspace(t)
			write(t, "fixture_test.go", tc.source)
			var log, summary strings.Builder
			err := run(t.Context(), tc.args, &log, &summary)
			if (err == nil) != strings.HasPrefix(tc.verdict, "PASS") || !strings.Contains(log.String(), tc.want) || !strings.HasSuffix(log.String(), tc.verdict+"\n") {
				t.Errorf("want %q and %q, got %v\n%s", tc.want, tc.verdict, err, log.String())
			}
			if summary.Len() != 0 {
				t.Errorf("unexpected stdout: %q", summary.String())
			}
			if got, err := os.ReadFile("fixture_test.go"); err != nil || string(got) != tc.source {
				t.Errorf("test source changed: %q, %v", got, err)
			}
		})
	}
}

func TestSetup(t *testing.T) {
	fixtureModule(t)
	t.Run("missing tool", func(t *testing.T) {
		t.Setenv("PATH", t.TempDir())
		for _, args := range [][]string{{"doctor"}, {"verify", "all"}} {
			var log strings.Builder
			err := run(t.Context(), args, &log, io.Discard)
			if err == nil || !strings.Contains(log.String(), "install go") || !strings.HasSuffix(log.String(), "FAIL "+strings.Join(args, " ")+"\n") {
				t.Errorf("missing setup diagnostic or verdict: %v\n%s", err, log.String())
			}
		}
	})
	t.Run("blocked cache", func(t *testing.T) {
		file := filepath.Join(t.TempDir(), "file")
		write(t, file, "")
		t.Setenv("GOCACHE", file)
		if err := run(t.Context(), []string{"doctor"}, io.Discard, io.Discard); err == nil || !strings.Contains(err.Error(), "GOCACHE") {
			t.Fatal(err)
		}
	})
	t.Run("missing module cache", func(t *testing.T) {
		t.Setenv("GOMODCACHE", filepath.Join(t.TempDir(), "absent"))
		if err := run(t.Context(), []string{"doctor"}, io.Discard, io.Discard); err == nil || !strings.Contains(err.Error(), "GOMODCACHE") {
			t.Fatal(err)
		}
	})
	t.Run("incompatible Go version", func(t *testing.T) {
		t.Chdir(t.TempDir())
		write(t, "go.mod", "module fixture\n\ngo 1.999.0\n")
		var log strings.Builder
		if err := run(t.Context(), []string{"doctor"}, &log, io.Discard); err == nil || !strings.Contains(log.String(), "1.999.0") || !strings.HasSuffix(log.String(), "FAIL doctor\n") {
			t.Fatalf("%v\n%s", err, log.String())
		}
	})
	t.Run("missing dependency", func(t *testing.T) {
		t.Setenv("CGO_ENABLED", "1")
		write(t, "fixture.go", "package fixture\nimport _ \"example.invalid/missing\"\n")
		var log strings.Builder
		err := run(t.Context(), []string{"doctor"}, &log, io.Discard)
		if err == nil || !strings.Contains(log.String(), "RUN offline dependencies\n") || !strings.Contains(log.String(), "run go mod download") || !strings.HasSuffix(log.String(), "FAIL doctor\n") {
			t.Errorf("unexpected dependency diagnostic: %v\n%s", err, log.String())
		}
	})
	t.Run("race disabled", func(t *testing.T) {
		t.Setenv("CGO_ENABLED", "0")
		if err := run(t.Context(), []string{"doctor"}, io.Discard, io.Discard); err == nil || !strings.Contains(err.Error(), "enable cgo") {
			t.Fatal(err)
		}
	})
}

func TestExitStatus124(t *testing.T) {
	r := runner{t.Context(), t.TempDir(), io.Discard}
	err := r.command(io.Discard, "sh", "-c", "exit 124")
	var exit *exec.ExitError
	if !errors.As(err, &exit) || exit.ExitCode() != 124 || errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
}

func TestDeadlineStopsDescendants(t *testing.T) {
	// A surviving descendant would keep its copy of stdout open.
	reader, writer, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	defer writer.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 500*time.Millisecond)
	defer cancel()
	r := runner{ctx, t.TempDir(), io.Discard}
	if err := r.command(writer, "sh", "-c", "sleep 10 & echo started; wait"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if err := reader.SetReadDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatal(err)
	}
	data, err := io.ReadAll(reader)
	if err != nil || string(data) != "started\n" {
		t.Fatalf("expected startup and EOF after cancellation, got %q, %v", data, err)
	}
}

func TestInvalidSelection(t *testing.T) {
	for _, target := range []string{"", "Test.*", "TestA//x", "TestA/"} {
		if err := validate(".", target); err == nil {
			t.Errorf("accepted target %q", target)
		}
	}
	for _, pkg := range []string{"./...", "-v", "../other"} {
		if err := validate(pkg, "TestA"); err == nil {
			t.Errorf("accepted package %q", pkg)
		}
	}
}

func TestInvalidArguments(t *testing.T) {
	fixtureModule(t)
	for _, tc := range []struct {
		args    []string
		verdict string
	}{
		{[]string{"test", "go", ".", "TestA", "TestB"}, "FAIL loomdev"},
		{[]string{"test", "go", ".", "Test.*"}, "FAIL test go"},
		{[]string{"test", ".", "TestA"}, "FAIL loomdev"},
		{[]string{"build", "extra"}, "FAIL loomdev"},
		{[]string{"verify", "coverage"}, "FAIL loomdev"},
		{[]string{"verify", "docs", "--quick"}, "FAIL loomdev"},
		{[]string{"verify", "unknown"}, "FAIL loomdev"},
	} {
		var log strings.Builder
		if err := run(t.Context(), tc.args, &log, io.Discard); err == nil || !strings.HasSuffix(log.String(), tc.verdict+"\n") {
			t.Error(tc.args, log.String())
		}
	}
}

func TestIncompleteEvents(t *testing.T) {
	const start = `{"Action":"start","Package":"p"}
{"Action":"run","Package":"p","Test":"TestA"}
`
	const pass = `{"Action":"pass","Package":"p","Test":"TestA"}
`
	const done = `{"Action":"pass","Package":"p"}
`
	const skip = `{"Action":"skip","Package":"p","Test":"TestA"}
`
	const fail = `{"Action":"fail","Package":"p","Test":"TestA"}
`
	t.Run("missing package", func(t *testing.T) {
		expected := []packageInfo{{ImportPath: "p"}, {ImportPath: "missing"}}
		if err := results(strings.NewReader(start+pass+done), expected, "", io.Discard, false); err == nil || !strings.Contains(err.Error(), "missing") {
			t.Fatal(err)
		}
	})
	for _, tc := range []struct{ name, stream, category string }{
		{"empty", "", "incomplete"},
		{"malformed JSON", start + "{", "malformed"},
		{"missing package completion", start + pass, "incomplete"},
		{"missing test completion", start + done, "incomplete"},
		{"missing start", pass + done, "invalid"},
		{"trailing garbage", start + pass + done + "garbage", "malformed"},
		{"duplicate package completion", start + pass + done + done, ""},
		{"duplicate test completion", start + pass + pass + done, ""},
		{"skip after pass", start + pass + skip + done, ""},
		{"package passed after failed test", start + fail + done, "test failures"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := results(strings.NewReader(tc.stream), []packageInfo{{ImportPath: "p"}}, "TestA", io.Discard, false)
			if err == nil || (tc.category != "" && !strings.Contains(err.Error(), tc.category)) {
				t.Fatalf("expected failure (category %q), got %v", tc.category, err)
			}
		})
	}
}

func TestInterleavedEvents(t *testing.T) {
	const stream = `{"Action":"start","Package":"a"}
{"Action":"run","Package":"a","Test":"TestA"}
{"Action":"pause","Package":"a","Test":"TestA"}
{"Action":"start","Package":"b"}
{"Action":"run","Package":"b","Test":"TestA"}
{"Action":"cont","Package":"a","Test":"TestA"}
{"Action":"skip","Package":"b","Test":"TestA"}
{"Action":"pass","Package":"b"}
{"Action":"pass","Package":"a","Test":"TestA"}
{"Action":"pass","Package":"a"}
`
	expected := []packageInfo{{ImportPath: "a"}, {ImportPath: "b"}}
	var log strings.Builder
	if err := results(strings.NewReader(stream), expected, "", &log, false); err != nil || !strings.Contains(log.String(), "2 packages, 1 passed, 1 skipped, 0 failed") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	skipped := strings.Replace(stream, `"pass","Package":"a","Test"`, `"skip","Package":"a","Test"`, 1)
	if err := results(strings.NewReader(skipped), expected, "", io.Discard, false); err == nil || !strings.Contains(err.Error(), "all tests skipped") {
		t.Fatal(err)
	}
}
