package main

import "testing"

func TestStatusLabel(t *testing.T) {
	t.Setenv("TERM", "xterm")
	t.Setenv("NO_COLOR", "")
	for label, want := range map[string]string{
		"RUN":  "\x1b[36mRUN\x1b[0m",
		"PASS": "\x1b[32mPASS\x1b[0m",
		"FAIL": "\x1b[31mFAIL\x1b[0m",
		"SKIP": "\x1b[33mSKIP\x1b[0m",
	} {
		if got := statusLabel(label, true); got != want {
			t.Errorf("terminal: got %q, want %q", got, want)
		}
		if got := statusLabel(label, false); got != label {
			t.Errorf("redirected: got %q, want %q", got, label)
		}
	}
	t.Setenv("NO_COLOR", "1")
	if got := statusLabel("PASS", true); got != "PASS" {
		t.Errorf("NO_COLOR: got %q", got)
	}
	t.Setenv("NO_COLOR", "")
	t.Setenv("TERM", "dumb")
	if got := statusLabel("PASS", true); got != "PASS" {
		t.Errorf("TERM=dumb: got %q", got)
	}
}
