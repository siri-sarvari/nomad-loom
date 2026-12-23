package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

const (
	webDistName    = "web/dist"
	webEntryName   = "index.html"
	webManifest    = "manifest.json"
	webFormat      = "loom-web-bundle/v1"
	executableName = "nomad-loom"
)

type bundleFile struct {
	Path   string `json:"path"`
	SHA256 string `json:"sha256"`
}

type bundleManifest struct {
	Format string       `json:"format"`
	Entry  string       `json:"entry"`
	Commit string       `json:"commit"`
	Dirty  bool         `json:"dirty"`
	Files  []bundleFile `json:"files"`
}

// Standalone build performs the full frontend pipeline. The aggregate passes
// reuse because its preceding full web verification built web/dist fresh.
func (r runner) build(reuse bool) error {
	if reuse {
		if err := r.setup("build"); err != nil {
			return err
		}
	} else {
		var problems []error
		problems = append(problems, r.webTools()...)
		if err := r.setup("build"); err != nil {
			problems = append(problems, err)
		}
		if r.ctx.Err() != nil {
			return r.ctx.Err()
		}
		if len(problems) > 0 {
			return errors.Join(problems...)
		}
		if _, _, err := r.sourceState(); err != nil {
			return err
		}
	}
	if err := removeExecutable(); err != nil {
		return fmt.Errorf("prepare executable: %w", err)
	}
	if !reuse {
		if err := clearWebDist(); err != nil {
			return fmt.Errorf("prepare web bundle: %w", err)
		}
		if err := r.installWeb(); err != nil {
			return err
		}
		if err := r.buildWeb(); err != nil {
			return err
		}
	}
	if err := r.webArtifact(); err != nil {
		return err
	}
	if err := r.compileExecutable(); err != nil {
		return err
	}
	fmt.Fprintf(r.log, "executable: ./%s\n", executableName)
	return nil
}

func removeExecutable() error {
	if err := os.Remove(executableName); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

func clearWebDist() error {
	return os.RemoveAll(webDistName)
}

func (r runner) buildWeb() error {
	if err := clearWebDist(); err != nil {
		return fmt.Errorf("fresh web bundle: %w", err)
	}
	const script = "npm run build"
	printStatus(r.log, "RUN", script)
	var output bytes.Buffer
	if err := r.webCommand(&output, "", "npm", "run", "build"); err != nil {
		stage := webFailureStage(script, output.Bytes())
		return fmt.Errorf("build: %s failed, rerun %s in web/ for local diagnostics: %w", stage, script, err)
	}
	printStatus(r.log, "PASS", script)
	return nil
}

func (r runner) compileExecutable() error {
	return r.step("go build", "go", "build", "-tags", "embedded", "-o", executableName, ".")
}

// webArtifact validates a freshly produced bundle and records the reusable
// artifact manifest. It never rebuilds or installs frontend dependencies.
func (r runner) webArtifact() error {
	printStatus(r.log, "RUN", "web bundle")
	files, err := verifyWebBundle(webDistName)
	if err != nil {
		return fmt.Errorf("web bundle: %w", err)
	}
	commit, dirty, err := r.sourceState()
	if err != nil {
		return fmt.Errorf("web bundle: %w", err)
	}
	manifest := bundleManifest{
		Format: webFormat,
		Entry:  webEntryName,
		Commit: commit,
		Dirty:  dirty,
		Files:  files,
	}
	if err := writeBundleManifest(webDistName, manifest); err != nil {
		return fmt.Errorf("web bundle manifest: %w", err)
	}
	printStatus(r.log, "PASS", "web bundle")
	return nil
}

func verifyWebBundle(dir string) ([]bundleFile, error) {
	entry := filepath.Join(dir, webEntryName)
	info, err := os.Lstat(entry)
	if err != nil {
		return nil, fmt.Errorf("missing fresh entry point %s: %w", webEntryName, err)
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("entry point %s is not a regular file", webEntryName)
	}
	html, err := os.ReadFile(entry)
	if err != nil {
		return nil, err
	}
	files, err := readBundleFiles(dir)
	if err != nil {
		return nil, err
	}
	known := make(map[string]bool, len(files))
	for _, file := range files {
		known[file.Path] = true
	}
	if !known[webEntryName] {
		return nil, fmt.Errorf("entry point %s missing from bundle", webEntryName)
	}
	assets := 0
	for _, match := range htmlAsset.FindAllStringSubmatch(string(html), -1) {
		ref := match[1]
		if ref == "" {
			ref = match[2]
		}
		parsed, err := url.Parse(ref)
		if err != nil {
			return nil, fmt.Errorf("invalid local reference %q", ref)
		}
		if parsed.Scheme != "" || parsed.Host != "" || strings.HasPrefix(ref, "//") || strings.HasPrefix(ref, "#") {
			continue
		}
		if parsed.Path == "" {
			continue
		}
		rel, ok := strings.CutPrefix(parsed.Path, "/ui/assets/")
		if !ok {
			return nil, fmt.Errorf("entry references %q outside /ui/assets/", ref)
		}
		rel = "ui/assets/" + rel
		if !fs.ValidPath(rel) {
			return nil, fmt.Errorf("entry references invalid asset path %q", ref)
		}
		if !known[rel] {
			return nil, fmt.Errorf("missing referenced production asset %q", ref)
		}
		assets++
	}
	if assets == 0 {
		return nil, errors.New("entry references no local production assets")
	}
	return files, nil
}

// Match src and href attributes inside HTML tags. Production index.html must
// reference only local /ui/assets/ files and optional external URLs.
var htmlAsset = regexp.MustCompile(`(?is)<[a-z][^>]*?\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')`)

func readBundleFiles(dir string) ([]bundleFile, error) {
	var files []bundleFile
	err := filepath.WalkDir(dir, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			return nil
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("unexpected symlink %q", name)
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return fmt.Errorf("unexpected non-regular file %q", name)
		}
		rel, err := filepath.Rel(dir, name)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		if !fs.ValidPath(rel) {
			return fmt.Errorf("invalid bundle path %q", rel)
		}
		if rel == webManifest {
			return nil
		}
		data, err := os.ReadFile(name)
		if err != nil {
			return err
		}
		sum := sha256.Sum256(data)
		files = append(files, bundleFile{Path: rel, SHA256: hex.EncodeToString(sum[:])})
		return nil
	})
	if err != nil {
		return nil, err
	}
	if len(files) == 0 {
		return nil, errors.New("no production files")
	}
	slices.SortFunc(files, func(a, b bundleFile) int {
		return strings.Compare(a.Path, b.Path)
	})
	return files, nil
}

