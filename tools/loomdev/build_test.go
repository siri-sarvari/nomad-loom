//go:build unix

package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func buildFixture(t *testing.T) string {
	t.Helper()
	fixtureModule(t)
	write(t, ".gitignore", `/nomad-loom
/coverage.out
/nomad-loom.hcl
/web/calls
/web/build.pid
/web/src/api/schema.d.ts
dist/
node_modules/
`)
	write(t, "main.go", "package main\n\nfunc main() {}\n")
	isolateGit(t)
	fakeWeb(t)
	return commitFixture(t)
}

func seedStaleBundle(t *testing.T) {
	t.Helper()
	if err := os.MkdirAll(filepath.Join("web", "dist", "ui", "assets"), 0700); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join("web", "dist", "index.html"), `<script src="/ui/assets/old.js"></script>`)
	write(t, filepath.Join("web", "dist", "ui", "assets", "old.js"), "old")
	write(t, filepath.Join("web", "dist", "manifest.json"), `{"format":"stale"}`)
	write(t, "nomad-loom", "old binary")
}

func readBundleManifest(t *testing.T) bundleManifest {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("web", "dist", "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	var manifest bundleManifest
	if err := json.Unmarshal(data, &manifest); err != nil {
		t.Fatal(err)
	}
	return manifest
}

func fileDigest(t *testing.T, name string) string {
	t.Helper()
	data, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

func TestBuildSuccess(t *testing.T) {
	commit := buildFixture(t)
	var log, summary strings.Builder
	if err := run(t.Context(), []string{"build"}, &log, &summary); err != nil || !strings.HasSuffix(log.String(), "PASS build\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	if summary.Len() != 0 {
		t.Fatalf("unexpected stdout: %q", summary.String())
	}
	for _, want := range []string{"PASS npm ci\n", "PASS npm run build\n", "PASS web bundle\n", "PASS go build\n", "executable: ./nomad-loom\n"} {
		if !strings.Contains(log.String(), want) {
			t.Errorf("missing %q in %s", want, log.String())
		}
	}
	if strings.Contains(log.String(), "private fixture") {
		t.Fatalf("leaked child output: %s", log.String())
	}
	calls, err := os.ReadFile(filepath.Join("web", "calls"))
	if err != nil || string(calls) != "ci --include=dev\nrun build\n" {
		t.Fatalf("calls %q, %v", calls, err)
	}
	manifest := readBundleManifest(t)
	if manifest.Format != webFormat || manifest.Entry != webEntryName || manifest.Commit != commit || manifest.Dirty {
		t.Fatalf("unexpected manifest: %+v", manifest)
	}
	if len(manifest.Files) != 2 {
		t.Fatalf("unexpected files: %+v", manifest.Files)
	}
	for i, path := range []string{"index.html", "ui/assets/index-fixture.js"} {
		file := manifest.Files[i]
		if file.Path != path || file.SHA256 != fileDigest(t, filepath.Join("web", "dist", filepath.FromSlash(path))) {
			t.Errorf("file %d: %+v", i, file)
		}
	}
	info, err := os.Stat("nomad-loom")
	if err != nil || !info.Mode().IsRegular() || info.Mode()&0111 == 0 {
		t.Fatalf("missing executable: %v %v", info, err)
	}
	if out, err := exec.Command("./nomad-loom").CombinedOutput(); err != nil {
		t.Fatalf("run executable: %v: %s", err, out)
	}
	status, err := exec.Command("git", "status", "--porcelain").Output()
	if err != nil || len(status) != 0 {
		t.Fatalf("working tree changed: %q, %v", status, err)
	}
}

func TestBuildLocalChanges(t *testing.T) {
	commit := buildFixture(t)
	write(t, filepath.Join("web", "example.test.ts"), "changed\n")
	var log strings.Builder
	if err := run(t.Context(), []string{"build"}, &log, io.Discard); err != nil || !strings.HasSuffix(log.String(), "PASS build\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	manifest := readBundleManifest(t)
	if manifest.Commit != commit || !manifest.Dirty {
		t.Fatalf("local changes labeled clean: %+v", manifest)
	}
}

func TestBuildToolErrors(t *testing.T) {
	t.Run("missing tools", func(t *testing.T) {
		buildFixture(t)
		t.Setenv("PATH", t.TempDir())
		var log strings.Builder
		err := run(t.Context(), []string{"build"}, &log, io.Discard)
		for _, want := range []string{"install node v24.x", "install npm 11.x", "install go or check PATH", "FAIL build\n"} {
			if err == nil || !strings.Contains(err.Error(), want) && !strings.Contains(log.String(), want) {
				t.Errorf("missing %q: %v\n%s", want, err, log.String())
			}
		}
		if _, err := os.Stat("nomad-loom"); !os.IsNotExist(err) {
			t.Fatal("built executable despite tool errors")
		}
	})
	t.Run("unsupported node", func(t *testing.T) {
		buildFixture(t)
		t.Setenv("FIXTURE_NODE_VERSION", "v22.1.0")
		var log strings.Builder
		err := run(t.Context(), []string{"build"}, &log, io.Discard)
		if err == nil || !strings.Contains(err.Error(), "install node v24.x") || !strings.HasSuffix(log.String(), "FAIL build\n") {
			t.Fatalf("%v\n%s", err, log.String())
		}
		if _, err := os.Stat(filepath.Join("web", "calls")); !os.IsNotExist(err) {
			t.Fatal("ran npm despite unsupported node")
		}
	})
	t.Run("missing go", func(t *testing.T) {
		buildFixture(t)
		node, err := exec.LookPath("node")
		if err != nil {
			t.Fatal(err)
		}
		t.Setenv("PATH", filepath.Dir(node))
		var log strings.Builder
		err = run(t.Context(), []string{"build"}, &log, io.Discard)
		if err == nil || !strings.Contains(err.Error(), "install go or check PATH") || !strings.HasSuffix(log.String(), "FAIL build\n") {
			t.Fatalf("%v\n%s", err, log.String())
		}
	})
	t.Run("missing git", func(t *testing.T) {
		buildFixture(t)
		node, err := exec.LookPath("node")
		if err != nil {
			t.Fatal(err)
		}
		goBin, err := exec.LookPath("go")
		if err != nil {
			t.Fatal(err)
		}
		t.Setenv("PATH", filepath.Dir(node)+":"+filepath.Dir(goBin))
		var log strings.Builder
		err = run(t.Context(), []string{"build"}, &log, io.Discard)
		if err == nil || !strings.Contains(err.Error(), "Git checkout") || !strings.HasSuffix(log.String(), "FAIL build\n") {
			t.Fatalf("%v\n%s", err, log.String())
		}
	})
}

func TestBuildFailures(t *testing.T) {
	for _, tc := range []struct {
		name, failure, want string
	}{
		{"install", "install", "npm ci"},
		{"bundle", "build", "build including generation, type checking and bundling failed"},
		{"typecheck", "typecheck", "build including generation, type checking and bundling failed"},
		{"generate", "generate", "build including generation, type checking and bundling failed"},
		{"missing entry", "no-entry", "missing fresh entry point index.html"},
		{"missing asset", "missing-asset", "missing referenced production asset"},
		{"stale entry", "stale-entry", "outside /ui/assets/"},
		{"outside asset", "outside-asset", "outside /ui/assets/"},
		{"missing asset file", "no-asset-file", "missing referenced production asset"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			buildFixture(t)
			seedStaleBundle(t)
			t.Setenv("FIXTURE_FAILURE", tc.failure)
			var log strings.Builder
			err := run(t.Context(), []string{"build"}, &log, io.Discard)
			if err == nil || !strings.Contains(err.Error(), tc.want) || !strings.HasSuffix(log.String(), "FAIL build\n") {
				t.Fatalf("want %q, got %v\n%s", tc.want, err, log.String())
			}
			for _, absent := range []string{"private fixture", "PASS web bundle", "PASS go build", "executable:"} {
				if strings.Contains(log.String(), absent) {
					t.Errorf("unexpected %q in %s", absent, log.String())
				}
			}
			for _, absent := range []string{
				filepath.Join("web", "dist", "manifest.json"),
				filepath.Join("web", "dist", "ui", "assets", "old.js"),
				"nomad-loom",
			} {
				if _, err := os.Stat(absent); !os.IsNotExist(err) {
					t.Errorf("left stale %s", absent)
				}
			}
		})
	}
}

func TestBuildCompileFailure(t *testing.T) {
	buildFixture(t)
	seedStaleBundle(t)
	write(t, "broken_embedded.go", "//go:build embedded\n\npackage main\n\nvar _ = missingEmbeddedSymbol\n")
	var log strings.Builder
	err := run(t.Context(), []string{"build"}, &log, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "go build:") || !strings.HasSuffix(log.String(), "FAIL build\n") ||
		!strings.Contains(log.String(), "RUN go build\n") || strings.Contains(log.String(), "PASS go build\n") ||
		strings.Contains(log.String(), "executable:") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	if _, err := os.Stat("nomad-loom"); !os.IsNotExist(err) {
		t.Fatal("left stale executable after failed compile")
	}
	if manifest := readBundleManifest(t); manifest.Format != webFormat || len(manifest.Files) == 0 {
		t.Fatalf("fresh bundle was not recorded: %+v", manifest)
	}
}

func TestBuildCancellation(t *testing.T) {
	buildFixture(t)
	t.Setenv("FIXTURE_FAILURE", "sleep")
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var log strings.Builder
	done := make(chan error, 1)
	go func() {
		done <- run(ctx, []string{"build"}, &log, io.Discard)
	}()
	pidFile := filepath.Join("web", "build.pid")
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(pidFile); err == nil {
			break
		}
		if time.Now().After(deadline) {
			cancel()
			<-done
			t.Fatal("build did not start child process")
		}
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	var err error
	select {
	case err = <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("build did not stop after cancellation")
	}
	if !errors.Is(err, context.Canceled) || !strings.HasSuffix(log.String(), "FAIL build\n") || !strings.Contains(log.String(), "RUN npm run build\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	data, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(data)))
	if err != nil {
		t.Fatal(err)
	}
	deadline = time.Now().Add(2 * time.Second)
	for {
		err = syscall.Kill(pid, 0)
		if errors.Is(err, syscall.ESRCH) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("child process %d still running: %v", pid, err)
		}
		time.Sleep(10 * time.Millisecond)
	}
}
