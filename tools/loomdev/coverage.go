package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
)

func (r runner) coverageSummary(profile string, out io.Writer) error {
	data, err := os.ReadFile(profile)
	if err != nil {
		return err
	}
	content := string(data)
	header, blocks, ok := strings.Cut(content, "\n")
	if !ok || (header != "mode: set" && header != "mode: count" && header != "mode: atomic") || blocks == "" {
		return errors.New("empty or invalid coverage profile")
	}

	var packages, module strings.Builder
	if err := r.command(&packages, "go", "list", "./..."); err != nil {
		return err
	}
	if err := r.command(&module, "go", "list", "-m"); err != nil {
		return err
	}
	if packages.Len() == 0 || module.Len() == 0 {
		return errors.New("missing package or module list")
	}
	tools := strings.TrimSpace(module.String()) + "/tools/"

	// Keep repeated blocks from every test run. Go merges them and weights statements.
	byPackage := make(map[string][]string)
	var product strings.Builder
	product.WriteString(header + "\n")
	for line := range strings.Lines(blocks) {
		file, _, _ := strings.Cut(line, ":")
		pkg := path.Dir(file)
		byPackage[pkg] = append(byPackage[pkg], line)
		if !strings.HasPrefix(line, tools) {
			product.WriteString(line)
		}
	}

	var table strings.Builder
	table.WriteString("| Go package | Statement coverage |\n| --- | ---: |\n")
	for _, pkg := range strings.Fields(packages.String()) {
		subset := header + "\n" + strings.Join(byPackage[pkg], "")
		if err := r.coverageRow(&table, "`"+pkg+"`", subset); err != nil {
			return err
		}
	}
	if err := r.coverageRow(&table, "**Total**", content); err != nil {
		return err
	}
	if err := r.coverageRow(&table, "**Product**", product.String()); err != nil {
		return err
	}
	_, err = io.WriteString(out, table.String())
	return err
}

var coverageTotal = regexp.MustCompile(`(?m)^total:\s+\(statements\)\s+([0-9]+\.[0-9]+%)\s*\z`)

func (r runner) coverageRow(table *strings.Builder, label, profile string) error {
	file := filepath.Join(r.dir, "subset.out")
	if err := os.WriteFile(file, []byte(profile), 0600); err != nil {
		return err
	}
	var output strings.Builder
	if err := r.command(&output, "go", "tool", "cover", "-func="+file); err != nil {
		return fmt.Errorf("%s: %w", label, err)
	}
	total, err := statementTotal(output.String())
	if err != nil {
		return fmt.Errorf("%s: %w", label, err)
	}
	fmt.Fprintf(table, "| %s | %s |\n", label, total)
	return nil
}

func statementTotal(output string) (string, error) {
	match := coverageTotal.FindStringSubmatch(output)
	if match == nil {
		return "", errors.New("missing statement total")
	}
	return match[1], nil
}
