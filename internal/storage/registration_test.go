package storage_test

import (
	"errors"
	"path/filepath"
	"slices"
	"testing"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
	"github.com/siri-sarvari/nomad-loom/internal/registry"
	"github.com/siri-sarvari/nomad-loom/internal/storage"
)

func TestRegistration(t *testing.T) {
	for _, backend := range []string{"sqlite"} {
		t.Run(backend, func(t *testing.T) {
			open := func(t *testing.T) storage.Store {
				t.Helper()
				s, err := storage.Open(backend, filepath.Join(t.TempDir(), "loom.db"), "global")
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() {
					if err := s.Close(); err != nil {
						t.Error(err)
					}
				})
				return s
			}
			t.Run("evaluation", func(t *testing.T) { checkEvaluation(t, open(t)) })
			t.Run("versions", func(t *testing.T) { checkVersions(t, open(t)) })
			t.Run("namespaces", func(t *testing.T) { checkNamespaces(t, open(t)) })
			t.Run("dependents", func(t *testing.T) { checkDependents(t, open(t)) })
			t.Run("edits", func(t *testing.T) { checkEdits(t, open(t)) })
			t.Run("unregister", func(t *testing.T) { checkUnregister(t, open(t)) })
			t.Run("concurrent unregister", func(t *testing.T) { checkConcurrentUnregister(t, open(t)) })
			t.Run("concurrent edits", func(t *testing.T) { checkConcurrentEdits(t, open(t)) })
			t.Run("reopen", func(t *testing.T) { checkReopen(t, backend) })
			t.Run("graph", func(t *testing.T) { checkGraph(t, open(t)) })
			t.Run("concurrent", func(t *testing.T) { checkConcurrent(t, open(t)) })
		})
	}
}

func checkEvaluation(t *testing.T, s storage.Store) {
	e := nomad.NewEvaluator("global")
	r := registry.Registration{Jobspec: []byte(`job "service" {}`)}
	if _, err := registry.Register(t.Context(), e, s, r); !errors.Is(err, registry.ErrInvalidRegistration) {
		t.Fatalf("invalid job: %v", err)
	}
	r.Jobspec = []byte(`job "service" {
  task "server" { driver = "docker" }
}`)
	r.Label = new("  ")
	if _, err := registry.Register(t.Context(), e, s, r); !errors.Is(err, registry.ErrInvalidRegistration) {
		t.Fatalf("blank label: %v", err)
	}
	r.Label = nil
	want := registry.Pin{JobKey: registry.JobKey{Namespace: "default", JobID: "service"}, Version: 1}
	if got, err := registry.Register(t.Context(), e, s, r); err != nil || got != want {
		t.Fatalf("registered %v, %v, want %v", got, err, want)
	}
}

// Adapter tests supply already evaluated inputs.
func registration(id string, deps ...registry.Dependency) registry.Registration {
	return registry.Registration{
		Jobspec: []byte(`job "` + id + `" {
  task "server" { driver = "docker" }
}`), Variables: []byte("{}"), Dependencies: deps,
	}
}

func checkNamespaces(t *testing.T, s storage.Store) {
	ctx := t.Context()
	check := func(want ...string) {
		t.Helper()
		got, err := s.ListNamespaces(ctx)
		if err != nil || got == nil || !slices.Equal(got, want) {
			t.Fatalf("namespaces %v, %v, want %v", got, err, want)
		}
	}
	save := func(key registry.JobKey) int64 {
		t.Helper()
		state, err := s.SaveRegistration(ctx, key, registration(key.JobID))
		if err != nil {
			t.Fatal(err)
		}
		return state.ModifyIndex
	}

	check()
	api := registry.JobKey{Namespace: "default", JobID: "api"}
	worker := registry.JobKey{Namespace: "default", JobID: "worker"}
	save(registry.JobKey{Namespace: "team", JobID: "api"})
	save(api)
	apiIndex := save(api)
	workerIndex := save(worker)
	save(registry.JobKey{Namespace: "Team", JobID: "api"})
	check("Team", "default", "team")
	if err := s.Unregister(ctx, api, apiIndex); err != nil {
		t.Fatal(err)
	}
	check("Team", "default", "team")
	if err := s.Unregister(ctx, worker, workerIndex); err != nil {
		t.Fatal(err)
	}
	check("Team", "team")
	save(api)
	check("Team", "default", "team")
}

