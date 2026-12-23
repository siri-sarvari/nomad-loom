package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

var requiredBrowserProjects = []string{"chromium", "firefox", "webkit"}

// browser verifies the embedded application in real browsers. A standalone run
// builds a fresh production bundle and executable unless --reuse verifies an
// existing bundle. The aggregate profile reuses the executable built by build.
func (r runner) browser(command string, reuseExecutable bool) error {
	reuseBundle := command == "verify browser --reuse"
	if reuseExecutable && reuseBundle {
		return errors.New("reuse options are mutually exclusive")
	}
	var problems []error
	problems = append(problems, r.webTools()...)
	if r.ctx.Err() != nil {
		return r.ctx.Err()
	}
	if len(problems) > 0 {
		return errors.Join(problems...)
	}

	var manifest bundleManifest
	switch {
	case reuseExecutable:
		var err error
		manifest, err = r.builtArtifact()
		if err != nil {
			return fmt.Errorf("artifact: %w", err)
		}
		if err := r.checkBrowserPrerequisites(); err != nil {
			return err
		}
	case reuseBundle:
		if err := r.checkWebDependencies(); err != nil {
			return err
		}
		if err := r.checkBrowserPrerequisites(); err != nil {
			return err
		}
		var err error
		manifest, err = r.reusedBundle()
		if err != nil {
			return fmt.Errorf("web bundle: %w", err)
		}
		printStatus(r.log, "PASS", "web bundle (reused)")
		if err := removeExecutable(); err != nil {
			return fmt.Errorf("prepare executable: %w", err)
		}
		if err := r.compileExecutable(); err != nil {
			return err
		}
	default:
		if _, _, err := r.sourceState(); err != nil {
			return err
		}
		if err := r.installWeb(); err != nil {
			return err
		}
		if err := r.checkBrowserPrerequisites(); err != nil {
			return err
		}
		if err := removeExecutable(); err != nil {
			return fmt.Errorf("prepare executable: %w", err)
		}
		if err := clearWebDist(); err != nil {
			return fmt.Errorf("prepare web bundle: %w", err)
		}
		if err := r.buildWeb(); err != nil {
			return err
		}
		if err := r.webArtifact(); err != nil {
			return err
		}
		var err error
		manifest, err = loadBundleManifest(webDistName)
		if err != nil {
			return fmt.Errorf("web bundle: %w", err)
		}
		if err := r.compileExecutable(); err != nil {
			return err
		}
	}

	r.reportArtifact(manifest)
	if err := r.taggedServing(); err != nil {
		return err
	}
	return r.browserSuite()
}

func (r runner) reportArtifact(manifest bundleManifest) {
	dirty := ""
	if manifest.Dirty {
		dirty = ", local changes"
	}
	fmt.Fprintf(r.log, "artifact: ./%s (web bundle revision %s%s)\n", executableName, manifest.Commit, dirty)
}

func (r runner) builtArtifact() (bundleManifest, error) {
	info, err := os.Lstat(executableName)
	if err != nil || !info.Mode().IsRegular() || info.Mode()&0o111 == 0 {
		return bundleManifest{}, fmt.Errorf("missing built executable ./%s; run go run ./tools/loomdev build", executableName)
	}
	commit, dirty, err := r.sourceState()
	if err != nil {
		return bundleManifest{}, err
	}
	manifest, err := validateBundle(webDistName, commit)
	if err != nil {
		return bundleManifest{}, err
	}
	if manifest.Dirty != dirty {
		return bundleManifest{}, errors.New("web bundle local-change state does not match the checked-out revision")
	}
	return manifest, nil
}

func (r runner) reusedBundle() (bundleManifest, error) {
	commit, dirty, err := r.sourceState()
	if err != nil {
		return bundleManifest{}, err
	}
	if dirty {
		return bundleManifest{}, errors.New("working tree has local changes; run without --reuse to build and test a fresh bundle")
	}
	manifest, err := validateBundle(webDistName, commit)
	if err != nil {
		return bundleManifest{}, err
	}
	if manifest.Dirty {
		return bundleManifest{}, errors.New("reused web bundle was built with local changes")
	}
	return manifest, nil
}

func (r runner) checkBrowserPrerequisites() error {
	checks := []struct {
		name  string
		probe func() error
	}{
		{"browser packages", r.checkBrowserPackages},
		{"browser binaries", r.checkBrowserBinaries},
		{"browser host prerequisites", r.checkBrowserHost},
	}
	var problems []error
	for _, check := range checks {
		if r.ctx.Err() != nil {
			return r.ctx.Err()
		}
		printStatus(r.log, "RUN", check.name)
		err := check.probe()
		if ctxErr := r.contextError(err); ctxErr != nil {
			return ctxErr
		}
		if err == nil {
			printStatus(r.log, "PASS", check.name)
			continue
		}
		printStatus(r.log, "FAIL", check.name)
		problems = append(problems, fmt.Errorf("%s: %w", check.name, err))
	}
	if len(problems) > 0 {
		return errors.Join(problems...)
	}
	return r.ctx.Err()
}

