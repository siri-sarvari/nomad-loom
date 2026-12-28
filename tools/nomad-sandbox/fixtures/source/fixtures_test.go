package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
)

func TestFixtureJobspecsEvaluate(t *testing.T) {
	evaluator := nomad.NewEvaluator("global")
	for _, tc := range []struct {
		name, jobspec, variables, wantID string
	}{
		{name: "v1", jobspec: "../jobs/catalog-api.hcl", variables: "../variables/catalog-api-v1.json", wantID: "catalog-api"},
		{name: "v2", jobspec: "../jobs/catalog-api.hcl", variables: "../variables/catalog-api-v2.json", wantID: "catalog-api"},
		{name: "unhealthy", jobspec: "../jobs/catalog-api.hcl", variables: "../variables/catalog-api-unhealthy.json", wantID: "catalog-api"},
		{name: "unschedulable", jobspec: "../jobs/catalog-api-unschedulable.hcl", wantID: "catalog-api-unschedulable"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			jobspec, err := os.ReadFile(filepath.FromSlash(tc.jobspec))
			if err != nil {
				t.Fatal(err)
			}
			var variables []byte
			if tc.variables != "" {
				variables, err = os.ReadFile(filepath.FromSlash(tc.variables))
				if err != nil {
					t.Fatal(err)
				}
			}
			identity, err := evaluator.Evaluate(jobspec, variables)
			if err != nil {
				t.Fatalf("evaluate fixture: %v", err)
			}
			if identity.JobID != tc.wantID || identity.Namespace != "default" || identity.Region != "global" {
				t.Fatalf("identity = %+v, want job %q in default/global", identity, tc.wantID)
			}
		})
	}
}
