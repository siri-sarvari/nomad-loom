package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// Never publish child output. Assertions, compiler errors and npm diagnostics
// can contain request bodies or configuration values.
func (r runner) webCommand(out io.Writer, report string, args ...string) error {
	return r.webCommandEnv(out, report, nil, args...)
}

func (r runner) webCommandEnv(out io.Writer, report string, env []string, args ...string) error {
	r.log = io.Discard
	return r.runIn("web", append([]string{"LOOMDEV_REPORT=" + report}, env...), out, args...)
}

func (r runner) webTools() []error {
	var problems []error
	for _, tool := range []struct{ name, major string }{{"node", "v24"}, {"npm", "11"}} {
		var out strings.Builder
		err := r.webCommand(&out, "", tool.name, "--version")
		if ctxErr := r.contextError(err); ctxErr != nil {
			return []error{ctxErr}
		}
		if err != nil {
			problems = append(problems, fmt.Errorf("install %s %s.x and check PATH: %w", tool.name, tool.major, err))
		} else if !regexp.MustCompile("^" + tool.major + `\.[0-9]+\.[0-9]+$`).MatchString(strings.TrimSpace(out.String())) {
			problems = append(problems, fmt.Errorf("install %s %s.x and check PATH", tool.name, tool.major))
		} else {
			printStatus(r.log, "PASS", tool.name, tool.major+".x")
		}
	}
	if r.ctx.Err() != nil {
		return []error{r.ctx.Err()}
	}
	return problems
}

func (r runner) webSetup(command string) error {
	problems := r.webTools()
	if command == "doctor" || command == "verify web" {
		probe := r
		probe.log = io.Discard
		if err := probe.setup("integration"); err != nil || probe.command(io.Discard, "go", "list", "-deps", ".") != nil {
			problems = append(problems, errors.New("web integration: check Go version and caches and run go mod download"))
		} else {
			printStatus(r.log, "PASS", "web integration Go prerequisites")
		}
	}
	if r.ctx.Err() != nil {
		return r.ctx.Err()
	}
	if len(problems) > 0 {
		return errors.Join(problems...)
	}
	if command == "verify web" {
		if _, _, err := r.sourceState(); err != nil {
			return err
		}
		if err := clearWebDist(); err != nil {
			return fmt.Errorf("prepare web bundle: %w", err)
		}
		return r.installWeb()
	}
	return r.checkWebDependencies()
}

func (r runner) installWeb() error {
	printStatus(r.log, "RUN", "npm ci")
	err := r.webCommand(io.Discard, "", "npm", "ci", "--include=dev", "--no-dry-run", "--prefer-offline", "--no-audit")
	if ctxErr := r.contextError(err); ctxErr != nil {
		return ctxErr
	}
	if err != nil {
		return fmt.Errorf("npm ci: check registry access and web/package-lock.json: %w", err)
	}
	printStatus(r.log, "PASS", "npm ci")
	return r.ctx.Err()
}

func (r runner) checkWebDependencies() error {
	// Ask npm to compare the installed tree with the lock without changing it.
	var out bytes.Buffer
	var delta struct{ Added, Changed, Removed *int }
	err := r.webCommand(&out, "", "npm", "ci", "--include=dev", "--dry-run", "--ignore-scripts", "--offline", "--no-audit", "--json")
	if ctxErr := r.contextError(err); ctxErr != nil {
		return ctxErr
	}
	if err != nil || json.Unmarshal(out.Bytes(), &delta) != nil || delta.Added == nil || delta.Changed == nil || delta.Removed == nil ||
		*delta.Added != 0 || *delta.Changed != 0 || *delta.Removed != 0 {
		if err != nil {
			return fmt.Errorf("missing or stale web dependencies: run npm ci in web/: %w", err)
		}
		return errors.New("missing or stale web dependencies: run npm ci in web/")
	}
	printStatus(r.log, "PASS", "web dependencies")
	return r.ctx.Err()
}