func (r runner) checkBrowserPackages() error {
	var out strings.Builder
	err := r.webCommand(&out, "", "node", "browser/inspect.mjs", "packages")
	if ctxErr := r.contextError(err); ctxErr != nil {
		return ctxErr
	}
	if err != nil {
		return fmt.Errorf("run npm ci in web/ with Node.js v24.x and npm 11.x to install pinned Playwright and axe-core packages: %w", err)
	}
	var versions map[string]string
	if err := json.Unmarshal([]byte(out.String()), &versions); err != nil {
		return errors.New("unexpected browser package inspection output; run npm ci in web/")
	}
	for _, name := range []string{"@playwright/test", "@axe-core/playwright", "axe-core"} {
		if strings.TrimSpace(versions[name]) == "" {
			return fmt.Errorf("install pinned packages with npm ci in web/ (missing %s)", name)
		}
	}
	return r.ctx.Err()
}

func (r runner) checkBrowserBinaries() error {
	var out strings.Builder
	err := r.webCommand(&out, "", "node", "browser/inspect.mjs", "binaries")
	if ctxErr := r.contextError(err); ctxErr != nil {
		return ctxErr
	}
	if err != nil {
		return fmt.Errorf("with browser packages installed, run npx playwright install chromium firefox webkit in web/: %w", err)
	}
	var binaries map[string]struct {
		Installed bool `json:"installed"`
	}
	if err := json.Unmarshal([]byte(out.String()), &binaries); err != nil {
		return errors.New("unexpected browser binary inspection output; run npx playwright install chromium firefox webkit in web/")
	}
	var missing []string
	for _, project := range requiredBrowserProjects {
		entry, ok := binaries[project]
		if !ok || !entry.Installed {
			missing = append(missing, project)
			continue
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("install missing browsers explicitly with (cd web && npx playwright install chromium firefox webkit): %s", strings.Join(missing, ", "))
	}
	return r.ctx.Err()
}

func (r runner) checkBrowserHost() error {
	var out bytes.Buffer
	err := r.webCommand(&out, "", "node", "node_modules/@playwright/test/cli.js", "install-deps", "--dry-run", "chromium", "firefox", "webkit")
	if ctxErr := r.contextError(err); ctxErr != nil {
		return ctxErr
	}
	if err != nil {
		return fmt.Errorf("with browser packages installed, run npx playwright install-deps chromium firefox webkit in web/: %w", err)
	}
	return r.ctx.Err()
}

func (r runner) taggedServing() error {
	return r.step("embedded serving", "go", "test", "-tags", "embedded", "-count=1", "./web")
}

func (r runner) browserSuite() error {
	executable, err := filepath.Abs(executableName)
	if err != nil {
		return err
	}
	report := filepath.Join(r.dir, "browser.json")
	const script = "npm run browser"
	printStatus(r.log, "RUN", script)
	var output bytes.Buffer
	err = r.webCommandEnv(&output, report, []string{"LOOM_BROWSER_EXECUTABLE=" + executable}, "npm", "run", "browser")
	if r.ctx.Err() != nil {
		return r.ctx.Err()
	}
	data, readErr := os.ReadFile(report)
	var reportErr error
	if readErr == nil {
		reportErr = checkPlaywright(r.log, data)
	}
	if err != nil {
		if reportErr != nil {
			return fmt.Errorf("browser: %s failed: %v; rerun %s in web/ for local diagnostics: %w", script, reportErr, script, err)
		}
		return fmt.Errorf("browser: %s failed, rerun %s in web/ for local diagnostics: %w", script, script, err)
	}
	if readErr != nil {
		return fmt.Errorf("browser: missing Playwright report; rerun %s in web/ for local diagnostics", script)
	}
	if reportErr != nil {
		return fmt.Errorf("browser: %w; rerun %s in web/ for local diagnostics", reportErr, script)
	}
	printStatus(r.log, "PASS", "browser tests")
	return nil
}

type playwrightReport struct {
	Config *struct {
		Projects []struct {
			Name string `json:"name"`
		} `json:"projects"`
	} `json:"config"`
	Suites []playwrightSuite `json:"suites"`
	Errors []json.RawMessage `json:"errors"`
	Stats  *struct {
		Expected   *int `json:"expected"`
		Unexpected *int `json:"unexpected"`
		Flaky      *int `json:"flaky"`
		Skipped    *int `json:"skipped"`
	} `json:"stats"`
}

type playwrightSuite struct {
	Title  string            `json:"title"`
	File   string            `json:"file"`
	Specs  []playwrightSpec  `json:"specs"`
	Suites []playwrightSuite `json:"suites"`
}

type playwrightSpec struct {
	Title string           `json:"title"`
	Tests []playwrightTest `json:"tests"`
}

type playwrightTest struct {
	ProjectName string             `json:"projectName"`
	Status      string             `json:"status"`
	Results     []playwrightResult `json:"results"`
}

type playwrightResult struct {
	Status string `json:"status"`
}

type playwrightCounts struct {
	passed, skipped, failed int
}

// checkPlaywright verifies a complete Playwright JSON report. It publishes
// only static test titles and project names, never raw child output or errors.
func checkPlaywright(log io.Writer, data []byte) error {
	var report playwrightReport
	if err := json.Unmarshal(data, &report); err != nil {
		return errors.New("invalid Playwright report")
	}
	if report.Config == nil || report.Stats == nil ||
		report.Stats.Expected == nil || report.Stats.Unexpected == nil ||
		report.Stats.Flaky == nil || report.Stats.Skipped == nil {
		return errors.New("incomplete Playwright report")
	}
	if len(report.Errors) > 0 {
		return errors.New("browser report contains top-level errors")
	}
	projects := make(map[string]bool, len(report.Config.Projects))
	for _, project := range report.Config.Projects {
		if project.Name != "" {
			projects[project.Name] = true
		}
	}
	counts := make(map[string]*playwrightCounts)
	var order []string
	var title func([]string, playwrightSuite, *playwrightSpec)
	totalFailed := 0
	invalid := errors.New("invalid Playwright report")
	title = func(path []string, suite playwrightSuite, spec *playwrightSpec) {
		if spec.Title == "" || len(spec.Tests) == 0 {
			counts[""] = nil
			return
		}
		parts := append(append([]string{}, path...), spec.Title)
		fullTitle := strings.Join(parts, " › ")
		for _, test := range spec.Tests {
			if test.ProjectName == "" || len(test.Results) == 0 {
				counts[""] = nil
				return
			}
			if _, ok := counts[test.ProjectName]; !ok {
				counts[test.ProjectName] = &playwrightCounts{}
				order = append(order, test.ProjectName)
			}
			current := counts[test.ProjectName]
			switch test.Status {
			case "expected":
				if test.Results[len(test.Results)-1].Status != "passed" {
					counts[""] = nil
					return
				}
				current.passed++
			case "skipped":
				current.skipped++
				printStatus(log, "SKIP", fmt.Sprintf("browser %s: %s", test.ProjectName, fullTitle))
			case "unexpected":
				current.failed++
				totalFailed++
				printStatus(log, "FAIL", fmt.Sprintf("browser %s: %s", test.ProjectName, fullTitle))
			case "flaky":
				current.failed++
				totalFailed++
				printStatus(log, "FAIL", fmt.Sprintf("browser %s: %s (flaky)", test.ProjectName, fullTitle))
			default:
				counts[""] = nil
				return
			}
			for _, result := range test.Results {
				if result.Status == "interrupted" {
					totalFailed++
					return
				}
			}
		}
	}
	var walk func([]string, []playwrightSuite)
	walk = func(path []string, suites []playwrightSuite) {
		for _, suite := range suites {
			next := path
			if suite.Title != "" && suite.Title != suite.File {
				next = append(append([]string{}, path...), suite.Title)
			}
			for i := range suite.Specs {
				title(next, suite, &suite.Specs[i])
			}
			walk(next, suite.Suites)
		}
	}
	walk(nil, report.Suites)
	if _, ok := counts[""]; ok {
		return invalid
	}
	if len(order) == 0 {
		return errors.New("no browser tests ran")
	}
	passed, skipped, failed := 0, 0, 0
	for _, project := range order {
		if !projects[project] {
			return fmt.Errorf("Playwright report names unknown project %q", project)
		}
		count := counts[project]
		passed += count.passed
		skipped += count.skipped
		failed += count.failed
	}
	if *report.Stats.Expected != passed || *report.Stats.Skipped != skipped ||
		*report.Stats.Unexpected != failed || *report.Stats.Flaky != 0 || totalFailed != failed {
		return errors.New("incomplete Playwright report")
	}
	if failed > 0 {
		return errors.New("browser tests failed")
	}
	for _, project := range requiredBrowserProjects {
		if !projects[project] {
			return fmt.Errorf("missing required Playwright project %q", project)
		}
		count := counts[project]
		if count == nil || count.passed+count.skipped == 0 {
			return fmt.Errorf("Playwright project %q ran no tests", project)
		}
		if count.passed == 0 {
			return fmt.Errorf("Playwright project %q skipped all tests", project)
		}
		fmt.Fprintf(log, "%s: %d passed, %d skipped\n", project, count.passed, count.skipped)
	}
	fmt.Fprintf(log, "%d passed, %d skipped\n", passed, skipped)
	return nil
}
