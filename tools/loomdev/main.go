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

func run(ctx context.Context, args []string, log, summary io.Writer) error {
	command := "loomdev"
	wantArgs := 0
	switch {
	case len(args) > 0 && args[0] == "doctor":
		command, wantArgs = "doctor", 1
	case len(args) >= 2 && args[0] == "verify" && (args[1] == "docs" || args[1] == "quick" || args[1] == "coverage" || args[1] == "all"):
		command, wantArgs = "verify "+args[1], 2
	case len(args) >= 2 && args[0] == "verify" && args[1] == "web":
		command, wantArgs = "verify web", 2
		if len(args) == 3 && args[2] == "--quick" {
			command, wantArgs = "verify web --quick", 3
		}
	case len(args) >= 2 && args[0] == "test" && args[1] == "web":
		command, wantArgs = "test web", 4
	case len(args) > 0 && args[0] == "test":
		command, wantArgs = "test", 3
	}
	var err error
	if wantArgs == 0 || len(args) != wantArgs {
		err = errors.New("usage: loomdev doctor | verify docs | verify web [--quick] | test web FILE TITLE | verify quick | verify coverage | verify all | test ./package TestName[/child]")
	} else {
		err = execute(ctx, command, args, log, summary)
	}
	if err != nil {
		fmt.Fprintln(log, err)
		fmt.Fprintln(log, "FAIL", command)
	} else {
		fmt.Fprintln(log, "PASS", command)
	}
	return err
}

func execute(ctx context.Context, command string, args []string, log, summary io.Writer) (err error) {
	if command == "test" {
		if err := validate(args[1], args[2]); err != nil {
			return err
		}
	}
	if _, err := os.Stat("go.mod"); err != nil {
		return fmt.Errorf("run from the repository root: %w", err)
	}
	if command == "verify docs" {
		return verifyDocs(ctx)
	}
	dir, err := os.MkdirTemp("", "loomdev-")
	if err != nil {
		return fmt.Errorf("setup: check temporary directory permissions: %w", err)
	}
	defer func() { err = errors.Join(err, os.RemoveAll(dir)) }()
	r := runner{ctx, dir, log}
	switch command {
	case "doctor":
		fmt.Fprintln(log, "Go:")
		goErr := r.setup(command)
		fmt.Fprintln(log, "Web:")
		return errors.Join(goErr, r.webSetup(command))
	case "verify web", "verify web --quick", "test web":
		return r.web(command, args[2:])
	}
	if err := r.setup(command); err != nil {
		return fmt.Errorf("setup: %w", err)
	}

	if command == "test" {
		return r.tests("focused", args[1], args[2])
	}
	if command != "verify coverage" {
		if err := r.checks(); err != nil {
			return err
		}
	}
	if command == "verify quick" {
		return r.tests("ordinary", "./...", "")
	}
	profile := filepath.Join(dir, "coverage.out")
	if err := r.tests("coverage", "./...", "", "-coverpkg=./...", "-coverprofile="+profile); err != nil {
		return err
	}
	if command == "verify all" {
		if err := r.tests("race", "./...", "", "-race"); err != nil {
			return err
		}
	}
	if err := r.coverageSummary(profile, summary); err != nil {
		return fmt.Errorf("coverage summary: %w", err)
	}
	return nil
}

func (r runner) checks() error {
	var list strings.Builder
	if err := r.command(&list, "gofmt", "-l", "."); err != nil {
		return err
	}
	if list.Len() > 0 {
		return fmt.Errorf("formatting: run gofmt on these files:\n%s", list.String())
	}
	fmt.Fprintln(r.log, "PASS formatting")
	if err := r.step("build", "go", "build", "-o", os.DevNull, "./..."); err != nil {
		return err
	}
	return r.step("vet", "go", "vet", "./...")
}

func (r runner) setup(command string) error {
	tools := []string{"go"}
	if command != "test" && command != "verify coverage" && command != "integration" {
		tools = append(tools, "gofmt")
	}
	full := command == "doctor" || command == "verify all"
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
	fmt.Fprintln(r.log, "PASS", env.GOVERSION, "and cache paths")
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

func (r runner) step(name string, args ...string) error {
	fmt.Fprintln(r.log, "RUN", name)
	if err := r.command(io.Discard, args...); err != nil {
		return fmt.Errorf("%s: %w", name, err)
	}
	fmt.Fprintln(r.log, "PASS", name)
	return nil
}

func (r runner) command(stdout io.Writer, args ...string) error {
	return r.runIn("", nil, stdout, args...)
}

func (r runner) runIn(dir string, env []string, stdout io.Writer, args ...string) error {
	ctx, cancel := context.WithTimeout(r.ctx, 15*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, args[0], args[1:]...)
	cmd.Dir = dir
	cmd.Stdout, cmd.Stderr = stdout, r.log
	cmd.Env = append(cmd.Environ(), "GOFLAGS=-mod=readonly", "GOWORK=off", "GOTOOLCHAIN=local", "GOPROXY=off", "GONOPROXY=none", "TMPDIR="+r.dir)
	cmd.Env = append(cmd.Env, env...)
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