func (r runner) web(command string, args []string) error {
	var file, title string
	if command == "test web" {
		if !filepath.IsLocal(args[0]) || filepath.Clean(args[0]) != args[0] || !regexp.MustCompile(`^[a-zA-Z0-9_./-]+\.(test|spec)\.[jt]sx?$`).MatchString(args[0]) || strings.TrimSpace(args[1]) == "" {
			return errors.New("use a web-relative test file and a literal full title")
		}
		file = filepath.Join("web", args[0])
		if info, err := os.Stat(file); err != nil || !info.Mode().IsRegular() {
			return errors.New("web test file missing")
		}
		var err error
		file, err = filepath.Abs(file)
		if err != nil {
			return err
		}
		title = args[1]
	}
	if err := r.webSetup(command); err != nil {
		return err
	}
	if title != "" {
		return r.webSuite("focused", file, title, "test", "--", file, "-t", "^"+regexp.QuoteMeta(title)+"$")
	}
	if command == "verify web" {
		if err := r.webSuite("ordinary", "", "", "run", "check"); err != nil {
			return err
		}
		if err := r.webArtifact(); err != nil {
			return err
		}
		return r.webSuite("integration", "", "", "run", "integration")
	}
	return r.webSuite("ordinary", "", "", "run", "check:quick")
}

func webFailureStage(script string, output []byte) string {
	stage := script
	combined := false
	// Only surface known npm script headers, never arbitrary log lines.
	// Nested build headers are printed before any inner command runs, so once
	// a combined step is entered its subtler headers cannot prove which
	// inner command failed.
	for line := range strings.Lines(string(output)) {
		switch strings.TrimSpace(line) {
		case "> format:check":
			if !combined {
				stage = "format:check"
			}
		case "> lint":
			if !combined {
				stage = "lint"
			}
		case "> test":
			if !combined {
				stage = "test"
			}
		case "> build":
			combined = true
			stage = "build including generation, type checking and bundling"
		case "> typecheck":
			if !combined {
				combined = true
				if script == "npm run check:quick" {
					stage = "typecheck including generation"
				} else {
					stage = "typecheck"
				}
			}
		}
	}
	return stage
}

func (r runner) webSuite(name, file, title string, args ...string) error {
	report := filepath.Join(r.dir, name+".json")
	script := "npm test"
	if args[0] == "run" {
		script = "npm run " + args[1]
	}
	printStatus(r.log, "RUN", script)
	var output bytes.Buffer
	if err := r.webCommand(&output, report, append([]string{"npm"}, args...)...); err != nil {
		stage := webFailureStage(script, output.Bytes())
		return fmt.Errorf("%s: %s failed, rerun %s in web/ for local diagnostics: %w", name, stage, script, err)
	}
	data, err := os.ReadFile(report)
	if err != nil {
		return fmt.Errorf("%s: missing Vitest report", name)
	}
	if err := checkVitest(r.log, data, file, title); err != nil {
		return fmt.Errorf("%s: %w", name, err)
	}
	printStatus(r.log, "PASS", name)
	return nil
}

type vitestReport struct {
	Success             bool
	NumTotalTests       int
	NumPassedTests      int
	NumFailedTests      int
	NumPendingTests     int
	NumTodoTests        int
	NumFailedTestSuites int
	TestResults         []struct {
		Name, Status     string
		AssertionResults []struct {
			AncestorTitles []string
			Title, Status  string
		}
	}
}

func checkVitest(log io.Writer, data []byte, file, title string) error {
	var report vitestReport
	invalid := errors.New("failed or incomplete Vitest report")
	if json.Unmarshal(data, &report) != nil || !report.Success || report.NumFailedTests != 0 || report.NumFailedTestSuites != 0 {
		return invalid
	}
	passed, skipped, todo, matches := 0, 0, 0, 0
	for i, suite := range report.TestResults {
		if suite.Status != "passed" || suite.Name == "" || (file != "" && suite.Name != file) {
			return invalid
		}
		for j, test := range suite.AssertionResults {
			if test.Title == "" {
				return invalid
			}
			selected := title != "" && strings.Join(append(test.AncestorTitles, test.Title), " > ") == title
			if selected {
				matches++
			}
			switch test.Status {
			case "passed":
				if title != "" && !selected {
					return errors.New("unexpected focused test")
				}
				passed++
			case "skipped", "todo":
				if test.Status == "todo" {
					todo++
				} else {
					skipped++
				}
				if title == "" || selected {
					printStatus(log, "SKIP", fmt.Sprintf("Vitest file %d test %d", i+1, j+1))
				}
			default:
				return invalid
			}
		}
	}
	if passed != report.NumPassedTests || passed+skipped+todo != report.NumTotalTests || skipped != report.NumPendingTests || todo != report.NumTodoTests {
		return invalid
	}
	if title != "" && (matches != 1 || passed != 1) {
		return errors.New("focused test missing, ambiguous or skipped")
	}
	if passed == 0 {
		return errors.New("no passing Vitest tests")
	}
	fmt.Fprintln(log, passed, "passed")
	return nil
}
