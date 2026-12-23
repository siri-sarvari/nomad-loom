//go:build unix

package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type pwTestFixture struct {
	ProjectName string `json:"projectName"`
	Status      string `json:"status"`
	Results     []struct {
		Status string `json:"status"`
	} `json:"results"`
}

type pwSpecFixture struct {
	Title string          `json:"title"`
	Tests []pwTestFixture `json:"tests"`
}

func makePlaywrightReport(t *testing.T, projects []string, specs []pwSpecFixture, expected, skipped, unexpected, flaky int) string {
	t.Helper()
	projectList := make([]map[string]string, len(projects))
	for i, project := range projects {
		projectList[i] = map[string]string{"name": project}
	}
	data, err := json.Marshal(map[string]any{
		"config": map[string]any{"projects": projectList},
		"suites": []map[string]any{{
			"title": "smoke.spec.ts",
			"file":  "smoke.spec.ts",
			"specs": specs,
		}},
		"errors": []any{},
		"stats": map[string]int{
			"expected": expected, "skipped": skipped,
			"unexpected": unexpected, "flaky": flaky,
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func pwTest(project, status, result string) pwTestFixture {
	return pwTestFixture{
		ProjectName: project,
		Status:      status,
		Results: []struct {
			Status string `json:"status"`
		}{{Status: result}},
	}
}

func validSpecs() []pwSpecFixture {
	return []pwSpecFixture{
		{Title: "shell", Tests: []pwTestFixture{
			pwTest("chromium", "expected", "passed"),
			pwTest("firefox", "expected", "passed"),
			pwTest("webkit", "expected", "passed"),
		}},
		{Title: "accessibility", Tests: []pwTestFixture{
			pwTest("chromium", "expected", "passed"),
		}},
	}
}

func validProjects() []string {
	return []string{"chromium", "firefox", "webkit"}
}

func fakeBrowserReport(t *testing.T, report string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "playwright-report.json")
	write(t, path, report)
	t.Setenv("FIXTURE_BROWSER_REPORT", path)
}

func browserFixture(t *testing.T) string {
	t.Helper()
	fixtureModule(t)
	write(t, ".gitignore", `/nomad-loom
/web/dist/
/web/calls
/web/build.pid
/web/browser.pid
/web/deps.pid
`)
	write(t, "main.go", "package main\n\nfunc main() {}\n")
	isolateGit(t)
	fakeWeb(t)
	write(t, "web/fixture.go", "package web\n")
	write(t, "web/fixture_test.go", "//go:build embedded\n\npackage web\n\nimport \"testing\"\n\nfunc TestFixture(t *testing.T) {}\n")
	fakeBrowserReport(t, makePlaywrightReport(t, validProjects(), validSpecs(), 4, 0, 0, 0))
	return commitFixture(t)
}

func TestPlaywrightReport(t *testing.T) {
	var log strings.Builder
	valid := makePlaywrightReport(t, validProjects(), validSpecs(), 4, 0, 0, 0)
	if err := checkPlaywright(&log, []byte(valid)); err != nil ||
		!strings.Contains(log.String(), "chromium: 2 passed, 0 skipped") ||
		!strings.Contains(log.String(), "firefox: 1 passed, 0 skipped") ||
		!strings.Contains(log.String(), "webkit: 1 passed, 0 skipped") ||
		!strings.Contains(log.String(), "4 passed, 0 skipped") {
		t.Fatalf("valid report: %v\n%s", err, log.String())
	}
	withSkip := validSpecs()
	withSkip[0].Tests[0] = pwTest("chromium", "skipped", "skipped")
	log.Reset()
	if err := checkPlaywright(&log, []byte(makePlaywrightReport(t, validProjects(), withSkip, 3, 1, 0, 0))); err != nil ||
		!strings.Contains(log.String(), "SKIP browser chromium: shell") ||
		!strings.Contains(log.String(), "chromium: 1 passed, 1 skipped") {
		t.Fatalf("skip report: %v\n%s", err, log.String())
	}
	withFailure := validSpecs()
	withFailure[0].Tests[0] = pwTest("chromium", "unexpected", "failed")
	withNoWebkitTests := validSpecs()
	withNoWebkitTests[0].Tests = withNoWebkitTests[0].Tests[:2]
	withWebkitSkipped := validSpecs()
	withWebkitSkipped[0].Tests[2] = pwTest("webkit", "skipped", "skipped")
	withInterrupted := validSpecs()
	withInterrupted[0].Tests[0] = pwTest("chromium", "unexpected", "interrupted")
	for _, tc := range []struct {
		name, report, want string
	}{
		{
			"failed test",
			makePlaywrightReport(t, validProjects(), withFailure, 3, 0, 1, 0),
			"FAIL browser chromium: shell",
		},
		{
			"missing project",
			makePlaywrightReport(t, []string{"chromium", "firefox"}, withNoWebkitTests, 3, 0, 0, 0),
			"missing required Playwright project \"webkit\"",
		},
		{
			"project with no tests",
			makePlaywrightReport(t, validProjects(), withNoWebkitTests, 3, 0, 0, 0),
			"ran no tests",
		},
		{
			"project skipped entirely",
			makePlaywrightReport(t, validProjects(), withWebkitSkipped, 3, 1, 0, 0),
			"skipped all tests",
		},
		{
			"empty report",
			makePlaywrightReport(t, validProjects(), nil, 0, 0, 0, 0),
			"no browser tests ran",
		},
		{
			"top-level error",
			strings.Replace(valid, `"errors":[]`, `"errors":[{"message":"private fixture"}]`, 1),
			"top-level errors",
		},
		{
			"malformed JSON",
			valid + "trailing",
			"invalid Playwright report",
		},
		{
			"missing stats",
			strings.Replace(valid, `"stats":`, `"unknown":`, 1),
			"incomplete Playwright report",
		},
		{
			"incomplete counts",
			makePlaywrightReport(t, validProjects(), validSpecs(), 5, 0, 0, 0),
			"incomplete Playwright report",
		},
		{
			"interrupted result",
			makePlaywrightReport(t, validProjects(), withInterrupted, 3, 0, 1, 0),
			"incomplete Playwright report",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var log strings.Builder
			err := checkPlaywright(&log, []byte(tc.report))
			if err == nil || !strings.Contains(err.Error()+"\n"+log.String(), tc.want) {
				t.Fatalf("want %q, got %v\n%s", tc.want, err, log.String())
			}
			if strings.Contains(log.String(), "private fixture") || strings.Contains(err.Error(), "private fixture") {
				t.Fatal("leaked raw report error")
			}
		})
	}
}

func TestBrowserStandalone(t *testing.T) {
	commit := browserFixture(t)
	var log strings.Builder
	if err := run(t.Context(), []string{"verify", "browser"}, &log, io.Discard); err != nil {
		t.Fatalf("%v\n%s", err, log.String())
	}
	for _, want := range []string{
		"PASS npm ci\n",
		"PASS browser packages\n",
		"PASS browser binaries\n",
		"PASS browser host prerequisites\n",
		"PASS npm run build\n",
		"PASS web bundle\n",
		"PASS go build\n",
		"artifact: ./nomad-loom (web bundle revision " + commit + ")\n",
		"PASS embedded serving\n",
		"PASS browser tests\n",
		"chromium: 2 passed, 0 skipped\n",
		"PASS verify browser\n",
	} {
		if !strings.Contains(log.String(), want) {
			t.Errorf("missing %q in %s", want, log.String())
		}
	}
	if strings.Contains(log.String(), "private fixture") {
		t.Fatal("leaked child output")
	}
	calls, err := os.ReadFile(filepath.Join("web", "calls"))
	if err != nil || string(calls) != "ci --include=dev\nrun build\nrun browser\n" {
		t.Fatalf("calls %q, %v", calls, err)
	}
	manifest := readBundleManifest(t)
	if manifest.Format != webFormat || manifest.Commit != commit || manifest.Dirty || len(manifest.Files) != 2 {
		t.Fatalf("unexpected manifest: %+v", manifest)
	}
	if out, err := exec.Command("./nomad-loom").CombinedOutput(); err != nil {
		t.Fatalf("run executable: %v: %s", err, out)
	}
}

func TestBrowserLocalChanges(t *testing.T) {
	commit := browserFixture(t)
	write(t, filepath.Join("web", "example.test.ts"), "changed\n")
	var log strings.Builder
	if err := run(t.Context(), []string{"verify", "browser"}, &log, io.Discard); err != nil {
		t.Fatalf("%v\n%s", err, log.String())
	}
	if !strings.Contains(log.String(), "artifact: ./nomad-loom (web bundle revision "+commit+", local changes)\n") {
		t.Fatalf("missing dirty artifact report: %s", log.String())
	}
	if manifest := readBundleManifest(t); !manifest.Dirty || manifest.Commit != commit {
		t.Fatalf("unexpected manifest: %+v", manifest)
	}
}

func TestBrowserReuseBundle(t *testing.T) {
	commit := browserFixture(t)
	if err := run(t.Context(), []string{"build"}, io.Discard, io.Discard); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join("web", "calls")); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(executableName); err != nil {
		t.Fatal(err)
	}
	var log strings.Builder
	if err := run(t.Context(), []string{"verify", "browser", "--reuse"}, &log, io.Discard); err != nil {
		t.Fatalf("%v\n%s", err, log.String())
	}
	for _, want := range []string{
		"PASS web bundle (reused)\n",
		"PASS go build\n",
		"artifact: ./nomad-loom (web bundle revision " + commit + ")\n",
		"PASS embedded serving\n",
		"PASS browser tests\n",
		"PASS verify browser --reuse\n",
	} {
		if !strings.Contains(log.String(), want) {
			t.Errorf("missing %q in %s", want, log.String())
		}
	}
	for _, unwanted := range []string{"RUN npm ci\n", "RUN npm run build\n", "PASS npm run build\n"} {
		if strings.Contains(log.String(), unwanted) {
			t.Errorf("reuse ran %q: %s", unwanted, log.String())
		}
	}
	calls, err := os.ReadFile(filepath.Join("web", "calls"))
	if err != nil || string(calls) != "run browser\n" {
		t.Fatalf("calls %q, %v", calls, err)
	}
	if _, err := os.Stat(executableName); err != nil {
		t.Fatalf("reuse did not compile executable: %v", err)
	}
}

func builtBrowserFixture(t *testing.T) (string, func()) {
	t.Helper()
	commit := browserFixture(t)
	if err := run(t.Context(), []string{"build"}, io.Discard, io.Discard); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(executableName); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join("web", "calls")); err != nil {
		t.Fatal(err)
	}
	return commit, func() {
		t.Helper()
		var log strings.Builder
		err := run(t.Context(), []string{"verify", "browser", "--reuse"}, &log, io.Discard)
		if err == nil || !strings.HasSuffix(log.String(), "FAIL verify browser --reuse\n") {
			t.Fatalf("expected reuse failure, got %v\n%s", err, log.String())
		}
		if strings.Contains(log.String(), "PASS go build") || strings.Contains(log.String(), "RUN npm run browser") {
			t.Fatalf("embedded or ran browser despite invalid bundle: %s", log.String())
		}
		if _, err := os.Stat(executableName); !os.IsNotExist(err) {
			t.Fatalf("left an executable after rejected bundle: %v", err)
		}
	}
}

