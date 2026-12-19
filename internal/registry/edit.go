package registry

import (
	"context"
	"errors"
)

var ErrJobReferenced = errors.New("job is referenced by another registered version")

// Editor checks the job-wide index atomically, even for an unchanged
// value. Zero means missing. Only changes advance the index.
type Editor interface {
	SetDefault(ctx context.Context, pin Pin, index int64) error
	SetLabel(ctx context.Context, pin Pin, index int64, label *string) error
	// Unregister rejects incoming references from any version and removes
	// all versions atomically, retaining both counters.
	Unregister(ctx context.Context, key JobKey, index int64) error
}
