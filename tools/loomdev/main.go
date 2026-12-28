// Command loomdev runs repository checks from the module root.
package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"go/version"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	err := run(ctx, os.Args[1:], os.Stderr, os.Stdout)
	stop()
	if err != nil {
		os.Exit(1)
	}
}

type runner struct {
	ctx context.Context
	dir string
	log io.Writer
}

const usage = `usage: loomdev COMMAND
  doctor
  verify quick | verify all
  verify go [--quick]
  verify web [--quick]
  verify browser [--reuse]
  verify docs
  build
  coverage go
  test go PACKAGE TEST
  test web FILE TITLE
  nomad up | down | reset`

func parseCommand(args []string) string {
	switch len(args) {
	case 1:
		if args[0] == "doctor" || args[0] == "build" {
			return args[0]
		}
	case 2:
		if args[0] == "coverage" && args[1] == "go" {
			return "coverage go"
		}
		if args[0] == "nomad" {
			switch args[1] {
			case "up", "down", "reset":
				return "nomad " + args[1]
			}
		}
		if args[0] == "verify" {
			switch args[1] {
			case "quick", "all", "go", "web", "browser", "docs":
				return "verify " + args[1]
			}
		}
	case 3:
		if args[0] == "verify" {
			if (args[1] == "go" || args[1] == "web") && args[2] == "--quick" {
				return "verify " + args[1] + " --quick"
			}
			if args[1] == "browser" && args[2] == "--reuse" {
				return "verify browser --reuse"
			}
		}
	case 4:
		if args[0] == "test" && (args[1] == "go" || args[1] == "web") {
			return "test " + args[1]
		}
	}
	return ""
}

func run(ctx context.Context, args []string, log, summary io.Writer) error {
	if len(args) == 1 && (args[0] == "--help" || args[0] == "-h" || args[0] == "help") {
		_, err := fmt.Fprintln(summary, usage)
		return err
	}
	command := parseCommand(args)
	var err error
	switch command {
	case "":
		command = "loomdev"
		err = errors.New(usage)
	case "verify quick", "verify all":
		checks := []string{"verify go --quick", "verify web --quick", "verify docs"}
		if command == "verify all" {
			checks = []string{"verify go", "verify web", "verify docs", "build", "verify browser"}
		}
		for _, check := range checks {
			printStatus(log, "RUN", check)
			reuse := command == "verify all" && (check == "build" || check == "verify browser")
			if failure := execute(ctx, check, nil, reuse, log, summary); failure != nil {
				err = fmt.Errorf("%s: %w", check, failure)
				break
			}
			printStatus(log, "PASS", check)
		}
	case "test go", "test web":
		err = execute(ctx, command, args[2:], false, log, summary)
	default:
		err = execute(ctx, command, nil, false, log, summary)
	}
	if err != nil {
		fmt.Fprintln(log, err)
		printStatus(log, "FAIL", command)
	} else {
		printStatus(log, "PASS", command)
	}
	return err
}

func execute(ctx context.Context, command string, args []string, reuseBuildBundle bool, log, summary io.Writer) (err error) {
	if command == "test go" {
		if err := validate(args[0], args[1]); err != nil {
			return err
		}
	}
	if _, err := os.Stat("go.mod"); err != nil {
		return fmt.Errorf("run from the repository root: %w", err)
	}
	if command == "verify docs" {
		return verifyDocs(ctx)
	}
	if strings.HasPrefix(command, "nomad ") {
		r := runner{ctx: ctx, log: log}
		return r.nomad(strings.TrimPrefix(command, "nomad "))
	}
	dir, setupErr := os.MkdirTemp("", "loomdev-")
	if setupErr != nil {
		setupErr = fmt.Errorf("setup: check temporary directory permissions: %w", setupErr)
	} else {
		defer func() { err = errors.Join(err, os.RemoveAll(dir)) }()
	}
	r := runner{ctx, dir, log}
	if command == "doctor" {
		return r.doctor(setupErr)
	}
	if setupErr != nil {
		return setupErr
	}
	if command == "verify web" || command == "verify web --quick" || command == "test web" {
		return r.web(command, args)
	}
	if command == "build" {
		return r.build(reuseBuildBundle)
	}
	if err := r.setup(command); err != nil {
		return fmt.Errorf("setup: %w", err)
	}
	if command == "verify browser" || command == "verify browser --reuse" {
		return r.browser(command, reuseBuildBundle)
	}

	if command == "test go" {
		return r.tests("focused", args[0], args[1])
	}
	if command != "coverage go" {
		if err := r.checks(); err != nil {
			return err
		}
	}
	if command == "verify go --quick" {
		return r.tests("ordinary", "./...", "")
	}
	profile := filepath.Join(dir, "coverage.out")
	if err := r.tests("coverage", "./...", "", "-coverpkg=./...", "-coverprofile="+profile); err != nil {
		return err
	}
	if command == "verify go" {
		if err := r.tests("race", "./...", "", "-race"); err != nil {
			return err
		}
	}
	if err := r.coverageSummary(profile, summary); err != nil {
		return fmt.Errorf("coverage summary: %w", err)
	}
	return nil
}

func (r runner) doctor(tempErr error) error {
	var problems []error
	check := func(scope string, prerequisite error, probe func() error) {
		printStatus(r.log, "RUN", "doctor", scope)
		err := prerequisite
		if err == nil {
			err = probe()
		}
		if err != nil {
			printStatus(r.log, "FAIL", "doctor", scope)
			problems = append(problems, fmt.Errorf("%s: %w", scope, err))
		} else {
			printStatus(r.log, "PASS", "doctor", scope)
		}
	}
	check("go", tempErr, func() error { return r.setup("doctor") })
	check("web", tempErr, func() error { return r.webSetup("doctor") })
	check("browser packages", tempErr, r.checkBrowserPackages)
	check("browser binaries", tempErr, r.checkBrowserBinaries)
	check("browser host prerequisites", tempErr, r.checkBrowserHost)
	check("docs", nil, func() error { return new(docsCheck).discover(r.ctx) })
	check("build", tempErr, func() error {
		_, _, err := r.sourceState()
		return err
	})
	return errors.Join(problems...)
}