func updateManifest(t *testing.T, change func(*bundleManifest)) {
	t.Helper()
	manifest := readBundleManifest(t)
	change(&manifest)
	data, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join("web", "dist", "manifest.json"), string(data)+"\n")
}

func TestBrowserRejectsInvalidBundle(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(*testing.T)
		want   string
	}{
		{"missing bundle", func(t *testing.T) {
			if err := os.RemoveAll(filepath.Join("web", "dist")); err != nil {
				t.Fatal(err)
			}
		}, "missing web bundle"},
		{"missing manifest", func(t *testing.T) {
			if err := os.Remove(filepath.Join("web", "dist", "manifest.json")); err != nil {
				t.Fatal(err)
			}
		}, "missing web bundle manifest"},
		{"wrong revision", func(t *testing.T) {
			updateManifest(t, func(m *bundleManifest) { m.Commit = strings.Repeat("0", 40) })
		}, "does not match checked-out revision"},
		{"extra file", func(t *testing.T) {
			write(t, filepath.Join("web", "dist", "extra.txt"), "extra")
		}, "unexpected file"},
		{"missing file", func(t *testing.T) {
			if err := os.Remove(filepath.Join("web", "dist", "ui", "assets", "index-fixture.js")); err != nil {
				t.Fatal(err)
			}
		}, "missing referenced production asset"},
		{"modified file", func(t *testing.T) {
			write(t, filepath.Join("web", "dist", "ui", "assets", "index-fixture.js"), "changed")
		}, "does not match its manifest digest"},
		{"dirty bundle", func(t *testing.T) {
			updateManifest(t, func(m *bundleManifest) { m.Dirty = true })
		}, "built with local changes"},
		{"dirty checkout", func(t *testing.T) {
			write(t, filepath.Join("web", "example.test.ts"), "changed")
		}, "working tree has local changes"},
		{"malformed manifest", func(t *testing.T) {
			write(t, filepath.Join("web", "dist", "manifest.json"), "{}")
		}, "unsupported web bundle format"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, verify := builtBrowserFixture(t)
			tc.change(t)
			verify()
		})
	}
}

