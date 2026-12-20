//go:build unix

package main

import (
	"context"
	"errors"
	"io"
	"os"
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

func TestWorkflows(t *testing.T) {
	t.Chdir(t.TempDir())
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	t.Setenv("GOFLAGS", "-run=Nothing")
	const good = `package fixture

import "testing"

func TestParent(t *testing.T) {
	t.Run("a;$(false).*", func(t *testing.T) {})
	t.Run("skip", func(t *testing.T) { t.Skip("optional") })
}
`
	write(t, "go.mod", "module fixture\n\ngo 1.27.0\n")
	write(t, "coverage.out", "existing report")
	write(t, "nomad-loom.hcl", "existing settings")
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
		{"quick", good, []string{"verify", "quick"}, "SKIP fixture TestParent/skip", "PASS verify quick"},
		{"format", good + "\n", []string{"verify", "quick"}, "fixture_test.go", "FAIL verify quick"},
		{"vet", good + "\nfunc TestVet(t *testing.T) { t.Errorf(\"%d\", \"s\") }\n", []string{"verify", "quick"}, "vet:", "FAIL verify quick"},
		{"literal", good, []string{"test", ".", "TestParent/a;$(false).*"}, "1 package, 2 passed", "PASS test"},
		{"file", good, []string{"test", "./fixture_test.go", "TestParent"}, "package directory", "FAIL test"},
		{"missing test", good, []string{"test", ".", "TestMissing"}, "no match", "FAIL test"},
		{"missing child", good, []string{"test", ".", "TestParent/missing"}, "no match", "FAIL test"},
		{"skip", good, []string{"test", ".", "TestParent/skip"}, "required test", "FAIL test"},
		{"coverage failure", good + "\nfunc TestBad(t *testing.T) { t.Fatal(\"broken assertion\") }\n", []string{"verify", "coverage"}, "broken assertion", "FAIL verify coverage"},
		{"assertion", good + "\nfunc TestBad(t *testing.T) { t.Fatal(\"broken assertion\") }\n", []string{"test", ".", "TestBad"}, "broken assertion", "FAIL test"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			write(t, "fixture_test.go", tc.source)
			var log, summary strings.Builder
			err := run(t.Context(), tc.args, &log, &summary)
			if (err == nil) != strings.HasPrefix(tc.verdict, "PASS") || !strings.Contains(log.String(), tc.want) || !strings.HasSuffix(log.String(), tc.verdict+"\n") {
				t.Errorf("want %q and %q, got %v\n%s", tc.want, tc.verdict, err, log.String())
			}
			if summary.Len() != 0 {
				t.Errorf("unexpected stdout: %q", summary.String())
			}
			for name, want := range map[string]string{"fixture_test.go": tc.source, "coverage.out": "existing report", "nomad-loom.hcl": "existing settings"} {
				if got, err := os.ReadFile(name); err != nil || string(got) != want {
					t.Errorf("%s changed: %q, %v", name, got, err)
				}
			}
			if entries, err := os.ReadDir(tmp); err != nil || len(entries) != 0 {
				t.Errorf("temporary files: %v, %v", entries, err)
			}
		})
	}
}

func TestSetup(t *testing.T) {
	t.Chdir(t.TempDir())
	write(t, "go.mod", "module fixture\n")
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

func TestDeadline(t *testing.T) {
	r := runner{t.Context(), t.TempDir(), io.Discard}
	if err := r.command(io.Discard, "sh", "-c", "exit 124"); err == nil || !strings.Contains(err.Error(), "exit status 124") || errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
	// A surviving descendant would keep its copy of stdout open.
	reader, writer, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	defer writer.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 500*time.Millisecond)
	defer cancel()
	r.ctx = ctx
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
	for _, args := range [][]string{{"test", ".", ""}, {"test", ".", "Test.*"}, {"test", ".", "TestA//x"}, {"test", ".", "TestA/"}, {"test", "./...", "TestA"}, {"test", "-v", "TestA"}, {"test", "../other", "TestA"}, {"test", ".", "TestA", "TestB"}} {
		var log strings.Builder
		if err := run(t.Context(), args, &log, io.Discard); err == nil || strings.Contains(err.Error(), "repository root") || !strings.HasSuffix(log.String(), "FAIL test\n") {
			t.Error(args, log.String())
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
	if err := results(strings.NewReader(start+pass+done), []packageInfo{{ImportPath: "p"}, {ImportPath: "missing"}}, "", io.Discard, false); err == nil || !strings.Contains(err.Error(), "missing") {
		t.Fatal(err)
	}
	for _, stream := range []string{"", start + "{", start + pass, start + done, pass + done, start + pass + done + "garbage", start + pass + done + done, start + pass + pass + done, start + pass + strings.Replace(pass, "pass", "skip", 1) + done, start + strings.Replace(pass, "pass", "fail", 1) + done} {
		if err := results(strings.NewReader(stream), []packageInfo{{ImportPath: "p"}}, "TestA", io.Discard, false); err == nil {
			t.Errorf("accepted %q", stream)
		}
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
