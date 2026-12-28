package main

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/hashicorp/nomad/jobspec2"
	"github.com/siri-sarvari/nomad-loom/internal/nomad"
)

func TestFixtureJobspecsEvaluate(t *testing.T) {
	evaluator := nomad.NewEvaluator("global")
	for _, tc := range []struct {
		name, jobspec, variables, wantID, wantVersion string
		healthy                                       bool
		unschedulable                                 bool
	}{
		{name: "v1", jobspec: "../jobs/catalog-api.hcl", variables: "../variables/catalog-api-v1.json", wantID: "catalog-api", wantVersion: "v1", healthy: true},
		{name: "v2", jobspec: "../jobs/catalog-api.hcl", variables: "../variables/catalog-api-v2.json", wantID: "catalog-api", wantVersion: "v2", healthy: true},
		{name: "unhealthy", jobspec: "../jobs/catalog-api.hcl", variables: "../variables/catalog-api-unhealthy.json", wantID: "catalog-api", wantVersion: "v1", healthy: false},
		{name: "unschedulable", jobspec: "../jobs/catalog-api-unschedulable.hcl", wantID: "catalog-api-unschedulable", unschedulable: true},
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

			job, err := jobspec2.ParseWithConfig(&jobspec2.ParseConfig{
				Path:       "job.nomad",
				Body:       jobspec,
				VarContent: string(variables),
				Strict:     true,
				AllowFS:    false,
			})
			if err != nil {
				t.Fatalf("parse fixture: %v", err)
			}
			if len(job.TaskGroups) != 1 || len(job.TaskGroups[0].Tasks) != 1 {
				t.Fatalf("expected one task group with one task, got %d groups", len(job.TaskGroups))
			}
			group := job.TaskGroups[0]
			task := group.Tasks[0]
			if task.Driver != "raw_exec" || task.Config["command"] != "/usr/local/bin/loom-fixture" {
				t.Fatalf("unexpected task driver/command: %q %v", task.Driver, task.Config["command"])
			}
			args := taskArgs(t, task.Config["args"])
			if tc.unschedulable {
				if !slices.Equal(job.Datacenters, []string{"dc-unschedulable"}) {
					t.Fatalf("datacenters = %v, want dc-unschedulable", job.Datacenters)
				}
				wantArgs := []string{"-service=catalog-api-unschedulable", "-version=v1"}
				if !slices.Equal(args, wantArgs) {
					t.Fatalf("args = %v, want %v", args, wantArgs)
				}
				return
			}
			if !slices.Equal(job.Datacenters, []string{"dc1"}) {
				t.Fatalf("datacenters = %v, want dc1", job.Datacenters)
			}
			if job.Update == nil || job.Update.MaxParallel == nil || *job.Update.MaxParallel != 1 ||
				job.Update.MinHealthyTime == nil || *job.Update.MinHealthyTime != 2*time.Second ||
				job.Update.HealthyDeadline == nil || *job.Update.HealthyDeadline != 10*time.Second ||
				job.Update.ProgressDeadline == nil || *job.Update.ProgressDeadline != 20*time.Second ||
				job.Update.AutoRevert == nil || *job.Update.AutoRevert ||
				job.Update.Canary == nil || *job.Update.Canary != 0 {
				t.Fatalf("unexpected update strategy: %+v", job.Update)
			}
			if group.ShutdownDelay == nil || *group.ShutdownDelay != time.Second {
				t.Fatalf("shutdown_delay = %v, want 1s", group.ShutdownDelay)
			}
			if len(group.Services) != 1 {
				t.Fatalf("services = %d, want 1", len(group.Services))
			}
			service := group.Services[0]
			if service.Name != "catalog-api" || service.Provider != "nomad" || service.PortLabel != "http" || len(service.Checks) != 1 {
				t.Fatalf("unexpected service: %+v", service)
			}
			check := service.Checks[0]
			if check.Name != "http-health" || check.Type != "http" || check.Path != "/health" ||
				check.Interval != 2*time.Second || check.Timeout != time.Second {
				t.Fatalf("unexpected service check: %+v", check)
			}
			wantArgs := []string{
				"-service=catalog-api",
				"-version=" + tc.wantVersion,
				"-healthy=" + map[bool]string{true: "true", false: "false"}[tc.healthy],
			}
			if !slices.Equal(args, wantArgs) {
				t.Fatalf("args = %v, want %v", args, wantArgs)
			}
		})
	}
}

func taskArgs(t *testing.T, value any) []string {
	t.Helper()
	switch args := value.(type) {
	case []string:
		return args
	case []any:
		out := make([]string, len(args))
		for i, arg := range args {
			text, ok := arg.(string)
			if !ok {
				t.Fatalf("task arg %d has type %T, want string", i, arg)
			}
			out[i] = text
		}
		return out
	default:
		t.Fatalf("unexpected task args type: %T", value)
		return nil
	}
}