func TestBrowserPrerequisites(t *testing.T) {
	for _, tc := range []struct {
		name, failure, want string
	}{
		{"packages", "browser-packages", "run npm ci in web/"},
		{"missing binary", "browser-binaries", "firefox"},
		{"all binaries", "browser-all-binaries", "chromium, firefox, webkit"},
		{"host prerequisites", "browser-host", "npx playwright install-deps"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			browserFixture(t)
			t.Setenv("FIXTURE_FAILURE", tc.failure)
			var log strings.Builder
			err := run(t.Context(), []string{"verify", "browser"}, &log, io.Discard)
			if err == nil || !strings.Contains(err.Error(), tc.want) || !strings.HasSuffix(log.String(), "FAIL verify browser\n") {
				t.Fatalf("%v\n%s", err, log.String())
			}
			calls, readErr := os.ReadFile(filepath.Join("web", "calls"))
			if readErr != nil || strings.Contains(string(calls), "run build") || strings.Contains(string(calls), "run browser") {
				t.Fatalf("ran build or browser despite missing prerequisites: %q, %v", calls, readErr)
			}
			for _, absent := range []string{"PASS go build", "PASS browser tests"} {
				if strings.Contains(log.String(), absent) {
					t.Errorf("unexpected %q: %s", absent, log.String())
				}
			}
		})
	}
}

