// Package registry implements rules for registered job versions.
package registry

import (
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

// ValidateDependencies checks the direct pins of a proposed registration
// and their transitive requirements. The caller supplies a consistent view
// mapping each reachable registered pin to its direct pins, including an
// entry for every leaf. The view must remain valid through commit.
func ValidateDependencies(job JobKey, direct []Pin, registered map[Pin][]Pin) error {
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
					return fmt.Errorf("%w: graph requires versions %d and %d of job %q", ErrDependencyConflict, version, pin.Version, pin.JobID)
				}
				if active[pin.JobKey] {
					return fmt.Errorf("%w: cycle through %q version %d", ErrInvalidDependencies, pin.JobID, pin.Version)
				}
				// A completed branch already checked this entire subtree.
				continue
			}

			children, ok := registered[pin]
			if !ok {
				return fmt.Errorf("%w: job %q version %d", ErrDependencyNotFound, pin.JobID, pin.Version)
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
