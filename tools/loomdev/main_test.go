//go:build unix

package main

import (
	"context"
	"errors"
	"fmt"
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
		success      bool
	}{
		{"quick", good, []string{"verify", "quick"}, "SKIP fixture TestParent/skip", true},
		{"format", good + "\n", []string{"verify", "quick"}, "fixture_test.go", false},
		{"vet", good + "\nfunc TestVet(t *testing.T) { t.Errorf(\"%d\", \"s\") }\n", []string{"verify", "quick"}, "vet:", false},
		{"literal", good, []string{"test", ".", "TestParent/a;$(false).*"}, "2 passed", true},
		{"file", good, []string{"test", "./fixture_test.go", "TestParent"}, "package directory", false},
		{"missing test", good, []string{"test", ".", "TestMissing"}, "no match", false},
		{"missing child", good, []string{"test", ".", "TestParent/missing"}, "no match", false},
		{"skip", good, []string{"test", ".", "TestParent/skip"}, "required test", false},
		{"assertion", good + "\nfunc TestBad(t *testing.T) { t.Fatal(\"broken assertion\") }\n", []string{"test", ".", "TestBad"}, "broken assertion", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			write(t, "fixture_test.go", tc.source)
			var log strings.Builder
			err := run(t.Context(), tc.args, &log, io.Discard)
			if (err == nil) != tc.success || !strings.Contains(log.String()+fmt.Sprint(err), tc.want) {
				t.Errorf("want success=%t and %q, got %v\n%s", tc.success, tc.want, err, log.String())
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
		if err := run(t.Context(), []string{"doctor"}, io.Discard, io.Discard); err == nil || !strings.Contains(err.Error(), "install go") {
			t.Fatal(err)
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
		if err := run(t.Context(), args, io.Discard, io.Discard); err == nil || strings.Contains(err.Error(), "repository root") {
			t.Error(args)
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
	if err := results(strings.NewReader(start+pass+done), []string{"p", "missing"}, "", io.Discard, false); err == nil || !strings.Contains(err.Error(), "missing") {
		t.Fatal(err)
	}
	for _, stream := range []string{"", start + "{", start + pass, start + done, pass + done, start + pass + done + "garbage", start + pass + done + done} {
		if err := results(strings.NewReader(stream), []string{"p"}, "TestA", io.Discard, false); err == nil {
			t.Errorf("accepted %q", stream)
		}
	}
}