func TestBrowserFailures(t *testing.T) {
	withFailure := validSpecs()
	withFailure[0].Tests[0] = pwTest("chromium", "unexpected", "failed")
	assertionReport := strings.Replace(
		makePlaywrightReport(t, validProjects(), withFailure, 3, 0, 1, 0),
		`"status":"failed"`,
		`"status":"failed","error":{"message":"private fixture"}`,
		1,
	)
	withAccessibility := validSpecs()
	withAccessibility[1].Tests[0] = pwTest("chromium", "unexpected", "failed")
	accessibilityReport := makePlaywrightReport(t, validProjects(), withAccessibility, 3, 0, 1, 0)
	withoutWebkit := validSpecs()
	withoutWebkit[0].Tests = withoutWebkit[0].Tests[:2]
	withSkippedWebkit := validSpecs()
	withSkippedWebkit[0].Tests[2] = pwTest("webkit", "skipped", "skipped")
	for _, tc := range []struct {
		name, failure, report, want, wantLog string
	}{
		{
			"assertion failure", "browser-exit", assertionReport,
			"browser tests failed", "FAIL browser chromium: shell",
		},
		{
			"accessibility violation", "browser-exit", accessibilityReport,
			"browser tests failed", "FAIL browser chromium: accessibility",
		},
		{
			"missing project", "", makePlaywrightReport(t, []string{"chromium", "firefox"}, withoutWebkit, 3, 0, 0, 0),
			`missing required Playwright project "webkit"`, "",
		},
		{
			"empty suite", "", makePlaywrightReport(t, validProjects(), nil, 0, 0, 0, 0),
			"no browser tests ran", "",
		},
		{
			"fully skipped project", "", makePlaywrightReport(t, validProjects(), withSkippedWebkit, 3, 1, 0, 0),
			`Playwright project "webkit" skipped all tests`, "SKIP browser webkit: shell",
		},
		{
			"incomplete report", "", `{"stats":{"expected":4}}`,
			"incomplete Playwright report", "",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			browserFixture(t)
			fakeBrowserReport(t, tc.report)
			checkWorkspace(t)
			t.Setenv("FIXTURE_FAILURE", tc.failure)
			var log strings.Builder
			err := run(t.Context(), []string{"verify", "browser"}, &log, io.Discard)
			if err == nil || !strings.Contains(err.Error(), tc.want) ||
				!strings.HasSuffix(log.String(), "FAIL verify browser\n") {
				t.Fatalf("want %q, got %v\n%s", tc.want, err, log.String())
			}
			if tc.wantLog != "" && !strings.Contains(log.String(), tc.wantLog) {
				t.Errorf("missing %q in %s", tc.wantLog, log.String())
			}
			if strings.Contains(log.String(), "private fixture") || strings.Contains(err.Error(), "private fixture") {
				t.Fatal("leaked raw browser diagnostics")
			}
		})
	}
}

