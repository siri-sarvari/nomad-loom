package main

import (
	"bytes"
	"strconv"
	"strings"
	"unicode"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	table "github.com/yuin/goldmark/extension/ast"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
)

type document struct {
	anchors   map[string]bool
	title     string
	titleLine int
	links     []docLink
}

type docLink struct {
	line                 int
	destination, label   string
	mapEntry, tableEntry bool
}

func unescapeMarkdown(b []byte) string {
	return string(util.ResolveEntityNames(util.ResolveNumericReferences(util.UnescapePunctuations(b))))
}

// Use visible inline text, excluding markup and link destinations.
func inlineText(n ast.Node, src []byte) string {
	var b strings.Builder
	_ = ast.Walk(n, func(child ast.Node, entering bool) (ast.WalkStatus, error) {
		if entering {
			switch v := child.(type) {
			case *ast.Text:
				if v.Parent().Kind() == ast.KindCodeSpan {
					b.Write(v.Segment.Value(src))
				} else {
					b.WriteString(unescapeMarkdown(v.Segment.Value(src)))
				}
				if v.SoftLineBreak() || v.HardLineBreak() {
					b.WriteByte(' ')
				}
			case *ast.String:
				b.Write(v.Value)
			case *ast.AutoLink:
				b.Write(v.Label(src))
			case *ast.Image:
				return ast.WalkSkipChildren, nil
			}
		}
		return ast.WalkContinue, nil
	})
	return b.String()
}

func headingID(title string) string {
	return strings.Map(func(r rune) rune {
		switch {
		case r == ' ':
			return '-'
		case r == '-' || unicode.IsLetter(r) || unicode.IsNumber(r) || unicode.IsMark(r) || unicode.Is(unicode.Pc, r):
			return unicode.ToLower(r)
		}
		return -1
	}, strings.TrimSpace(title))
}

// Links lack source spans. Prefer their label, falling back to the enclosing block.
func sourceLine(n ast.Node, src []byte) int {
	for child := n.FirstChild(); child != nil; child = child.FirstChild() {
		if t, ok := child.(*ast.Text); ok {
			return 1 + bytes.Count(src[:t.Segment.Start], []byte{'\n'})
		}
	}
	for ; n != nil; n = n.Parent() {
		if n.Type() == ast.TypeBlock && n.Lines().Len() > 0 {
			return 1 + bytes.Count(src[:n.Lines().At(0).Start], []byte{'\n'})
		}
	}
	return 0
}

func parseDocument(md goldmark.Markdown, src []byte) document {
	d := document{anchors: make(map[string]bool)}
	mapLevel := 0
	root := md.Parser().Parse(text.NewReader(src))
	_ = ast.Walk(root, func(n ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		var link docLink
		switch v := n.(type) {
		case *ast.Heading:
			title := inlineText(v, src)
			if v.Level == 1 && d.titleLine == 0 {
				d.title, d.titleLine = title, sourceLine(n, src)
			}
			base := headingID(title)
			id := base
			for i := 1; d.anchors[id]; i++ {
				id = base + "-" + strconv.Itoa(i)
			}
			d.anchors[id] = true
			if v.Level <= mapLevel {
				mapLevel = 0
			}
			if id == "document-map" {
				mapLevel = v.Level
			}
			return ast.WalkContinue, nil
		case *ast.Link:
			link.destination = unescapeMarkdown(v.Destination)
			link.label = inlineText(n, src)
			for p := n.Parent(); p != nil; p = p.Parent() {
				if p.Kind() == table.KindTableCell && p.Parent().Kind() == table.KindTableRow {
					link.tableEntry = true
					link.mapEntry = mapLevel != 0 && p.PreviousSibling() == nil
					break
				}
			}
		case *ast.Image:
			link.destination = unescapeMarkdown(v.Destination)
		default:
			return ast.WalkContinue, nil
		}
		link.line = sourceLine(n, src)
		d.links = append(d.links, link)
		return ast.WalkContinue, nil
	})
	return d
}

func markdownParser() goldmark.Markdown {
	return goldmark.New(goldmark.WithExtensions(extension.Table, extension.Strikethrough))
}
