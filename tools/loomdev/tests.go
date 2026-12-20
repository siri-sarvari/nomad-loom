package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"regexp"
	"strings"
	"unicode"
)

func validate(pkg, target string) error {
	if pkg != "." && (!strings.HasPrefix(pkg, "./") || !fs.ValidPath(pkg[2:]) || strings.Contains(pkg, "..") || strings.ContainsAny(pkg, "\\@:*?[] ") || pkg == "./.") {
		return errors.New("select one local package (. or ./path), patterns are unsupported")
	}
	// Go treats a named .go file as a synthetic package, bypassing its siblings.
	info, err := os.Stat(pkg)
	if err != nil {
		return fmt.Errorf("check package directory: %w", err)
	}
	if !info.IsDir() {
		return errors.New("select a package directory, not a file")
	}
	name, _, _ := strings.Cut(target, "/")
	if !regexp.MustCompile(`^Test([A-Z0-9_][a-zA-Z0-9_]*)?$`).MatchString(name) || strings.IndexFunc(target, unicode.IsSpace) >= 0 || strings.HasSuffix(target, "/") || strings.Contains(target, "//") {
		return errors.New("use a literal TestName[/child] as printed by Go, without empty segments or patterns")
	}
	return nil
}

func (r runner) tests(label, pkg, target string, flags ...string) error {
	args := append([]string{"go", "test", "-json", "-count=1"}, flags...)
	if target != "" {
		// Go matches each slash-delimited component independently.
		parts := strings.Split(target, "/")
		for i, s := range parts {
			parts[i] = "^" + regexp.QuoteMeta(s) + "$"
		}
		args = append(args, "-run="+strings.Join(parts, "/"))
	}
	fmt.Fprintln(r.log, "RUN", label, pkg, target, "(fresh)")
	var list strings.Builder
	if err := r.command(&list, "go", "list", pkg); err != nil {
		return fmt.Errorf("%s package discovery: %w", label, err)
	}
	file, err := os.CreateTemp(r.dir, "events-")
	if err != nil {
		return err
	}
	defer file.Close()
	status := r.command(file, append(args, pkg)...)
	if _, err := file.Seek(0, 0); err != nil {
		return err
	}
	evidence := results(file, strings.Fields(list.String()), target, r.log, status != nil)
	if status != nil || evidence != nil {
		return fmt.Errorf("%s: %w", label, errors.Join(status, evidence))
	}
	fmt.Fprintln(r.log, "PASS", label)
	return nil
}

type event struct{ Action, Package, Test, Output, FailedBuild string }

func results(input io.Reader, expected []string, target string, log io.Writer, verbose bool) error {
	// A package and its tests have independent lifetimes in interleaved streams.
	type key struct{ pkg, test string }
	states := map[key]string{}
	var passed, skipped, failed, packages int
	var matched bool
	for _, pkg := range expected {
		states[key{pkg: pkg}] = "pending"
	}
	var failure error
	defer func() {
		unit := "packages"
		if packages == 1 {
			unit = "package"
		}
		fmt.Fprintf(log, "%d %s, %d passed, %d skipped, %d failed (including subtests)\n", packages, unit, passed, skipped, failed)
	}()
	scan := bufio.NewScanner(input)
	for scan.Scan() {
		var e event
		if err := json.Unmarshal(scan.Bytes(), &e); err != nil {
			return fmt.Errorf("malformed test event: %w", err)
		}
		k := key{e.Package, e.Test}
		p := key{pkg: e.Package}
		switch e.Action {
		case "build-output", "output":
			if verbose {
				fmt.Fprint(log, e.Output)
			}
			continue
		case "build-fail":
			return errors.New("test build failed")
		case "pause", "cont", "attr", "artifact", "bench":
			continue
		}
		if e.Package == "" || (e.Test != "" && states[p] != "start") {
			return fmt.Errorf("invalid test event: %+v", e)
		}
		switch e.Action {
		case "start":
			if e.Test != "" || states[k] != "pending" {
				return fmt.Errorf("unexpected package start: %+v", e)
			}
		case "run":
			if e.Test == "" || states[k] != "" {
				return fmt.Errorf("invalid start: %+v", e)
			}
		case "pass", "skip", "fail":
			if states[k] != "start" && states[k] != "run" {
				return fmt.Errorf("missing start: %+v", e)
			}
			if e.Test == "" {
				packages++
				if e.Action == "fail" {
					if e.FailedBuild != "" {
						return fmt.Errorf("test build failed: %s", e.FailedBuild)
					}
					failure = fmt.Errorf("package failed: %s", e.Package)
				}
				if e.Action == "skip" {
					if target != "" {
						failure = fmt.Errorf("no match in skipped package %s", e.Package)
					}
					fmt.Fprintln(log, "SKIP package", e.Package)
				}
			} else {
				switch e.Action {
				case "pass":
					passed++
					if e.Test == target {
						matched = true
					}
				case "fail":
					failed++
				case "skip":
					skipped++
					fmt.Fprintln(log, "SKIP", e.Package, e.Test)
					if e.Test == target {
						failure = fmt.Errorf("required test %q skipped", target)
					}
				}
			}
		default:
			return fmt.Errorf("unsupported test event %q", e.Action)
		}
		states[k] = e.Action
	}
	if err := scan.Err(); err != nil {
		return fmt.Errorf("incomplete test stream: %w", err)
	}
	if failure != nil {
		return failure
	}
	for k, state := range states {
		if state == "pending" || state == "start" || state == "run" {
			return fmt.Errorf("incomplete results for %s %s", k.pkg, k.test)
		}
	}
	if packages == 0 {
		return errors.New("incomplete results: no packages")
	}
	if failed > 0 {
		return errors.New("test failures")
	}
	if target != "" && !matched {
		return fmt.Errorf("no match for exact test %q: check the package and test path", target)
	}
	if passed+skipped == 0 {
		return errors.New("incomplete results: no tests ran")
	}
	return nil
}
