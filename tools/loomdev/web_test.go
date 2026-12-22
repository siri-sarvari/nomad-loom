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
		"node": `echo "$FIXTURE_NODE_VERSION"`,
		"npm": `
echo 'private fixture' >&2
case "$1" in
 --version) echo 11.1.0; exit;;
 ci) case "$*" in
   *--dry-run*--ignore-scripts*) echo '{"added":0,"changed":0,"removed":0}'; exit;;
   *--no-dry-run*) ;;
   *) exit 1;;
 esac;;
esac
echo "$1 $2" >> calls
echo 'private fixture'
case "$1 $2" in
 "ci "*) [ "$FIXTURE_FAILURE" != install ]; exit;;
 "run check"|"run check:quick") if [ "$FIXTURE_FAILURE" = lint ]; then echo '> lint'; exit 1; fi;;
 "run integration") if [ "$FIXTURE_FAILURE" = integration ]; then exit 1; fi;;
 "test --") [ "$4" = "-t" ] && [ "$5" = '^suite > a\.b$' ] || exit 1;;
 *) exit 0;;
esac
[ "$FIXTURE_FAILURE" != "missing-$2" ] || exit 0
status=passed
passed=1
pending=0
if [ "$FIXTURE_FAILURE" = "skip-$2" ]; then status=skipped; passed=0; pending=1; fi
cat > "$LOOMDEV_REPORT" <<END
{"success":true,"numTotalTests":1,"numPassedTests":$passed,"numPendingTests":$pending,"testResults":[{"name":"$PWD/example.test.ts","status":"passed","assertionResults":[{"ancestorTitles":["suite"],"title":"a.b","status":"$status"}]}]}
END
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
		{"integration", full, "integration", "integration:", ""},
		{"ordinary skipped", full, "skip-check", "no passing", ""},
		{"integration skipped", full, "skip-integration", "no passing", ""},
		{"missing ordinary", quick, "missing-check:quick", "missing Vitest", ""},
		{"missing integration", full, "missing-integration", "missing Vitest", ""},
		{"focused skipped", focused, "skip---", "ambiguous or skipped", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			passingModule(t)
			fakeWeb(t)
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
		})
	}
}

func TestDoctorScopes(t *testing.T) {
	passingModule(t)
	fakeWeb(t)
	t.Setenv("FIXTURE_NODE_VERSION", "v22.1.0")
	t.Setenv("CGO_ENABLED", "0")
	var log strings.Builder
	if err := run(t.Context(), []string{"doctor"}, &log, io.Discard); err == nil || !strings.Contains(log.String(), "enable cgo") || !strings.Contains(log.String(), "install node") || !strings.Contains(log.String(), "PASS web integration Go") ||
		!strings.Contains(log.String(), "FAIL doctor go") || !strings.Contains(log.String(), "FAIL doctor web") || !strings.Contains(log.String(), "FAIL doctor docs") {
		t.Fatal(log.String())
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