func loadBundleManifest(dir string) (bundleManifest, error) {
	info, err := os.Lstat(dir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return bundleManifest{}, errors.New("missing web bundle")
		}
		return bundleManifest{}, err
	}
	if !info.IsDir() {
		return bundleManifest{}, fmt.Errorf("web bundle path %s is not a directory", dir)
	}
	data, err := os.ReadFile(filepath.Join(dir, webManifest))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return bundleManifest{}, errors.New("missing web bundle manifest")
		}
		return bundleManifest{}, err
	}
	var manifest bundleManifest
	if err := json.Unmarshal(data, &manifest); err != nil {
		return bundleManifest{}, fmt.Errorf("invalid web bundle manifest: %w", err)
	}
	if manifest.Format != webFormat {
		return bundleManifest{}, fmt.Errorf("unsupported web bundle format %q", manifest.Format)
	}
	if manifest.Entry != webEntryName {
		return bundleManifest{}, fmt.Errorf("unexpected web bundle entry %q", manifest.Entry)
	}
	if !commitPattern.MatchString(manifest.Commit) {
		return bundleManifest{}, fmt.Errorf("invalid web bundle revision %q", manifest.Commit)
	}
	if len(manifest.Files) == 0 {
		return bundleManifest{}, errors.New("web bundle manifest lists no files")
	}
	return manifest, nil
}

var digestPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

// validateBundle verifies a reusable bundle against its manifest and the
// revision under test before the bundle is embedded into the executable.
func validateBundle(dir, expectedCommit string) (bundleManifest, error) {
	manifest, err := loadBundleManifest(dir)
	if err != nil {
		return bundleManifest{}, err
	}
	if manifest.Commit != expectedCommit {
		return bundleManifest{}, fmt.Errorf("web bundle revision %s does not match checked-out revision %s", manifest.Commit, expectedCommit)
	}
	files, err := verifyWebBundle(dir)
	if err != nil {
		return bundleManifest{}, err
	}
	listed := make(map[string]string, len(manifest.Files))
	for _, file := range manifest.Files {
		if file.Path == "" || !fs.ValidPath(file.Path) || file.Path == webManifest {
			return bundleManifest{}, fmt.Errorf("invalid web bundle manifest path %q", file.Path)
		}
		if !digestPattern.MatchString(file.SHA256) {
			return bundleManifest{}, fmt.Errorf("invalid web bundle manifest digest for %q", file.Path)
		}
		if _, duplicate := listed[file.Path]; duplicate {
			return bundleManifest{}, fmt.Errorf("duplicate web bundle manifest path %q", file.Path)
		}
		listed[file.Path] = file.SHA256
	}
	for _, file := range files {
		digest, ok := listed[file.Path]
		if !ok {
			return bundleManifest{}, fmt.Errorf("web bundle has unexpected file %q", file.Path)
		}
		if digest != file.SHA256 {
			return bundleManifest{}, fmt.Errorf("web bundle file %q does not match its manifest digest", file.Path)
		}
		delete(listed, file.Path)
	}
	if len(listed) > 0 {
		var missing []string
		for path := range listed {
			missing = append(missing, path)
		}
		slices.Sort(missing)
		return bundleManifest{}, fmt.Errorf("web bundle is missing manifest file %q", missing[0])
	}
	return manifest, nil
}

func writeBundleManifest(dir string, manifest bundleManifest) error {
	data, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	file, err := os.CreateTemp(dir, ".manifest-")
	if err != nil {
		return err
	}
	temp := file.Name()
	defer os.Remove(temp)
	if _, err := file.Write(data); err != nil {
		file.Close()
		return err
	}
	if err := file.Chmod(0644); err != nil {
		file.Close()
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	return os.Rename(temp, filepath.Join(dir, webManifest))
}

var commitPattern = regexp.MustCompile(`^[0-9a-f]{40}([0-9a-f]{24})?$`)

// sourceState reads the checked-out revision and whether the working tree has
// local changes. Generated outputs are ignored by repository rules.
func (r runner) sourceState() (string, bool, error) {
	var out strings.Builder
	if err := r.command(&out, "git", "rev-parse", "--verify", "HEAD"); err != nil {
		return "", false, fmt.Errorf("identify source commit: install Git and run from a Git checkout with a commit: %w", err)
	}
	commit := strings.TrimSpace(out.String())
	if !commitPattern.MatchString(commit) {
		return "", false, fmt.Errorf("identify source commit: unexpected revision %q", commit)
	}
	out.Reset()
	if err := r.command(&out, "git", "status", "--porcelain", "--untracked-files=normal", "--", "."); err != nil {
		return "", false, fmt.Errorf("check local changes: %w", err)
	}
	return commit, strings.TrimSpace(out.String()) != "", nil
}
