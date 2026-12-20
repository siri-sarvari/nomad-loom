package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"go/ast"
	"go/doc"
	"go/parser"
	"go/token"
	"go/types"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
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
	discovery := []string{"go", "list", "-json=ImportPath,Dir,TestGoFiles,XTestGoFiles"}
	if slices.Contains(flags, "-race") {
		discovery = append(discovery, "-race")
	}
	if err := r.command(&list, append(discovery, pkg)...); err != nil {
		return fmt.Errorf("%s package discovery: %w", label, err)
	}
	var expected []packageInfo
	dec := json.NewDecoder(strings.NewReader(list.String()))
	for {
		var info packageInfo
		if err := dec.Decode(&info); err == io.EOF {
			break
		} else if err != nil {
			return fmt.Errorf("%s package discovery: %w", label, err)
		}
		expected = append(expected, info)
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
	evidence := results(file, expected, target, r.log, status != nil)
	if status != nil || evidence != nil {
		return fmt.Errorf("%s: %w", label, errors.Join(status, evidence))
	}
	fmt.Fprintln(r.log, "PASS", label)
	return nil
}

type packageInfo struct {
	ImportPath, Dir           string
	TestGoFiles, XTestGoFiles []string
}

var testName = regexp.MustCompile(`^(Test|Fuzz)($|[^\p{Ll}])`)

// Only inspect silent packages. Even go test -list runs TestMain, which
// can exit successfully without calling m.Run. Go selects files and
// validates signatures. Benchmarks and examples without output don't run.
func (pkg packageInfo) checkSilent() error {
	for _, name := range slices.Concat(pkg.TestGoFiles, pkg.XTestGoFiles) {
		f, err := parser.ParseFile(token.NewFileSet(), filepath.Join(pkg.Dir, name), nil, parser.ParseComments|parser.SkipObjectResolution)
		if err != nil {
			return err
		}
		missing := func(test string) error {
			return fmt.Errorf("incomplete results for %s: no tests ran despite %s; check that TestMain calls m.Run()", pkg.ImportPath, test)
		}
		for _, decl := range f.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Recv != nil || !testName.MatchString(fn.Name.Name) {
				continue
			}
			if fn.Name.Name == "TestMain" && len(fn.Type.Params.List) == 1 {
				// TestMain(*testing.T) is an ordinary test.
				arg := fn.Type.Params.List[0].Type
				if typ := types.ExprString(arg); strings.HasSuffix(typ, ".M") || typ == "*M" {
					continue
				}
			}
			return missing(fn.Name.Name)
		}
		for _, ex := range doc.Examples(f) {
			if ex.Output != "" || ex.EmptyOutput {
				return missing("Example" + ex.Name)
			}
		}
	}
	return nil
}

type event struct{ Action, Package, Test, Output, FailedBuild string }

func results(input io.Reader, expected []packageInfo, target string, log io.Writer, verbose bool) error {
	// A package and its tests have independent lifetimes in interleaved streams.
	type key struct{ pkg, test string }
	states := map[key]string{}
	var passed, skipped, failed, packages int
	ran := make(map[string]bool)
	var matched bool
	for _, pkg := range expected {
		states[key{pkg: pkg.ImportPath}] = "pending"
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
			ran[e.Package] = true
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
	if target == "" {
		for _, pkg := range expected {
			if !ran[pkg.ImportPath] {
				if err := pkg.checkSilent(); err != nil {
					return err
				}
			}
		}
	}
	if passed == 0 && skipped > 0 {
		return errors.New("all tests skipped: check skip conditions")
	}
	if passed+skipped == 0 {
		return errors.New("incomplete results: no tests ran")
	}
	return nil
}