func TestBrowserPrerequisitesPreserveArtifacts(t *testing.T) {
	browserFixture(t)
	if err := os.MkdirAll(filepath.Join("web", "dist"), 0700); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join("web", "dist", "old.txt"), "old bundle")
	write(t, executableName, "old executable")
	t.Setenv("FIXTURE_FAILURE", "browser-all-binaries")
	var log strings.Builder
	err := run(t.Context(), []string{"verify", "browser"}, &log, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "chromium, firefox, webkit") ||
		!strings.HasSuffix(log.String(), "FAIL verify browser\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	if data, err := os.ReadFile(filepath.Join("web", "dist", "old.txt")); err != nil || string(data) != "old bundle" {
		t.Fatalf("changed existing bundle after prerequisite failure: %q, %v", data, err)
	}
	if data, err := os.ReadFile(executableName); err != nil || string(data) != "old executable" {
		t.Fatalf("changed existing executable after prerequisite failure: %q, %v", data, err)
	}
	calls, err := os.ReadFile(filepath.Join("web", "calls"))
	if err != nil || string(calls) != "ci --include=dev\n" {
		t.Fatalf("calls %q, %v", calls, err)
	}
}

func TestBrowserBuildFailureCleanup(t *testing.T) {
	browserFixture(t)
	if err := os.MkdirAll(filepath.Join("web", "dist"), 0700); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join("web", "dist", "old.txt"), "old bundle")
	write(t, executableName, "old executable")
	t.Setenv("FIXTURE_FAILURE", "build")
	var log strings.Builder
	err := run(t.Context(), []string{"verify", "browser"}, &log, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "build including generation, type checking and bundling failed") ||
		!strings.HasSuffix(log.String(), "FAIL verify browser\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	if _, err := os.Stat(executableName); !os.IsNotExist(err) {
		t.Fatalf("left stale executable after build failure: %v", err)
	}
	if _, err := os.Stat(filepath.Join("web", "dist", "old.txt")); !os.IsNotExist(err) {
		t.Fatalf("left stale bundle after build failure: %v", err)
	}
	calls, err := os.ReadFile(filepath.Join("web", "calls"))
	if err != nil || string(calls) != "ci --include=dev\nrun build\n" {
		t.Fatalf("calls %q, %v", calls, err)
	}
}