func (r runner) checks() error {
	var list strings.Builder
	if err := r.command(&list, "gofmt", "-l", "."); err != nil {
		return err
	}
	if list.Len() > 0 {
		return fmt.Errorf("formatting: run gofmt on these files:\n%s", list.String())
	}
	printStatus(r.log, "PASS", "formatting")
	if err := r.step("build", "go", "build", "-o", os.DevNull, "./..."); err != nil {
		return err
	}
	return r.step("vet", "go", "vet", "./...")
}

func (r runner) setup(command string) error {
	tools := []string{"go"}
	switch command {
	case "test go", "coverage go", "integration", "build", "verify browser", "verify browser --reuse":
	default:
		tools = append(tools, "gofmt")
	}
	full := command == "doctor" || command == "verify go"
	for _, tool := range tools {
		if _, err := exec.LookPath(tool); err != nil {
			return fmt.Errorf("install %s or check PATH: %w", tool, err)
		}
	}
	var out strings.Builder
	if err := r.command(&out, "go", "env", "-json", "GOVERSION", "GOCACHE", "GOMODCACHE", "CGO_ENABLED", "CC"); err != nil {
		return err
	}
	var env struct{ GOVERSION, GOCACHE, GOMODCACHE, CGO_ENABLED, CC string }
	if err := json.Unmarshal([]byte(out.String()), &env); err != nil {
		return err
	}
	if !filepath.IsAbs(env.GOCACHE) {
		return errors.New("set GOCACHE to a writable absolute directory")
	}
	probe, err := os.CreateTemp(env.GOCACHE, "loomdev-")
	if err != nil {
		return fmt.Errorf("allow writes to Go build cache (GOCACHE): %w", err)
	}
	if err := errors.Join(probe.Close(), os.Remove(probe.Name())); err != nil {
		return err
	}
	if info, err := os.Stat(env.GOMODCACHE); err != nil || !info.IsDir() {
		return fmt.Errorf("check GOMODCACHE %q and run go mod download", env.GOMODCACHE)
	}
	out.Reset()
	if err := r.command(&out, "go", "list", "-m", "-f", "{{.GoVersion}}"); err != nil {
		return fmt.Errorf("check Go version against go.mod: %w", err)
	}
	need := "go" + strings.TrimSpace(out.String())
	if !version.IsValid(need) || version.Compare(env.GOVERSION, need) < 0 {
		return fmt.Errorf("install %s or later (found %s)", need, env.GOVERSION)
	}
	printStatus(r.log, "PASS", env.GOVERSION, "and cache paths")
	if !full {
		return nil
	}
	if env.CGO_ENABLED != "1" {
		return errors.New("enable cgo (CGO_ENABLED=1) and install a C compiler for -race")
	}
	if command == "doctor" {
		if err := r.step("offline dependencies", "go", "list", "-deps", "-test", "./..."); err != nil {
			return fmt.Errorf("%w (if modules are missing, run go mod download)", err)
		}
		src := filepath.Join(r.dir, "probe.go")
		// Vary the source so a cached build cannot hide a broken compiler.
		probe := `package main
// static int check(void) { return 1; }
import "C"
func main() { C.check() }
` + "// " + rand.Text()
		if err := os.WriteFile(src, []byte(probe), 0600); err != nil {
			return err
		}
		if err := r.step("race build", "go", "build", "-race", "-o", filepath.Join(r.dir, "probe"), src); err != nil {
			return fmt.Errorf("check race support and C compiler %q: %w", env.CC, err)
		}
	}
	return nil
}

func (r runner) contextError(err error) error {
	if err == nil {
		return nil
	}
	return r.ctx.Err()
}

func (r runner) step(name string, args ...string) error {
	printStatus(r.log, "RUN", name)
	if err := r.command(io.Discard, args...); err != nil {
		return fmt.Errorf("%s: %w", name, err)
	}
	printStatus(r.log, "PASS", name)
	return nil
}

func (r runner) command(stdout io.Writer, args ...string) error {
	return r.runIn("", nil, stdout, args...)
}

func (r runner) runIn(dir string, env []string, stdout io.Writer, args ...string) error {
	env = append([]string{"GOFLAGS=-mod=readonly", "GOWORK=off", "GOTOOLCHAIN=local", "GOPROXY=off", "GONOPROXY=none", "TMPDIR=" + r.dir}, env...)
	return r.runProcess(dir, env, stdout, args...)
}

func (r runner) externalCommand(stdout io.Writer, args ...string) error {
	return r.runProcess("", nil, stdout, args...)
}

func (r runner) runProcess(dir string, env []string, stdout io.Writer, args ...string) error {
	ctx, cancel := context.WithTimeout(r.ctx, 15*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, args[0], args[1:]...)
	cmd.Dir = dir
	cmd.Stdout, cmd.Stderr = stdout, r.log
	cmd.Env = append(cmd.Environ(), env...)
	cmd.WaitDelay = 2 * time.Second
	if err := processGroup(cmd); err != nil {
		return err
	}
	err := cmd.Run()
	if ctx.Err() != nil {
		return fmt.Errorf("%s: %w", args[0], ctx.Err())
	}
	if err != nil {
		return fmt.Errorf("%s: %w", args[0], err)
	}
	return nil
}
