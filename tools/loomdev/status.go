package main

import (
	"fmt"
	"io"
	"os"

	"github.com/mattn/go-isatty"
)

func printStatus(log io.Writer, label string, details ...any) {
	file, ok := log.(*os.File)
	label = statusLabel(label, ok && isatty.IsTerminal(file.Fd()))
	fmt.Fprintln(log, append([]any{label}, details...)...)
}

func statusLabel(label string, terminal bool) string {
	if !terminal || os.Getenv("NO_COLOR") != "" || os.Getenv("TERM") == "dumb" {
		return label
	}
	switch label {
	case "RUN":
		return "\x1b[36mRUN\x1b[0m"
	case "PASS":
		return "\x1b[32mPASS\x1b[0m"
	case "FAIL":
		return "\x1b[31mFAIL\x1b[0m"
	case "SKIP":
		return "\x1b[33mSKIP\x1b[0m"
	}
	return label
}
