package sqlite

import (
	"context"
	"database/sql"
	"errors"

	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

var errRead = errors.New("cannot read registry")

func (s *Store) ListNamespaces(ctx context.Context) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, `
 SELECT DISTINCT namespace FROM jobs
 WHERE default_version IS NOT NULL
 ORDER BY namespace`)
	if err != nil {
		return nil, errRead
	}
	defer rows.Close()
	namespaces := []string{}
	for rows.Next() {
		var namespace string
		if err := rows.Scan(&namespace); err != nil {
			return nil, errRead
		}
		namespaces = append(namespaces, namespace)
	}
	if rows.Err() != nil {
		return nil, errRead
	}
	return namespaces, nil
}

// Count retained versions because last_version survives removal.
const jobQuery = `
 SELECT job_id, namespace, default_version,
   (SELECT count(*) FROM versions v WHERE v.namespace = j.namespace AND v.job_id = j.job_id),
   modify_index
 FROM jobs j WHERE namespace = ? AND default_version IS NOT NULL`

func (s *Store) ListJobs(ctx context.Context, namespace string) ([]registry.Job, error) {
	rows, err := s.db.QueryContext(ctx, jobQuery+" ORDER BY job_id", namespace)
	if err != nil {
		return nil, errRead
	}
	defer rows.Close()
	jobs := []registry.Job{}
	for rows.Next() {
		var j registry.Job
		if err := rows.Scan(&j.JobID, &j.Namespace, &j.DefaultVersion, &j.VersionCount, &j.ModifyIndex); err != nil {
			return nil, errRead
		}
		jobs = append(jobs, j)
	}
	if rows.Err() != nil {
		return nil, errRead
	}
	return jobs, nil
}

func (s *Store) GetJob(ctx context.Context, key registry.JobKey) (registry.Job, error) {
	var j registry.Job
	err := s.db.QueryRowContext(ctx, jobQuery+" AND job_id = ?", key.Namespace, key.JobID).
		Scan(&j.JobID, &j.Namespace, &j.DefaultVersion, &j.VersionCount, &j.ModifyIndex)
	if err == sql.ErrNoRows {
		return registry.Job{}, registry.ErrJobNotFound
	}
	if err != nil {
		return registry.Job{}, errRead
	}
	return j, nil
}

func (s *Store) ListVersions(ctx context.Context, key registry.JobKey) ([]registry.VersionSummary, error) {
	rows, err := s.db.QueryContext(ctx, `
 SELECT version, label, registered_at, version = default_version
 FROM jobs JOIN versions USING(namespace,job_id)
 WHERE namespace = ? AND job_id = ? AND default_version IS NOT NULL
 ORDER BY version DESC`, key.Namespace, key.JobID)
	if err != nil {
		return nil, errRead
	}
	defer rows.Close()
	var versions []registry.VersionSummary
	for rows.Next() {
		var v registry.VersionSummary
		if err := rows.Scan(&v.Version, &v.Label, &v.RegisteredAt, &v.IsDefault); err != nil {
			return nil, errRead
		}
		versions = append(versions, v)
	}
	if rows.Err() != nil {
		return nil, errRead
	}
	if len(versions) == 0 {
		return nil, registry.ErrJobNotFound
	}
	return versions, nil
}

// A missing job yields no rows. An existing job without incoming references
// yields one LEFT JOIN row with NULL dependency columns.
func (s *Store) ListDependents(ctx context.Context, key registry.JobKey) ([]registry.Dependent, error) {
	rows, err := s.db.QueryContext(ctx, `
 SELECT d.job_id, d.version, d.required_version
 FROM jobs j
 LEFT JOIN dependencies d ON d.namespace = j.namespace AND d.required_job = j.job_id
 WHERE j.namespace = ? AND j.job_id = ? AND j.default_version IS NOT NULL
 ORDER BY d.job_id, d.version, d.required_version`, key.Namespace, key.JobID)
	if err != nil {
		return nil, errRead
	}
	defer rows.Close()
	dependents := []registry.Dependent{}
	found := false
	for rows.Next() {
		found = true
		var job sql.NullString
		var version, required sql.NullInt64
		if err := rows.Scan(&job, &version, &required); err != nil {
			return nil, errRead
		}
		if job.Valid {
			dependents = append(dependents, registry.Dependent{
				JobID: job.String, Version: version.Int64, RequiredVersion: required.Int64,
			})
		}
	}
	if rows.Err() != nil {
		return nil, errRead
	}
	if !found {
		return nil, registry.ErrJobNotFound
	}
	return dependents, nil
}

// A missing version leaves a job row with NULL version columns. A missing
// job yields no rows. Keep both decisions in the same snapshot as the read.
const selectedVersion = `
 FROM jobs j
 LEFT JOIN versions v ON v.namespace = j.namespace AND v.job_id = j.job_id AND v.version = ?`
const activeJob = ` WHERE j.namespace = ? AND j.job_id = ? AND j.default_version IS NOT NULL`

func (s *Store) GetVersion(ctx context.Context, pin registry.Pin) (registry.VersionDetail, error) {
	rows, err := s.db.QueryContext(ctx, `
 SELECT v.registered_at, v.label, j.default_version, d.required_job, d.required_version`+selectedVersion+`
 LEFT JOIN dependencies d ON d.namespace = v.namespace AND d.job_id = v.job_id AND d.version = v.version`+activeJob+" ORDER BY d.position",
		pin.Version, pin.Namespace, pin.JobID)
	if err != nil {
		return registry.VersionDetail{}, errRead
	}
	defer rows.Close()
	var detail registry.VersionDetail
	for rows.Next() {
		var registered *string
		var def int64
		var job *string
		var version *int64
		if err := rows.Scan(&registered, &detail.Label, &def, &job, &version); err != nil {
			return registry.VersionDetail{}, errRead
		}
		if registered == nil {
			return registry.VersionDetail{}, registry.ErrVersionNotFound
		}
		detail.JobID, detail.Namespace = pin.JobID, pin.Namespace
		detail.Version, detail.RegisteredAt, detail.IsDefault = pin.Version, *registered, pin.Version == def
		if job != nil {
			detail.Dependencies = append(detail.Dependencies, registry.Dependency{JobID: *job, Version: *version})
		}
	}
	if rows.Err() != nil {
		return registry.VersionDetail{}, errRead
	}
	if detail.Version == 0 {
		return registry.VersionDetail{}, registry.ErrJobNotFound
	}
	return detail, nil
}

func (s *Store) GetSource(ctx context.Context, pin registry.Pin) (registry.Source, error) {
	var source registry.Source
	err := s.db.QueryRowContext(ctx, "SELECT v.jobspec, v.variables"+selectedVersion+activeJob, pin.Version, pin.Namespace, pin.JobID).
		Scan(&source.Jobspec, &source.Variables)
	if err == sql.ErrNoRows {
		return registry.Source{}, registry.ErrJobNotFound
	}
	if err != nil {
		return registry.Source{}, errRead
	}
	if source.Jobspec == nil {
		return registry.Source{}, registry.ErrVersionNotFound
	}
	return source, nil
}
