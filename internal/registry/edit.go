package registry

import "context"

// Editor checks the job-wide index atomically, even for an unchanged
// value. Zero means missing. Only changes advance the index.
type Editor interface {
	SetDefault(ctx context.Context, pin Pin, index int64) error
	SetLabel(ctx context.Context, pin Pin, index int64, label *string) error
}