func checkVersions(t *testing.T, s storage.Store) {
	key := registry.JobKey{Namespace: "default", JobID: "api"}
	r := registration("api")
	check := func(index *int64, setDefault bool, want registry.JobState, wantErr error) {
		t.Helper()
		r.ModifyIndex, r.SetDefault = index, setDefault
		got, err := s.SaveRegistration(t.Context(), key, r)
		if !errors.Is(err, wantErr) || got != want {
			t.Fatalf("got %+v, %v, want %+v, %v", got, err, want, wantErr)
		}
	}
	check(new(int64(1)), false, registry.JobState{}, registry.ErrModifyIndexConflict)
	check(nil, false, registry.JobState{LastVersion: 1, ModifyIndex: 1, DefaultVersion: 1}, nil)
	check(nil, false, registry.JobState{LastVersion: 2, ModifyIndex: 2, DefaultVersion: 1}, nil)
	check(nil, true, registry.JobState{}, registry.ErrModifyIndexRequired)
	check(new(int64(1)), true, registry.JobState{}, registry.ErrModifyIndexConflict)
	check(new(int64(1)), false, registry.JobState{}, registry.ErrModifyIndexConflict)
	check(new(int64(2)), true, registry.JobState{LastVersion: 3, ModifyIndex: 3, DefaultVersion: 3}, nil)
	check(new(int64(3)), false, registry.JobState{LastVersion: 4, ModifyIndex: 4, DefaultVersion: 3}, nil)

	want := registry.Job{Namespace: key.Namespace, JobID: key.JobID, DefaultVersion: 3, ModifyIndex: 4, VersionCount: 4}
	if job, err := s.GetJob(t.Context(), key); err != nil || job != want {
		t.Fatalf("inspect after registration: %+v, %v", job, err)
	}
	if jobs, err := s.ListJobs(t.Context(), key.Namespace); err != nil || len(jobs) != 1 || jobs[0] != want {
		t.Fatalf("list after registration: %+v, %v", jobs, err)
	}
	versions, err := s.ListVersions(t.Context(), key)
	if err != nil || len(versions) != 4 || versions[1].Version != 3 || !versions[1].IsDefault {
		t.Fatalf("versions after registration: %+v, %v", versions, err)
	}
	detail, err := s.GetVersion(t.Context(), registry.Pin{JobKey: key, Version: 3})
	if err != nil || detail.VersionSummary != versions[1] {
		t.Fatalf("default after registration: %+v, %v", detail, err)
	}
}

func checkReopen(t *testing.T, backend string) {
	path := filepath.Join(t.TempDir(), "loom.db")
	s, err := storage.Open(backend, path, "global")
	if err != nil {
		t.Fatal(err)
	}
	db := registry.JobKey{Namespace: "default", JobID: "db"}
	first, err := s.SaveRegistration(t.Context(), db, registration("db"))
	if closeErr := s.Close(); closeErr != nil {
		t.Fatal(closeErr)
	}
	if err != nil {
		t.Fatal(err)
	}

	s, err = storage.Open(backend, path, "global")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	saved, err := s.GetSource(t.Context(), registry.Pin{JobKey: db, Version: first.LastVersion})
	if err != nil || string(saved.Jobspec) != string(registration("db").Jobspec) || string(saved.Variables) != "{}" {
		t.Fatalf("read original inputs after reopen: %v", err)
	}
	api := registry.JobKey{Namespace: db.Namespace, JobID: "api"}
	pin := registry.Dependency{JobID: db.JobID, Version: first.LastVersion}
	if _, err := s.SaveRegistration(t.Context(), api, registration("api", pin)); err != nil {
		t.Fatalf("pin original version after reopen: %v", err)
	}

	next := registration("db")
	next.SetDefault, next.ModifyIndex = true, &first.ModifyIndex
	got, err := s.SaveRegistration(t.Context(), db, next)
	want := registry.JobState{LastVersion: 2, ModifyIndex: 2, DefaultVersion: 2}
	if err != nil || got != want {
		t.Fatalf("append after reopen: got %+v, %v, want %+v", got, err, want)
	}
}

func checkGraph(t *testing.T, s storage.Store) {
	save := func(id string, version int64, wantErr error, deps ...registry.Dependency) {
		t.Helper()
		got, err := s.SaveRegistration(t.Context(), registry.JobKey{Namespace: "default", JobID: id}, registration(id, deps...))
		if !errors.Is(err, wantErr) || got.LastVersion != version || got.ModifyIndex != version {
			t.Fatalf("%s: got %+v, %v, want version %d, %v", id, got, err, version, wantErr)
		}
	}
	db1 := registry.Dependency{JobID: "db", Version: 1}
	db2 := registry.Dependency{JobID: "db", Version: 2}
	api := registry.Dependency{JobID: "api", Version: 1}
	worker := registry.Dependency{JobID: "worker", Version: 1}
	save("api", 0, registry.ErrDependencyNotFound, db1)
	save("db", 1, nil)
	save("api", 0, registry.ErrDependencyNotFound, db2)
	save("api", 1, nil, db1)
	save("db", 0, registry.ErrInvalidDependencies, api)
	save("db", 2, nil)
	save("worker", 1, nil, db1)
	save("web", 1, nil, worker, api)
	save("worker", 2, nil, db2)
	worker.Version = 2
	save("web", 0, registry.ErrDependencyConflict, worker, api)
	save("web", 0, registry.ErrInvalidDependencies, api, api)
	save("web", 2, nil, worker)
}

func checkConcurrent(t *testing.T, s storage.Store) {
	key := registry.JobKey{Namespace: "default", JobID: "api"}
	type result struct {
		state registry.JobState
		err   error
	}
	run := func(r registry.Registration) []result {
		out := make(chan result, 2)
		for range 2 {
			go func() {
				got, err := s.SaveRegistration(t.Context(), key, r)
				out <- result{got, err}
			}()
		}
		return []result{<-out, <-out}
	}
	r := registration("api")
	got := run(r)
	if got[0].err != nil || got[1].err != nil || got[0].state.LastVersion == got[1].state.LastVersion {
		t.Fatalf("independent additions: %+v", got)
	}
	r.SetDefault, r.ModifyIndex = true, new(int64(2))
	got = run(r)
	if got[0].err != nil {
		got[0], got[1] = got[1], got[0]
	}
	want := registry.JobState{LastVersion: 3, ModifyIndex: 3, DefaultVersion: 3}
	if got[0].err != nil || got[0].state != want || !errors.Is(got[1].err, registry.ErrModifyIndexConflict) {
		t.Fatalf("competing defaults: %+v", got)
	}
}
