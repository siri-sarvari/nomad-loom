package main

import (
	"os"
	"strings"
	"testing"
)

func TestRun(t *testing.T) {
	for _, tt := range []struct {
		name    string
		args    []string
		code    int
		wantErr string
	}{
		{"defaults", nil, 0, ""},
		{"explicit", []string{"-config", "valid.hcl"}, 0, ""},
		{"missing", []string{"-config", "missing.hcl"}, 1, "missing.hcl"},
		{"unknown field", []string{"-config=unknown.hcl"}, 1, "unknown.hcl:1,1"},
		{"syntax error", []string{"-config", "broken.hcl"}, 1, "broken.hcl:1,"},
		{"empty path", []string{"-config="}, 2, "non-empty path"},
		{"multiple files", []string{"-config=a", "-config=b"}, 2, "one non-empty path"},
		{"positional path", []string{"valid.hcl"}, 2, "-config"},
		{"help", []string{"-help"}, 0, "-config"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Chdir(t.TempDir())
			for path, content := range map[string]string{
				"valid.hcl":   "# Use defaults.\n",
				"unknown.hcl": `token = "synthetic-secret"`,
				"broken.hcl":  `token = "synthetic-secret`,
			} {
				if err := os.WriteFile(path, []byte(content), 0600); err != nil {
					t.Fatal(err)
				}
			}

			var stdout, stderr strings.Builder
			code := run(tt.args, &stdout, &stderr)
			wantOut := ""
			if tt.wantErr == "" {
				wantOut = "Nomad Loom\n"
			}
			if code != tt.code || stdout.String() != wantOut {
				t.Errorf("exit %d, stdout %q, want %d, %q", code, stdout.String(), tt.code, wantOut)
			}
			got := stderr.String()
			if !strings.Contains(got, tt.wantErr) || (tt.wantErr == "" && got != "") || strings.Contains(got, "synthetic-secret") {
				t.Errorf("stderr = %q, want %q without configuration values", got, tt.wantErr)
			}
		})
	}
}
