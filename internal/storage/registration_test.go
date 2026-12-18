package storage_test

import (
	"errors"
	"path/filepath"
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
				s, err := storage.Open(backend, filepath.Join(t.TempDir(), "loom.db"))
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
