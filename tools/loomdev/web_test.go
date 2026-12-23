//go:build unix

package main

import (
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func fakeWeb(t *testing.T) {
	t.Helper()
	bin := t.TempDir()
	if err := os.Mkdir("web", 0700); err != nil {
		t.Fatal(err)
	}
	write(t, "web/example.test.ts", "")
	t.Setenv("FIXTURE_NODE_VERSION", "v24.1.0")
	t.Setenv("FIXTURE_FAILURE", "")
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	for tool, script := range map[string]string{
		"node": `
case "$1" in
browser/inspect.mjs)
  case "$2" in
  packages)
    if [ "$FIXTURE_FAILURE" = browser-prereq-sleep ]; then sleep 10 & echo $! > browser.pid; wait; exit 1; fi
    [ "$FIXTURE_FAILURE" = browser-packages ] && exit 1
    echo '{"@playwright/test":"1.66.1","@axe-core/playwright":"4.14.1","axe-core":"4.14.1"}';;
  binaries)
    if [ "$FIXTURE_FAILURE" = browser-binaries ]; then
      echo '{"chromium":{"installed":true},"firefox":{"installed":false},"webkit":{"installed":true}}'
    elif [ "$FIXTURE_FAILURE" = browser-all-binaries ]; then
      echo '{"chromium":{"installed":false},"firefox":{"installed":false},"webkit":{"installed":false}}'
    else
      echo '{"chromium":{"installed":true},"firefox":{"installed":true},"webkit":{"installed":true}}'
    fi;;
  *) exit 1;;
  esac;;
node_modules/@playwright/test/cli.js)
  [ "$FIXTURE_FAILURE" = browser-host ] && exit 1
  exit 0;;
*) echo "$FIXTURE_NODE_VERSION";;
esac
`,
		"npm": `
echo 'private fixture' >&2
case "$1" in
 --version) echo 11.1.0; exit;;
 ci) case "$*" in
   *--dry-run*--ignore-scripts*)
     if [ "$FIXTURE_FAILURE" = deps-sleep ]; then sleep 10 & echo $! > deps.pid; wait; exit 1; fi
     echo '{"added":0,"changed":0,"removed":0}'; exit;;
   *--no-dry-run*) ;;
   *) exit 1;;
 esac;;
esac
echo "$1 $2" >> calls
echo 'private fixture'
case "$1 $2" in
 "ci "*) [ "$FIXTURE_FAILURE" != install ]; exit;;
 "run check"|"run check:quick")
   if [ "$FIXTURE_FAILURE" = lint ]; then echo '> lint'; exit 1; fi
   if [ "$FIXTURE_FAILURE" = check-build ]; then
     printf '%s\n' '> check' '> check:base' '> format:check' '> lint' '> test' '> build' '> typecheck' '> generate'
     exit 1
   fi;;
 "run build") if [ "$FIXTURE_FAILURE" = sleep ]; then echo '> build'; sleep 10 & echo $! > build.pid; wait; exit 1; fi;;
 "run integration") if [ "$FIXTURE_FAILURE" = integration ]; then exit 1; fi;;
 "run browser")
   if [ "$FIXTURE_FAILURE" = browser-sleep ]; then echo '> browser'; sleep 10 & echo $! > browser.pid; wait; exit 1; fi
   if [ -n "$FIXTURE_BROWSER_REPORT" ]; then cp "$FIXTURE_BROWSER_REPORT" "$LOOMDEV_REPORT"; fi
   if [ "$FIXTURE_FAILURE" = browser-exit ]; then exit 1; fi
   exit 0;;
 "test --") [ "$4" = "-t" ] && [ "$5" = '^suite > a\.b$' ] || exit 1;;
 *) exit 0;;
esac
case "$1 $2" in
 "run check")
   mkdir -p dist/ui/assets
   printf '%s\n' '<!doctype html><script type="module" src="/ui/assets/index-fixture.js"></script>' > dist/index.html
   printf 'console.log("fixture")\n' > dist/ui/assets/index-fixture.js;;
 "run build")
   printf '%s\n' '> build' '> typecheck' '> generate'
   case "$FIXTURE_FAILURE" in
     typecheck|generate|build) exit 1;;
   esac
   mkdir -p dist/ui/assets
   case "$FIXTURE_FAILURE" in
     no-entry) ;;
     missing-asset) printf '%s\n' '<script type="module" src="/ui/assets/missing.js"></script>' > dist/index.html;;
     stale-entry) printf '%s\n' '<script type="module" src="/src/main.tsx"></script>' > dist/index.html;;
     outside-asset) printf '%s\n' '<script type="module" src="/other/app.js"></script>' > dist/index.html;;
     *)
       printf '%s\n' '<!doctype html><script type="module" src="/ui/assets/index-fixture.js"></script>' > dist/index.html
       [ "$FIXTURE_FAILURE" = no-asset-file ] || printf 'console.log("fixture")\n' > dist/ui/assets/index-fixture.js;;
   esac;;
esac
[ "$FIXTURE_FAILURE" != "missing-$2" ] || exit 0
status=passed
passed=1
pending=0
if [ "$FIXTURE_FAILURE" = "skip-$2" ]; then status=skipped; passed=0; pending=1; fi
if [ -n "$LOOMDEV_REPORT" ]; then
cat > "$LOOMDEV_REPORT" <<END
{"success":true,"numTotalTests":1,"numPassedTests":$passed,"numPendingTests":$pending,"testResults":[{"name":"$PWD/example.test.ts","status":"passed","assertionResults":[{"ancestorTitles":["suite"],"title":"a.b","status":"$status"}]}]}
END
fi
`,
	} {
		path := filepath.Join(bin, tool)
		if err := os.WriteFile(path, []byte("#!/bin/sh\n"+script), 0700); err != nil {
			t.Fatal(err)
		}
	}
}

func TestWeb(t *testing.T) {
	full := []string{"verify", "web"}
	quick := []string{"verify", "web", "--quick"}
	focused := []string{"test", "web", "example.test.ts", "suite > a.b"}
	for _, tc := range []struct {
		name              string
		args              []string
		fail, want, calls string
	}{
		{"full", full, "", "PASS verify web", "ci --include=dev\nrun check\nrun integration\n"},
		{"quick", quick, "", "PASS verify web --quick", "run check:quick\n"},
		{"focused", focused, "", "PASS test web", "test --\n"},
		{"install", full, "install", "npm ci:", ""},
		{"lint", full, "lint", "lint", ""},
		{"check build", full, "check-build", "build including generation, type checking and bundling failed", ""},
		{"integration", full, "integration", "integration:", ""},
		{"ordinary skipped", full, "skip-check", "no passing", ""},
		{"integration skipped", full, "skip-integration", "no passing", ""},
		{"missing ordinary", quick, "missing-check:quick", "missing Vitest", ""},
		{"missing integration", full, "missing-integration", "missing Vitest", ""},
		{"focused skipped", focused, "skip---", "ambiguous or skipped", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			passingModule(t)
			isolateGit(t)
			fakeWeb(t)
			commit := commitFixture(t)
			checkWorkspace(t)
			t.Setenv("FIXTURE_FAILURE", tc.fail)
			var log strings.Builder
			err := run(t.Context(), tc.args, &log, io.Discard)
			if (err == nil) != (tc.fail == "") || !strings.Contains(log.String(), tc.want) || strings.Contains(log.String(), "private fixture") {
				t.Fatalf("%v\n%s", err, log.String())
			}
			if tc.calls != "" {
				calls, err := os.ReadFile("web/calls")
				if err != nil || string(calls) != tc.calls {
					t.Fatalf("calls %q, %v", calls, err)
				}
			}
			switch tc.name {
			case "full":
				manifest := readBundleManifest(t)
				if manifest.Format != webFormat || manifest.Entry != webEntryName || manifest.Commit != commit || !manifest.Dirty {
					t.Fatalf("unexpected manifest: %+v", manifest)
				}
			case "quick":
				if _, err := os.Stat(filepath.Join("web", "dist", "manifest.json")); !os.IsNotExist(err) {
					t.Fatalf("quick web verification wrote a manifest: %v", err)
				}
			}
		})
	}
}

