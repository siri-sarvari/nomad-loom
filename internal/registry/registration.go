package registry

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
)

var (
	ErrInvalidRegistration = errors.New("invalid registration")
	ErrBlankLabel          = fmt.Errorf("%w: label cannot be blank", ErrInvalidRegistration)
	ErrModifyIndexRequired = errors.New("modify index required")
	ErrModifyIndexConflict = errors.New("modify index conflict")
	ErrTargetMismatch      = errors.New("reviewed target mismatch")
)

// Dependency inherits the namespace of the evaluated job.
type Dependency struct {
	JobID   string `json:"job_id"`
	Version int64  `json:"version"`
}

type Registration struct {
	Jobspec, Variables []byte
	Label              *string
	Dependencies       []Dependency
	SetDefault         bool
	ModifyIndex        *int64
	ReviewedTarget     *nomad.Identity
}

// RegistrationStore validates pins and advances the job in the same
// transaction that saves the evaluated registration.
type RegistrationStore interface {
	SaveRegistration(context.Context, JobKey, Registration) (JobState, error)
}

// JobEvaluator returns the effective identity or an operator-safe diagnostic.
type JobEvaluator interface {
	Evaluate(jobspec, variables []byte) (nomad.Identity, error)
}

// CheckDeadline also checks the clock in case the context timer has not run yet.
func CheckDeadline(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if deadline, ok := ctx.Deadline(); ok && !time.Now().Before(deadline) {
		return context.DeadlineExceeded
	}
	return nil
}

func ValidateLabel(label *string) error {
	if label != nil && strings.TrimSpace(*label) == "" {
		return ErrBlankLabel
	}
	return nil
}

// Evaluate applies the shared validation rules without touching storage.
func Evaluate(ctx context.Context, evaluator JobEvaluator, jobspec, variables []byte) (nomad.Identity, error) {
	if variables == nil {
		variables = []byte("{}")
	}
	if err := CheckDeadline(ctx); err != nil {
		return nomad.Identity{}, err
	}
	id, err := evaluator.Evaluate(jobspec, variables)
	if expired := CheckDeadline(ctx); expired != nil {
		return nomad.Identity{}, expired
	}
	if err != nil {
		return nomad.Identity{}, fmt.Errorf("%w: %w", ErrInvalidRegistration, err)
	}
	if !nomad.ValidJobID(id.JobID) {
		return nomad.Identity{}, fmt.Errorf(`%w: job ID must be nonempty, contain no spaces, forward slashes or null characters, and cannot be ".", ".." or "..."`, ErrInvalidRegistration)
	}
	return id, nil
}

// Register evaluates the inputs locally before acquiring a storage write lock.
func Register(ctx context.Context, evaluator JobEvaluator, store RegistrationStore, r Registration) (Pin, error) {
	if err := ValidateLabel(r.Label); err != nil {
		return Pin{}, err
	}
	if r.Variables == nil {
		r.Variables = []byte("{}")
	}
	id, err := Evaluate(ctx, evaluator, r.Jobspec, r.Variables)
	if err != nil {
		return Pin{}, err
	}
	if r.ReviewedTarget != nil && *r.ReviewedTarget != id {
		return Pin{}, ErrTargetMismatch
	}
	key := JobKey{Namespace: id.Namespace, JobID: id.JobID}
	state, err := store.SaveRegistration(ctx, key, r)
	if err != nil {
		return Pin{}, err
	}
	return Pin{JobKey: key, Version: state.LastVersion}, nil
}

// MaxCounter is the largest integer supported by the registry API.
const MaxCounter = 1<<53 - 1

// JobState retains both counters when removal clears DefaultVersion.
type JobState struct {
	LastVersion, ModifyIndex, DefaultVersion int64
}

// Next computes the state after a registration against the locked job.
func (s JobState) Next(r Registration) (JobState, error) {
	exists := s.DefaultVersion != 0
	if r.ModifyIndex != nil && (!exists || *r.ModifyIndex != s.ModifyIndex) {
		return JobState{}, ErrModifyIndexConflict
	}
	if exists && r.SetDefault && r.ModifyIndex == nil {
		return JobState{}, ErrModifyIndexRequired
	}
	// Both counters must remain representable by the API.
	if s.LastVersion >= MaxCounter || s.ModifyIndex >= MaxCounter {
		return JobState{}, errors.New("job counter exhausted")
	}
	s.LastVersion++
	s.ModifyIndex++
	if !exists || r.SetDefault {
		s.DefaultVersion = s.LastVersion
	}
	return s, nil
}
