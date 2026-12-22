//go:build unix

package main

import (
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const (
	guide      = "docs/A Guide.md"
	record     = decisions + "/0042-storage.md"
	row        = "| Storage | [0042 — Storage](0042-storage.md) |\n"
	indexTable = "| Topic | Decision record |\n| --- | --- |\n"
	mapTable   = `## Document Map

### Guides

| Document | Responsibility |
| --- | --- |
| [Home](../README.md) | Intro |
| [Guide](A%20Guide.md) | Setup |
| [Map](README.md) | Navigation |
| [Decisions](architecture/decisions/README.md) | Rationale |
| [Skills](../.agents/skills/) | Agents |
`
)

func docsWorkspace(t *testing.T) {
	t.Helper()
	fixtureModule(t)
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", home)
	isolateGit(t)
}

func isolateGit(t *testing.T) {
	t.Helper()
	// Even after Chdir, Git can still use the caller's worktree or index.
	for _, entry := range os.Environ() {
		key, _, _ := strings.Cut(entry, "=")
		if strings.HasPrefix(key, "GIT_") {
			t.Setenv(key, "")
			if err := os.Unsetenv(key); err != nil {
				t.Fatal(err)
			}
		}
	}
	dir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_CEILING_DIRECTORIES", filepath.Dir(dir))
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
}

func docsGit(t *testing.T, args ...string) {
	t.Helper()
	if out, err := exec.Command("git", args...).CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v: %s", args, err, out)
	}
}

func docsFixture(t *testing.T) {
	t.Helper()
	docsWorkspace(t)
	trackDocs(t)
}

func trackDocs(t *testing.T) {
	t.Helper()
	docsGit(t, "init", "-q")
	for name, body := range map[string]string{
		"README.md":                            "# Start\n[Guide][ref] [here](#start) [directory](docs/)\n\n[ref]: docs/A%20Guide.md#caf%C3%A9--%E6%9D%B1%E4%BA%AC-go_now\n",
		guide:                                  "## **Café** &amp; [東京](../README.md) `Go_Now!`\n## One\n## One-1\n## One\n[duplicate](#one-2)\n\n![image](../image.png#ignored)\n",
		"image.png":                            "fixture",
		documentMap:                            mapTable,
		decisionIndex:                          indexTable + row,
		record:                                 "# ADR-0042 — Storage\n",
		skills + "/sample/references/check.md": "[home](../../../../README.md)",
		".github/pull_request_template.md":     "[URL](https://example.org) [CDN](//example.org) [email](mailto:a@example.org)",
		"docs/testdata/example.md":             "`[bad](missing)`\n\n~~~md\n[bad](missing)\n~~~\n",
	} {
		if err := os.MkdirAll(filepath.Dir(name), 0700); err != nil {
			t.Fatal(err)
		}
		write(t, name, body)
	}
	docsGit(t, "add", ".")
}

func docsVerdict(t *testing.T, want ...string) string {
	t.Helper()
	var log strings.Builder
	err := run(t.Context(), []string{"verify", "docs"}, &log, io.Discard)
	out := log.String()
	if len(want) == 0 {
		if err != nil || out != "PASS verify docs\n" {
			t.Fatal(out)
		}
	} else {
		if err == nil || !strings.HasSuffix(out, "FAIL verify docs\n") {
			t.Fatal(out)
		}
		for _, part := range want {
			if !strings.Contains(out, part) {
				t.Errorf("missing %q in %s", part, out)
			}
		}
	}
	return out
}

func TestVerifyDocs(t *testing.T) {
	docsFixture(t)
	docsVerdict(t)
	for _, tc := range []struct{ name, file, body, want string }{
		{"changed heading", guide, "# New", "README.md:2: heading:"},
		{"case", "README.md", "[guide](docs/a%20Guide.md)", "spelling and case"},
		{"image", guide, "![alt](../lost.png)", "lost.png"},
		{"escape", guide, "[out](%2e%2e/../outside)", "inside checkout"},
		{"skill", skills + "/sample/references/check.md", "[x](#oops)", "check.md:1: heading:"},
		{"template", ".github/pull_request_template.md", "[x](missing)", "template.md:1: local link:"},
		{"map prose", documentMap, strings.Replace(mapTable, "[Home](../README.md)", "Home", 1) + "\n[Home](../README.md)", "missing entry for \"README.md\""},
		{"collection", documentMap, strings.Replace(mapTable, "[Skills](../.agents/skills/)", "Skills", 1), "missing collection"},
		{"missing ADR", decisionIndex, indexTable, "missing entry for"},
		{"repeated ADR", decisionIndex, indexTable + row + row, "README.md:4: ADR index: "},
		{"dangling ADR", decisionIndex, indexTable + row + "| Extra | [0002](0002-gone.md) |", "0002-gone.md"},
		{"index number", decisionIndex, indexTable + strings.Replace(row, "0042", "0043", 1), "0043"},
		{"title number", record, "# ADR-0043 — Storage", "expected ADR-0042"},
		{"short number", record, "# ADR-042 — Storage", "expected ADR-0042"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			defer docsGit(t, "restore", "--worktree", "--", tc.file)
			write(t, tc.file, tc.body)
			docsVerdict(t, tc.want)
		})
	}
	docsVerdict(t)
}

func TestDocsCombined(t *testing.T) {
	docsFixture(t)
	write(t, "docs/new.md", "# New")
	docsGit(t, "add", "docs/new.md")
	docsVerdict(t, "missing entry for \"docs/new.md\"")
	docsGit(t, "rm", "-f", "docs/new.md")
	write(t, decisions+"/0042-extra.md", "# ADR-0042 — Extra")
	write(t, decisionIndex, indexTable+row+"| Extra | [0042](0042-extra.md) |\n")
	docsGit(t, "add", decisions)
	docsVerdict(t, "duplicate 0042")
	if err := os.Remove("image.png"); err != nil {
		t.Fatal(err)
	}
	write(t, "README.md", "[bad](missing)")
	want := []string{"duplicate 0042", "docs/A Guide.md:7: local link: \"../image.png#ignored\"", "README.md:1: local link: \"missing\""}
	if docsVerdict(t, want...) != docsVerdict(t, want...) {
		t.Fatal("unstable findings")
	}
}

func TestDocsDiscovery(t *testing.T) {
	docsWorkspace(t)
	docsVerdict(t, "docs discovery")
	docsGit(t, "init", "-q")
	docsVerdict(t, "no tracked Markdown")
	write(t, "README.md", "# Hello")
	docsGit(t, "add", "README.md")
	docsVerdict(t, documentMap+": docs input", decisionIndex+": docs input")
}

func TestDocsSymlinks(t *testing.T) {
	docsFixture(t)
	write(t, "README.md", "![image](image.png) [guide](docs/A%20Guide.md)")
	outside := t.TempDir()
	file := filepath.Join(outside, "external.md")
	write(t, file, "[marker](must-never-be-parsed)")
	for name, target := range map[string]string{guide: file, "image.png": file, skills: outside} {
		if err := os.Rename(name, name+".saved"); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(target, name); err != nil {
			t.Fatal(err)
		}
	}
	out := docsVerdict(t, guide+": Markdown input: symlink", "symlink \"image.png\"", "symlink \".agents/skills\"")
	if strings.Contains(out, "must-never-be-parsed") {
		t.Fatal(out)
	}
}
