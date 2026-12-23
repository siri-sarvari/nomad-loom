package registry

import (
	"context"
	"errors"
)

var (
	ErrJobNotFound     = errors.New("job not found")
	ErrVersionNotFound = errors.New("version not found")
)

// Reader returns a consistent snapshot per call. Source is separate from metadata.
type Reader interface {
	ListNamespaces(context.Context) ([]string, error)
	ListJobs(context.Context, string) ([]Job, error)
	GetJob(context.Context, JobKey) (Job, error)
	ListVersions(context.Context, JobKey) ([]VersionSummary, error)
	GetVersion(context.Context, Pin) (VersionDetail, error)
	ListDependents(context.Context, JobKey) ([]Dependent, error)
	GetSource(context.Context, Pin) (Source, error)
}

type Job struct {
	JobID          string `json:"job_id"`
	Namespace      string `json:"namespace"`
	DefaultVersion int64  `json:"default_version"`
	VersionCount   int64  `json:"version_count"`
	ModifyIndex    int64  `json:"modify_index"`
}

type VersionSummary struct {
	Version      int64   `json:"version"`
	Label        *string `json:"label"`
	RegisteredAt string  `json:"registered_at"`
	IsDefault    bool    `json:"is_default"`
}

type VersionDetail struct {
	JobID     string `json:"job_id"`
	Namespace string `json:"namespace"`
	VersionSummary
	Dependencies []Dependency `json:"dependencies"`
}

type Dependent struct {
	JobID           string `json:"job_id"`
	Version         int64  `json:"version"`
	RequiredVersion int64  `json:"required_version"`
}

type Source struct {
	Jobspec, Variables []byte
}
