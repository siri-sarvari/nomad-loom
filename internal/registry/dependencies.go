// Package registry implements rules for registered job versions.
package registry

import (
	"context"
	"errors"
	"fmt"
)

// JobKey identifies a job by its effective namespace and Nomad job ID.
type JobKey struct {
	Namespace string
	JobID     string
}

// Pin requires an exact registered version of a job.
type Pin struct {
	JobKey
	Version int64
}

var (
	ErrInvalidDependencies = errors.New("invalid dependencies")
	ErrDependencyNotFound  = errors.New("dependency not found")
	ErrDependencyConflict  = errors.New("dependency conflict")
)

// VersionConflict identifies the two incompatible requirements.
type VersionConflict struct {
	JobID         string
	First, Second int64
}

func (e *VersionConflict) Error() string {
	return fmt.Sprintf("graph requires versions %d and %d of job %q", e.First, e.Second, e.JobID)
}

func (e *VersionConflict) Unwrap() error { return ErrDependencyConflict }

// DependencyReader provides a consistent view of registered versions.
type DependencyReader interface {
	// DirectDependencies returns the exact version's direct pins. A leaf
	// has no pins and no error. A missing version returns ErrDependencyNotFound.
	DirectDependencies(ctx context.Context, pin Pin) ([]Pin, error)
}

// ValidateDependencies follows the proposed registration's direct pins and
// their transitive requirements. The caller must keep the reader's view
// consistent through commit.
func ValidateDependencies(ctx context.Context, job JobKey, direct []Pin, reader DependencyReader) error {
	required := make(map[JobKey]int64)
	active := make(map[JobKey]bool)

	var visit func([]Pin) error
	visit = func(pins []Pin) error {
		seen := make(map[Pin]bool)
		for _, pin := range pins {
			switch {
			case pin.Namespace != job.Namespace:
				return fmt.Errorf("%w: job %q is in namespace %q, expected %q", ErrInvalidDependencies, pin.JobID, pin.Namespace, job.Namespace)
			case pin.JobID == "" || pin.Version < 1:
				return fmt.Errorf("%w: expected a job ID and positive version", ErrInvalidDependencies)
			case pin.JobKey == job:
				return fmt.Errorf("%w: path returns to registering job %q", ErrInvalidDependencies, job.JobID)
			case seen[pin]:
				return fmt.Errorf("%w: duplicate pin for %q version %d", ErrInvalidDependencies, pin.JobID, pin.Version)
			}
			seen[pin] = true

			if version, ok := required[pin.JobKey]; ok {
				if version != pin.Version {
					return &VersionConflict{pin.JobID, version, pin.Version}
				}
				if active[pin.JobKey] {
					return fmt.Errorf("%w: cycle through %q version %d", ErrInvalidDependencies, pin.JobID, pin.Version)
				}
				// A completed branch already checked this entire subtree.
				continue
			}

			children, err := reader.DirectDependencies(ctx, pin)
			if err != nil {
				return fmt.Errorf("read dependencies of job %q version %d: %w", pin.JobID, pin.Version, err)
			}
			required[pin.JobKey] = pin.Version
			active[pin.JobKey] = true
			if err := visit(children); err != nil {
				return err
			}
			delete(active, pin.JobKey)
		}
		return nil
	}
	return visit(direct)
}