func TestBrowserPrerequisitesDoNotBlockWebChecks(t *testing.T) {
	passingModule(t)
	isolateGit(t)
	fakeWeb(t)
	commitFixture(t)
	t.Setenv("FIXTURE_FAILURE", "browser-all-binaries")
	var log strings.Builder
	if err := run(t.Context(), []string{"verify", "web"}, &log, io.Discard); err != nil ||
		!strings.HasSuffix(log.String(), "PASS verify web\n") || strings.Contains(log.String(), "browser") {
		t.Fatalf("%v\n%s", err, log.String())
	}
}

func TestDoctorBrowser(t *testing.T) {
	for _, tc := range []struct {
		name, failure string
		want          []string
		failed        []string
	}{
		{"ready", "", []string{"PASS doctor browser packages", "PASS doctor browser binaries", "PASS doctor browser host prerequisites"}, nil},
		{"packages", "browser-packages", []string{"FAIL doctor browser packages", "PASS doctor browser binaries", "PASS doctor browser host prerequisites", "run npm ci in web/"}, []string{"PASS doctor browser packages"}},
		{"binaries", "browser-binaries", []string{"PASS doctor browser packages", "FAIL doctor browser binaries", "PASS doctor browser host prerequisites", "firefox"}, []string{"PASS doctor browser binaries"}},
		{"host", "browser-host", []string{"PASS doctor browser packages", "PASS doctor browser binaries", "FAIL doctor browser host prerequisites", "npx playwright install-deps"}, []string{"PASS doctor browser host prerequisites"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			profileFixture(t)
			t.Setenv("CGO_ENABLED", "0")
			t.Setenv("FIXTURE_FAILURE", tc.failure)
			var log strings.Builder
			err := run(t.Context(), []string{"doctor"}, &log, io.Discard)
			for _, want := range tc.want {
				if !strings.Contains(log.String(), want) && (err == nil || !strings.Contains(err.Error(), want)) {
					t.Errorf("missing %q in %v\n%s", want, err, log.String())
				}
			}
			for _, absent := range tc.failed {
				if strings.Contains(log.String(), absent) {
					t.Errorf("unexpected %q in %s", absent, log.String())
				}
			}
			if tc.failure == "" {
				if err == nil || !strings.Contains(log.String(), "FAIL doctor go") {
					t.Fatalf("expected only Go prerequisite failure: %v\n%s", err, log.String())
				}
			} else if err == nil {
				t.Fatal("doctor passed with missing browser prerequisites")
			}
		})
	}
}

