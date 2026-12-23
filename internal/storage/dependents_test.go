package storage_test

import (
	"errors"
	"reflect"
	"testing"

	"github.com/siri-sarvari/nomad-loom/internal/registry"
	"github.com/siri-sarvari/nomad-loom/internal/storage"
)

func checkDependents(t *testing.T, s storage.Store) {
	ctx := t.Context()
	save := func(namespace, id string, deps ...registry.Dependency) registry.JobState {
		t.Helper()
		key := registry.JobKey{Namespace: namespace, JobID: id}
		state, err := s.SaveRegistration(ctx, key, registration(id, deps...))
		if err != nil {
			t.Fatal(err)
		}
		return state
	}
	read := func(namespace, id string) ([]registry.Dependent, error) {
		t.Helper()
		return s.ListDependents(ctx, registry.JobKey{Namespace: namespace, JobID: id})
	}
	remove := func(namespace, id string) {
		t.Helper()
		key := registry.JobKey{Namespace: namespace, JobID: id}
		job, err := s.GetJob(ctx, key)
		if err != nil {
			t.Fatal(err)
		}
		if err := s.Unregister(ctx, key, job.ModifyIndex); err != nil {
			t.Fatal(err)
		}
	}
	db := registry.JobKey{Namespace: "default", JobID: "database"}
	db1 := save(db.Namespace, db.JobID)
	save(db.Namespace, db.JobID)

	if _, err := read(db.Namespace, "missing"); !errors.Is(err, registry.ErrJobNotFound) {
		t.Fatalf("missing job: %v", err)
	}
	got, err := read(db.Namespace, db.JobID)
	if err != nil || got == nil || len(got) != 0 {
		t.Fatalf("no dependents: %+v, %v", got, err)
	}

	// Include every registered consumer version, including historical and
	// non-default versions, but omit transitive references.
	save("default", "api", registry.Dependency{JobID: db.JobID, Version: db1.LastVersion})
	save("default", "api", registry.Dependency{JobID: db.JobID, Version: 2})
	save("default", "worker", registry.Dependency{JobID: db.JobID, Version: db1.LastVersion})
	save("default", "web", registry.Dependency{JobID: "api", Version: 1})
	want := []registry.Dependent{
		{JobID: "api", Version: 1, RequiredVersion: 1},
		{JobID: "api", Version: 2, RequiredVersion: 2},
		{JobID: "worker", Version: 1, RequiredVersion: 1},
	}
	got, err = read(db.Namespace, db.JobID)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("dependents: %+v, %v, want %+v", got, err, want)
	}
	got, err = read("default", "api")
	if wantAPI := []registry.Dependent{{JobID: "web", Version: 1, RequiredVersion: 1}}; err != nil || !reflect.DeepEqual(got, wantAPI) {
		t.Fatalf("direct api dependents: %+v, %v, want %+v", got, err, wantAPI)
	}

	// Changing defaults leaves direct references unchanged.
	apiJob, err := s.GetJob(ctx, registry.JobKey{Namespace: "default", JobID: "api"})
	if err != nil {
		t.Fatal(err)
	}
	apiPin := registry.Pin{JobKey: registry.JobKey{Namespace: "default", JobID: "api"}, Version: 2}
	if err := s.SetDefault(ctx, apiPin, apiJob.ModifyIndex); err != nil {
		t.Fatal(err)
	}
	dbJob, err := s.GetJob(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.SetDefault(ctx, registry.Pin{JobKey: db, Version: 2}, dbJob.ModifyIndex); err != nil {
		t.Fatal(err)
	}
	got, err = read(db.Namespace, db.JobID)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("dependents after default changes: %+v, %v, want %+v", got, err, want)
	}
	got, err = read("default", "api")
	if wantAPI := []registry.Dependent{{JobID: "web", Version: 1, RequiredVersion: 1}}; err != nil || !reflect.DeepEqual(got, wantAPI) {
		t.Fatalf("api dependents after default change: %+v, %v, want %+v", got, err, wantAPI)
	}

	// The same job IDs in another namespace are independent.
	otherDB := registry.JobKey{Namespace: "other", JobID: db.JobID}
	otherDB1 := save(otherDB.Namespace, otherDB.JobID)
	save(otherDB.Namespace, "api", registry.Dependency{JobID: otherDB.JobID, Version: otherDB1.LastVersion})
	got, err = read(db.Namespace, db.JobID)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("default namespace after other registration: %+v, %v, want %+v", got, err, want)
	}
	if got, err := read(otherDB.Namespace, otherDB.JobID); err != nil || !reflect.DeepEqual(got, []registry.Dependent{{JobID: "api", Version: 1, RequiredVersion: 1}}) {
		t.Fatalf("other namespace dependents: %+v, %v", got, err)
	}

	// Unregistering a consumer removes its references. The target's
	// modification index is unchanged and removal stays blocked while any
	// reference remains.
	remove("default", "worker")
	got, err = read(db.Namespace, db.JobID)
	if wantAfterWorker := want[:2]; err != nil || !reflect.DeepEqual(got, wantAfterWorker) {
		t.Fatalf("after worker removal: %+v, %v, want %+v", got, err, wantAfterWorker)
	}
	dbJob, err = s.GetJob(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Unregister(ctx, db, dbJob.ModifyIndex); !errors.Is(err, registry.ErrJobReferenced) {
		t.Fatalf("referenced removal: %v", err)
	}
	remove("default", "web")
	remove("default", "api")
	got, err = read(db.Namespace, db.JobID)
	if err != nil || got == nil || len(got) != 0 {
		t.Fatalf("after consumer removal: %+v, %v", got, err)
	}
	dbJob, err = s.GetJob(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Unregister(ctx, db, dbJob.ModifyIndex); err != nil {
		t.Fatalf("unreferenced removal: %v", err)
	}
	if _, err := read(db.Namespace, db.JobID); !errors.Is(err, registry.ErrJobNotFound) {
		t.Fatalf("removed job dependents: %v", err)
	}
	if got, err := read(otherDB.Namespace, otherDB.JobID); err != nil || !reflect.DeepEqual(got, []registry.Dependent{{JobID: "api", Version: 1, RequiredVersion: 1}}) {
		t.Fatalf("other namespace after removal: %+v, %v", got, err)
	}
}
