package registry

import (
	"context"
	"errors"
	"testing"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
)

func TestRegistrationCounterLimit(t *testing.T) {
	const limit = 9007199254740991
	for _, state := range []JobState{
		{LastVersion: limit, ModifyIndex: 1, DefaultVersion: 1},
		{LastVersion: 1, ModifyIndex: limit, DefaultVersion: 1},
	} {
		if _, err := state.Next(Registration{}); err == nil {
			t.Errorf("advanced exhausted counters %+v", state)
		}
	}

	state := JobState{LastVersion: limit - 1, ModifyIndex: limit - 1, DefaultVersion: 1}
	got, err := state.Next(Registration{})
	if err != nil || got.LastVersion != limit || got.ModifyIndex != limit {
		t.Fatalf("last representable registration: %+v, %v", got, err)
	}
}

type fixedEvaluator struct {
	id            nomad.Identity
	lastJobspec   []byte
	lastVariables []byte
	calls         int
}

func (e *fixedEvaluator) Evaluate(jobspec, variables []byte) (nomad.Identity, error) {
	e.calls++
	e.lastJobspec, e.lastVariables = jobspec, variables
	return e.id, nil
}

type recordingStore struct {
	calls        int
	key          JobKey
	registration Registration
}

func (s *recordingStore) SaveRegistration(_ context.Context, key JobKey, r Registration) (JobState, error) {
	s.calls++
	s.key, s.registration = key, r
	return JobState{LastVersion: 7}, nil
}

func TestEvaluateRegistrationRules(t *testing.T) {
	e := &fixedEvaluator{id: nomad.Identity{Namespace: "team", JobID: "api", Region: "west"}}
	got, err := Evaluate(t.Context(), e, []byte("source"), nil)
	if err != nil || got != e.id || string(e.lastJobspec) != "source" || string(e.lastVariables) != "{}" {
		t.Fatalf("Evaluate() = (%+v, %v), inputs %q %q", got, err, e.lastJobspec, e.lastVariables)
	}
	for _, id := range []string{".", "..", "...", "a/b", "/", "a%2Fb/name"} {
		e.id.JobID = id
		if _, err := Evaluate(t.Context(), e, []byte("source"), []byte("{}")); !errors.Is(err, ErrInvalidRegistration) {
			t.Fatalf("unsupported %q: %v", id, err)
		}
	}
	for _, id := range []string{"a%2Fb", "catalog%2Eapi", "catalog.api"} {
		e.id.JobID = id
		if got, err := Evaluate(t.Context(), e, []byte("source"), []byte("{}")); err != nil || got.JobID != id {
			t.Fatalf("supported %q: got %+v, %v", id, got, err)
		}
	}
}

func TestReviewedTarget(t *testing.T) {
	e := &fixedEvaluator{id: nomad.Identity{Namespace: "team", JobID: "api", Region: "west"}}
	store := &recordingStore{}
	registration := Registration{Jobspec: []byte("source"), Variables: []byte("{}")}

	for _, target := range []nomad.Identity{
		{Namespace: "other", JobID: "api", Region: "west"},
		{Namespace: "team", JobID: "other", Region: "west"},
		{Namespace: "team", JobID: "api", Region: "east"},
	} {
		r := registration
		r.ReviewedTarget = &target
		if _, err := Register(t.Context(), e, store, r); !errors.Is(err, ErrTargetMismatch) || store.calls != 0 {
			t.Fatalf("mismatched target %+v: err %v, saves %d", target, err, store.calls)
		}
	}

	// A changed evaluation with the same inputs must fail before writing.
	target, err := Evaluate(t.Context(), e, []byte("source"), []byte("{}"))
	if err != nil {
		t.Fatal(err)
	}
	e.id = nomad.Identity{Namespace: "team", JobID: "changed", Region: "west"}
	r := registration
	r.ReviewedTarget = &target
	if _, err := Register(t.Context(), e, store, r); !errors.Is(err, ErrTargetMismatch) || store.calls != 0 {
		t.Fatalf("changed evaluation: err %v, saves %d", err, store.calls)
	}

	e.id = nomad.Identity{Namespace: "team", JobID: "a/b", Region: "west"}
	invalidTarget := e.id
	invalid := registration
	invalid.ReviewedTarget = &invalidTarget
	if _, err := Register(t.Context(), e, store, invalid); !errors.Is(err, ErrInvalidRegistration) || store.calls != 0 {
		t.Fatalf("invalid re-evaluation target: err %v, saves %d", err, store.calls)
	}

	e.id = target
	pin, err := Register(t.Context(), e, store, r)
	wantKey := JobKey{Namespace: "team", JobID: "api"}
	if err != nil || pin != (Pin{JobKey: wantKey, Version: 7}) || store.calls != 1 || store.key != wantKey {
		t.Fatalf("matching target: pin %+v, err %v, saves %d, key %+v", pin, err, store.calls, store.key)
	}
	direct := registration
	if pin, err := Register(t.Context(), e, store, direct); err != nil || pin.JobKey != wantKey || store.calls != 2 {
		t.Fatalf("direct registration: pin %+v, err %v, saves %d", pin, err, store.calls)
	}
}
