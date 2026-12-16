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
		config  string
		code    int
		wantOut string
		wantErr string
	}{
		{name: "defaults", wantOut: "Nomad Loom\n"},
		{
			name: "explicit", args: []string{"-config", "local.hcl"},
			config: "# Use defaults.\n", wantOut: "Nomad Loom\n",
		},
		{
			name: "invalid configuration", args: []string{"-config=local.hcl"},
			config: `token = "synthetic-secret"`, code: 1, wantErr: "server configuration: local.hcl",
		},
		{name: "empty path", args: []string{"-config="}, code: 2, wantErr: "non-empty path"},
		{name: "multiple files", args: []string{"-config=a", "-config=b"}, code: 2, wantErr: "one non-empty path"},
		{name: "positional path", args: []string{"local.hcl"}, code: 2, wantErr: "-config"},
		{name: "help", args: []string{"-help"}, wantErr: "-config"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Chdir(t.TempDir())
			if tt.config != "" {
				if err := os.WriteFile("local.hcl", []byte(tt.config), 0600); err != nil {
					t.Fatal(err)
				}
			}

			var stdout, stderr strings.Builder
			code := run(tt.args, &stdout, &stderr)
			if code != tt.code || stdout.String() != tt.wantOut {
				t.Errorf("exit %d, stdout %q, want %d, %q", code, stdout.String(), tt.code, tt.wantOut)
			}
			got := stderr.String()
			if tt.wantErr == "" && got != "" || !strings.Contains(got, tt.wantErr) {
				t.Errorf("stderr = %q, want %q", got, tt.wantErr)
			}
			if strings.Contains(got, "synthetic-secret") {
				t.Error("stderr exposed a configuration value")
			}
		})
	}
}
