package storage_test

import (
	"errors"
	"reflect"
	"testing"

	"github.com/siri-sarvari/nomad-loom/internal/registry"
	"github.com/siri-sarvari/nomad-loom/internal/storage"
)

func twoVersions(t *testing.T, s storage.Store) registry.Pin {
	t.Helper()
	key := registry.JobKey{Namespace: "default", JobID: "api"}
	for range 2 {
		if _, err := s.SaveRegistration(t.Context(), key, registration("api")); err != nil {
			t.Fatal(err)
		}
	}
	return registry.Pin{JobKey: key, Version: 2}
}

func checkEdits(t *testing.T, s storage.Store) {
	ctx := t.Context()
	p := twoVersions(t, s)
	consumer := registry.Pin{JobKey: registry.JobKey{Namespace: p.Namespace, JobID: "worker"}, Version: 1}
	r := registration("worker", registry.Dependency{JobID: p.JobID, Version: 1})
	if _, err := s.SaveRegistration(ctx, consumer.JobKey, r); err != nil {
		t.Fatal(err)
	}

	check := func(err, want error, index, selected int64, label *string) {
		t.Helper()
		if !errors.Is(err, want) {
			t.Fatalf("got %v, want %v", err, want)
		}
		job, err := s.GetJob(ctx, p.JobKey)
		if err != nil || job.ModifyIndex != index || job.DefaultVersion != selected || job.VersionCount != 2 {
			t.Fatalf("job %+v, %v", job, err)
		}
		v, err := s.GetVersion(ctx, p)
		if err != nil || !reflect.DeepEqual(v.Label, label) || v.IsDefault != (selected == p.Version) {
			t.Fatalf("version %+v, %v", v, err)
		}
	}
	missing := p
	missing.Version++
	label := new(" candidate ")
	check(s.SetDefault(ctx, p, 0), registry.ErrModifyIndexRequired, 2, 1, nil)
	check(s.SetLabel(ctx, p, 0, label), registry.ErrModifyIndexRequired, 2, 1, nil)
	check(s.SetDefault(ctx, missing, 2), registry.ErrVersionNotFound, 2, 1, nil)
	check(s.SetLabel(ctx, missing, 2, label), registry.ErrVersionNotFound, 2, 1, nil)
	check(s.SetLabel(ctx, p, 2, label), nil, 3, 1, label)
	check(s.SetLabel(ctx, p, 2, label), registry.ErrModifyIndexConflict, 3, 1, label)
	check(s.SetLabel(ctx, p, 3, label), nil, 3, 1, label)
	check(s.SetDefault(ctx, p, 3), nil, 4, 2, label)
	check(s.SetDefault(ctx, p, 3), registry.ErrModifyIndexConflict, 4, 2, label)
	check(s.SetDefault(ctx, p, 4), nil, 4, 2, label)
	check(s.SetLabel(ctx, p, 4, nil), nil, 5, 2, nil)
	check(s.SetLabel(ctx, p, 5, nil), nil, 5, 2, nil)

	v, err := s.GetVersion(ctx, consumer)
	if err != nil || !reflect.DeepEqual(v.Dependencies, r.Dependencies) {
		t.Fatalf("consumer pins %v, %v", v.Dependencies, err)
	}
}

func checkConcurrentEdits(t *testing.T, s storage.Store) {
	ctx := t.Context()
	p := twoVersions(t, s)
	start := make(chan struct{})
	done := make(chan error, 1)
	go func() {
		<-start
		done <- s.SetLabel(ctx, p, 2, new("candidate"))
	}()
	close(start)
	selectErr, labelErr := s.SetDefault(ctx, p, 2), <-done
	job, err := s.GetJob(ctx, p.JobKey)
	if err != nil || job.ModifyIndex != 3 || job.VersionCount != 2 {
		t.Fatalf("job %+v, %v", job, err)
	}
	v, err := s.GetVersion(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	switch {
	case selectErr == nil && errors.Is(labelErr, registry.ErrModifyIndexConflict):
		if job.DefaultVersion != 2 || v.Label != nil {
			t.Fatal("expected only default change")
		}
	case labelErr == nil && errors.Is(selectErr, registry.ErrModifyIndexConflict):
		if job.DefaultVersion != 1 || v.Label == nil || *v.Label != "candidate" {
			t.Fatal("expected only label change")
		}
	default:
		t.Fatalf("default: %v, label: %v", selectErr, labelErr)
	}
}