func waitForPath(t *testing.T, path string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(path); err == nil {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", path)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func assertProcessGone(t *testing.T, pidFile string) {
	t.Helper()
	data, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatal(err)
	}
	pid := strings.TrimSpace(string(data))
	deadline := time.Now().Add(2 * time.Second)
	for {
		if err := exec.Command("kill", "-0", pid).Run(); err != nil {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("child process %s still running", pid)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func assertTempEmpty(t *testing.T, dir string) {
	t.Helper()
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Fatalf("temporary files left after cancellation: %v, %v", entries, err)
	}
}

func TestBrowserCancellation(t *testing.T) {
	browserFixture(t)
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	t.Setenv("FIXTURE_FAILURE", "browser-sleep")
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var log strings.Builder
	done := make(chan error, 1)
	go func() {
		done <- run(ctx, []string{"verify", "browser"}, &log, io.Discard)
	}()
	waitForPath(t, filepath.Join("web", "browser.pid"))
	cancel()
	var err error
	select {
	case err = <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("browser verification did not stop after cancellation")
	}
	if !errors.Is(err, context.Canceled) || !strings.HasSuffix(log.String(), "FAIL verify browser\n") || !strings.Contains(log.String(), "RUN npm run browser\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	assertProcessGone(t, filepath.Join("web", "browser.pid"))
	assertTempEmpty(t, tmp)
}

func TestBrowserPrerequisiteCancellation(t *testing.T) {
	browserFixture(t)
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	t.Setenv("FIXTURE_FAILURE", "browser-prereq-sleep")
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var log strings.Builder
	done := make(chan error, 1)
	go func() {
		done <- run(ctx, []string{"verify", "browser"}, &log, io.Discard)
	}()
	waitForPath(t, filepath.Join("web", "browser.pid"))
	cancel()
	var err error
	select {
	case err = <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("browser verification did not stop after cancellation")
	}
	if !errors.Is(err, context.Canceled) || !strings.HasSuffix(log.String(), "FAIL verify browser\n") ||
		!strings.Contains(log.String(), "RUN browser packages\n") ||
		strings.Contains(log.String(), "RUN browser binaries\n") || strings.Contains(log.String(), "RUN browser host prerequisites\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	if calls, err := os.ReadFile(filepath.Join("web", "calls")); err == nil && strings.Contains(string(calls), "run browser") {
		t.Fatalf("ran browser suite after cancellation: %q", calls)
	}
	assertProcessGone(t, filepath.Join("web", "browser.pid"))
	assertTempEmpty(t, tmp)
}

func TestBrowserReuseDependencyCancellation(t *testing.T) {
	browserFixture(t)
	if err := run(t.Context(), []string{"build"}, io.Discard, io.Discard); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join("web", "calls")); err != nil {
		t.Fatal(err)
	}
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	t.Setenv("FIXTURE_FAILURE", "deps-sleep")
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var log strings.Builder
	done := make(chan error, 1)
	go func() {
		done <- run(ctx, []string{"verify", "browser", "--reuse"}, &log, io.Discard)
	}()
	waitForPath(t, filepath.Join("web", "deps.pid"))
	cancel()
	var err error
	select {
	case err = <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("browser reuse did not stop after cancellation")
	}
	if !errors.Is(err, context.Canceled) || !strings.HasSuffix(log.String(), "FAIL verify browser --reuse\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	for _, absent := range []string{"RUN browser packages", "RUN npm run browser", "PASS web bundle (reused)"} {
		if strings.Contains(log.String(), absent) {
			t.Errorf("unexpected %q after cancelled dependency check: %s", absent, log.String())
		}
	}
	assertProcessGone(t, filepath.Join("web", "deps.pid"))
	assertTempEmpty(t, tmp)
}

func TestBrowserSourcePrerequisite(t *testing.T) {
	browserFixture(t)
	if err := os.MkdirAll(filepath.Join("web", "dist"), 0700); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join("web", "dist", "old.txt"), "old")
	isolated := t.TempDir()
	for _, tool := range []string{"node", "npm", "go"} {
		source, err := exec.LookPath(tool)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(source, filepath.Join(isolated, tool)); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", isolated)
	if _, err := exec.LookPath("git"); err == nil {
		t.Fatal("isolated PATH unexpectedly contains git")
	}
	var log strings.Builder
	err := run(t.Context(), []string{"verify", "browser"}, &log, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "Git checkout with a commit") || !strings.HasSuffix(log.String(), "FAIL verify browser\n") {
		t.Fatalf("%v\n%s", err, log.String())
	}
	if _, err := os.Stat(filepath.Join("web", "dist", "old.txt")); err != nil {
		t.Fatalf("cleared stale bundle before checking source prerequisites: %v", err)
	}
	if _, err := os.Stat(filepath.Join("web", "calls")); !os.IsNotExist(err) {
		t.Fatalf("ran npm before checking source prerequisites: %v", err)
	}
}

func TestContextError(t *testing.T) {
	commandTimeout := fmt.Errorf("npm: %w", context.DeadlineExceeded)
	r := runner{ctx: context.Background(), dir: t.TempDir()}
	if err := r.contextError(commandTimeout); err != nil {
		t.Fatalf("per-command timeout treated as cancellation: %v", err)
	}
	if err := r.contextError(nil); err != nil {
		t.Fatalf("nil error treated as cancellation: %v", err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	r.ctx = ctx
	if err := r.contextError(commandTimeout); !errors.Is(err, context.Canceled) {
		t.Fatalf("parent cancellation not propagated: %v", err)
	}
}
