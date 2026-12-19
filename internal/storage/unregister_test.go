package storage_test

import (
	"errors"
	"testing"

	"github.com/siri-sarvari/nomad-loom/internal/registry"
	"github.com/siri-sarvari/nomad-loom/internal/storage"
)

func checkUnregister(t *testing.T, s storage.Store) {
	ctx := t.Context()
	p := twoVersions(t, s)
	worker := registry.JobKey{Namespace: p.Namespace, JobID: "worker"}
	pinned := registration(worker.JobID, registry.Dependency{JobID: p.JobID, Version: p.Version})
	for _, r := range []registry.Registration{registration(worker.JobID), pinned} {
		if _, err := s.SaveRegistration(ctx, worker, r); err != nil {
			t.Fatal(err)
		}
	}
	// Only the non-default worker version pins the non-default API version.
	if err := s.Unregister(ctx, p.JobKey, 2); !errors.Is(err, registry.ErrJobReferenced) {
		t.Fatalf("referenced: %v", err)
	}
	if err := s.Unregister(ctx, worker, 2); err != nil {
		t.Fatal(err)
	}
	if err := s.SetDefault(ctx, p, 2); err != nil {
		t.Fatal(err)
	}
	for index, want := range map[int64]error{0: registry.ErrModifyIndexRequired, 2: registry.ErrModifyIndexConflict} {
		if err := s.Unregister(ctx, p.JobKey, index); !errors.Is(err, want) {
			t.Fatalf("index %d: %v, want %v", index, err, want)
		}
	}
	if err := s.Unregister(ctx, p.JobKey, 3); err != nil {
		t.Fatal(err)
	}
	if jobs, err := s.ListJobs(ctx, p.Namespace); err != nil || len(jobs) != 0 {
		t.Fatalf("remaining jobs: %v, %v", jobs, err)
	}
	if _, err := s.GetSource(ctx, p); !errors.Is(err, registry.ErrJobNotFound) {
		t.Fatalf("removed source: %v", err)
	}
	if _, err := s.SaveRegistration(ctx, worker, pinned); !errors.Is(err, registry.ErrDependencyNotFound) {
		t.Fatalf("registration after removal: %v", err)
	}

	state, err := s.SaveRegistration(ctx, p.JobKey, registration(p.JobID))
	if err != nil || state.LastVersion != 3 || state.DefaultVersion != 3 || state.ModifyIndex != 5 {
		t.Fatalf("re-registration: %+v, %v", state, err)
	}
	if err := s.Unregister(ctx, p.JobKey, 3); !errors.Is(err, registry.ErrModifyIndexConflict) {
		t.Fatalf("old index: %v", err)
	}
	versions, err := s.ListVersions(ctx, p.JobKey)
	if err != nil || len(versions) != 1 || versions[0].Version != 3 || !versions[0].IsDefault {
		t.Fatalf("versions: %v, %v", versions, err)
	}
}

func checkConcurrentUnregister(t *testing.T, s storage.Store) {
	ctx := t.Context()
	p := twoVersions(t, s)
	worker := registry.JobKey{Namespace: p.Namespace, JobID: "worker"}
	r := registration(worker.JobID, registry.Dependency{JobID: p.JobID, Version: p.Version})
	done := make(chan error, 1)
	go func() {
		_, err := s.SaveRegistration(ctx, worker, r)
		done <- err
	}()
	removeErr, registerErr := s.Unregister(ctx, p.JobKey, 2), <-done
	_, sourceErr := s.GetSource(ctx, p)
	v, workerErr := s.GetVersion(ctx, registry.Pin{JobKey: worker, Version: 1})
	switch {
	case registerErr == nil && errors.Is(removeErr, registry.ErrJobReferenced):
		if sourceErr != nil || workerErr != nil || len(v.Dependencies) != 1 || v.Dependencies[0] != r.Dependencies[0] {
			t.Fatalf("source: %v, worker: %+v, %v", sourceErr, v, workerErr)
		}
	case removeErr == nil && errors.Is(registerErr, registry.ErrDependencyNotFound):
		if !errors.Is(sourceErr, registry.ErrJobNotFound) || !errors.Is(workerErr, registry.ErrJobNotFound) {
			t.Fatalf("source: %v, worker: %v", sourceErr, workerErr)
		}
	default:
		t.Fatalf("registration: %v, removal: %v", registerErr, removeErr)
	}
}
