package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"os/exec"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"
)

const (
	documentMap   = "docs/README.md"
	decisions     = "docs/architecture/decisions"
	decisionIndex = decisions + "/README.md"
	skills        = ".agents/skills"
)

type docsCheck struct {
	root            *os.Root
	files           []string
	paths           map[string]bool // true for directories
	pages           map[string]document
	mapped, indexed map[string]bool
	findings        []string
}

func (c *docsCheck) report(file string, line int, check, format string, args ...any) {
	if line > 0 {
		file = fmt.Sprintf("%s:%d", file, line)
	}
	c.findings = append(c.findings, file+": "+check+": "+fmt.Sprintf(format, args...))
}

func isMarkdown(name string) bool {
	ext := strings.ToLower(path.Ext(name))
	return ext == ".md" || ext == ".markdown"
}

func (c *docsCheck) discover(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Minute)
	defer cancel()
	data, err := exec.CommandContext(ctx, "git", "ls-files", "-z", "--cached", "--deduplicate", "--", ":/").Output()
	if err != nil {
		return fmt.Errorf("docs discovery: install Git and run from the checkout root: git ls-files: %w", err)
	}
	c.paths = map[string]bool{".": true}

	for name := range strings.SplitSeq(string(data), "\x00") {
		if name == "" {
			continue
		}
		if !fs.ValidPath(name) {
			return fmt.Errorf("docs discovery: invalid repository path %q, run from repository root", name)
		}
		c.paths[name] = false
		for dir := path.Dir(name); dir != "."; dir = path.Dir(dir) {
			c.paths[dir] = true
		}
		if isMarkdown(name) {
			c.files = append(c.files, name)
		}
	}
	if len(c.files) == 0 {
		return errors.New("docs discovery: no tracked Markdown files")
	}
	return ctx.Err()
}

func verifyDocs(ctx context.Context) error {
	root, err := os.OpenRoot(".")
	if err != nil {
		return fmt.Errorf("docs checkout: %w", err)
	}
	defer root.Close()
	c := docsCheck{
		root:    root,
		pages:   make(map[string]document),
		mapped:  make(map[string]bool),
		indexed: make(map[string]bool),
	}
	md := markdownParser()
	if err := c.discover(ctx); err != nil {
		return err
	}
	for _, name := range c.files {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := c.exists(name); err != nil {
			c.report(name, 0, "Markdown input", "%v", err)
			continue
		}
		src, err := root.ReadFile(name)
		if err != nil {
			c.report(name, 0, "Markdown input", "%v", err)
			continue
		}
		c.pages[name] = parseDocument(md, src)
	}
	for _, name := range []string{documentMap, decisionIndex} {
		if _, ok := c.pages[name]; !ok {
			c.report(name, 0, "docs input", "required index unavailable")
		}
	}
	for name, page := range c.pages {
		for _, link := range page.links {
			c.checkLink(name, link)
		}
	}
	c.checkIndexes()
	if len(c.findings) > 0 {
		slices.Sort(c.findings)
		return errors.New(strings.Join(c.findings, "\n"))
	}
	return ctx.Err()
}

// Git supplies case-sensitive names even on case-insensitive filesystems.
// Check each component in the working tree too, including unstaged deletions.
func (c *docsCheck) exists(name string) error {
	dir, ok := c.paths[name]
	if !ok {
		return errors.New("no tracked path with this spelling and case")
	}
	current := "."
	for part := range strings.SplitSeq(name, "/") {
		current = path.Join(current, part)
		info, err := c.root.Lstat(current)
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("symlink %q is unsupported", current)
		}
		if current != name || dir {
			if !info.IsDir() {
				return fmt.Errorf("expected directory %q", current)
			}
		} else if !info.Mode().IsRegular() {
			return errors.New("expected regular file")
		}
	}
	return nil
}

var scheme = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9+.-]*:`)

func (c *docsCheck) checkLink(source string, l docLink) {
	raw := l.destination
	if scheme.MatchString(raw) || strings.HasPrefix(raw, "//") {
		return
	}
	u, err := url.Parse(raw)
	if err != nil {
		c.report(source, l.line, "local link", "%q: %v", raw, err)
		return
	}
	target := source
	if u.Path != "" {
		target = path.Join(path.Dir(source), u.Path)
		if path.IsAbs(u.Path) || !fs.ValidPath(target) || strings.Contains(u.Path, `\`) {
			c.report(source, l.line, "local link", "%q: expected relative path inside checkout", raw)
			return
		}
	}
	if err := c.exists(target); err != nil {
		check := "local link"
		if source == decisionIndex && l.tableEntry {
			check = "ADR index: dangling entry"
		}
		c.report(source, l.line, check, "%q: %v", raw, err)
		return
	}
	if strings.HasSuffix(u.Path, "/") && !c.paths[target] {
		c.report(source, l.line, "local link", "%q: expected directory", raw)
		return
	}
	if u.Fragment != "" && isMarkdown(target) && !c.paths[target] && !c.pages[target].anchors[u.Fragment] {
		c.report(source, l.line, "heading", "%q: missing anchor", raw)
	}
	if source == documentMap && l.mapEntry && u.Path != "" {
		c.mapped[target] = true
	}
	if source == decisionIndex && l.tableEntry && target != decisionIndex {
		if path.Dir(target) != decisions || !isMarkdown(target) || c.paths[target] {
			c.report(source, l.line, "ADR index", "%q: not a decision", raw)
			return
		}
		if c.indexed[target] {
			c.report(source, l.line, "ADR index", "%q: repeated entry", raw)
		}
		c.indexed[target] = true
		if number := decisionNumber(path.Base(target)); number == "" || decisionNumber(l.label) != number {
			c.report(source, l.line, "ADR index", "%q: identifier in %q must match filename", raw, l.label)
		}
	}
}

var identifier = regexp.MustCompile(`^([0-9]{4})(?:$|[[:space:]-])`)

func decisionNumber(s string) string {
	if m := identifier.FindStringSubmatch(s); m != nil {
		return m[1]
	}
	return ""
}

func (c *docsCheck) checkIndexes() {
	if c.paths[skills] && !c.mapped[skills] {
		c.report(documentMap, 0, "Document Map", "missing collection %q", skills)
	}
	numbers := map[string]string{}
	for _, name := range c.files {
		if strings.Contains(name, "/testdata/") || strings.Contains(name, "/fixtures/") || strings.Contains(name, "/templates/") {
			continue
		}
		switch {
		case path.Dir(name) == decisions && name != decisionIndex:
			if !c.indexed[name] {
				c.report(decisionIndex, 0, "ADR index", "missing entry for %q", name)
			}
			number := decisionNumber(path.Base(name))
			if number == "" {
				c.report(name, 0, "ADR identifier", "expected four-digit filename prefix")
				continue
			}
			if other := numbers[number]; other != "" {
				c.report(name, 0, "ADR identifier", "duplicate %s also in %s", number, other)
			}
			numbers[number] = name
			if page, ok := c.pages[name]; ok && (!strings.HasPrefix(page.title, "ADR-") || decisionNumber(strings.TrimPrefix(page.title, "ADR-")) != number) {
				c.report(name, page.titleLine, "ADR identifier", "expected ADR-%s in heading, found %q", number, page.title)
			}
		case path.Dir(name) == "." || strings.HasPrefix(name, "docs/"):
			if !c.mapped[name] {
				c.report(documentMap, 0, "Document Map", "missing entry for %q", name)
			}
		}
	}
}