func TestDoctorScopes(t *testing.T) {
	passingModule(t)
	isolateGit(t)
	fakeWeb(t)
	t.Setenv("FIXTURE_NODE_VERSION", "v22.1.0")
	t.Setenv("CGO_ENABLED", "0")
	var log strings.Builder
	if err := run(t.Context(), []string{"doctor"}, &log, io.Discard); err == nil {
		t.Fatal(log.String())
	}
	for _, want := range []string{"enable cgo", "install node", "PASS web integration Go", "FAIL doctor go", "FAIL doctor web", "FAIL doctor docs", "FAIL doctor build"} {
		if !strings.Contains(log.String(), want) {
			t.Errorf("missing %q in %s", want, log.String())
		}
	}
}

func TestVitestReport(t *testing.T) {
	const report = `{"success":true,"numTotalTests":2,"numPassedTests":1,"numPendingTests":1,"testResults":[{"name":"file","status":"passed","assertionResults":[{"title":"one","status":"passed"},{"title":"one more","status":"skipped"}]}]}`
	for _, tc := range []struct{ from, to string }{
		{"one more", "one"}, {"one", "other"}, {"file", "different"}, {":2", ":3"}, {"skipped", "pending"}, {"skipped", "failed"}, {"true", "false"}, {"passed", "failed"}, {"}]}", ""},
	} {
		if err := checkVitest(io.Discard, []byte(strings.Replace(report, tc.from, tc.to, 1)), "file", "one"); err == nil {
			t.Errorf("accepted %s -> %s", tc.from, tc.to)
		}
	}
	var log strings.Builder
	if err := checkVitest(&log, []byte(report), "", ""); err != nil || !strings.Contains(log.String(), "SKIP") {
		t.Fatal(err, log.String())
	}
	if err := checkVitest(io.Discard, []byte(report), "file", "one"); err != nil {
		t.Fatal(err)
	}
}
