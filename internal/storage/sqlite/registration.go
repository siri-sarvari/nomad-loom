package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

// A NULL default marks a removed job. Keep its counters for re-registration.
const registrySchema = `
CREATE TABLE jobs (
	namespace TEXT NOT NULL,
	job_id TEXT NOT NULL,
	last_version INTEGER NOT NULL,
	modify_index INTEGER NOT NULL,
	default_version INTEGER,
	PRIMARY KEY (namespace, job_id),
	FOREIGN KEY (namespace, job_id, default_version)
		REFERENCES versions DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE TABLE versions (
	namespace TEXT NOT NULL,
	job_id TEXT NOT NULL,
	version INTEGER NOT NULL,
	jobspec BLOB NOT NULL,
	variables BLOB NOT NULL,
	label TEXT,
	registered_at TEXT NOT NULL,
	PRIMARY KEY (namespace, job_id, version),
	FOREIGN KEY (namespace, job_id) REFERENCES jobs
) STRICT;

CREATE TABLE dependencies (
	namespace TEXT NOT NULL,
	job_id TEXT NOT NULL,
	version INTEGER NOT NULL,
	position INTEGER NOT NULL,
	required_job TEXT NOT NULL,
	required_version INTEGER NOT NULL,
	PRIMARY KEY (namespace, job_id, version, position),
	FOREIGN KEY (namespace, job_id, version) REFERENCES versions ON DELETE CASCADE,
	FOREIGN KEY (namespace, required_job, required_version) REFERENCES versions
) STRICT;
CREATE INDEX incoming ON dependencies (namespace, required_job, required_version);
PRAGMA user_version = 2;
`

func (s *Store) SaveRegistration(ctx context.Context, key registry.JobKey, r registry.Registration) (registry.JobState, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return registry.JobState{}, errors.New("cannot begin registration")
	}
	defer tx.Rollback()

	var current registry.JobState
	err = tx.QueryRowContext(ctx, `
		SELECT last_version, modify_index, coalesce(default_version, 0)
		FROM jobs WHERE namespace = ? AND job_id = ?`, key.Namespace, key.JobID).
		Scan(&current.LastVersion, &current.ModifyIndex, &current.DefaultVersion)
	if err != nil && err != sql.ErrNoRows {
		return registry.JobState{}, errors.New("cannot read job counters")
	}
	next, err := current.Next(r)
	if err != nil {
		return registry.JobState{}, err
	}
	pins := make([]registry.Pin, len(r.Dependencies))
	for i, d := range r.Dependencies {
		pins[i] = registry.Pin{JobKey: registry.JobKey{Namespace: key.Namespace, JobID: d.JobID}, Version: d.Version}
	}
	if err := registry.ValidateDependencies(ctx, key, pins, dependencyReader{tx}); err != nil {
		return registry.JobState{}, err
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO jobs (namespace, job_id, last_version, modify_index, default_version)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (namespace, job_id) DO UPDATE SET
			last_version = excluded.last_version, modify_index = excluded.modify_index,
			default_version = excluded.default_version`,
		key.Namespace, key.JobID, next.LastVersion, next.ModifyIndex, next.DefaultVersion)
	if err != nil {
		return registry.JobState{}, errors.New("cannot save job counters")
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO versions (namespace, job_id, version, jobspec, variables, label, registered_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`, key.Namespace, key.JobID, next.LastVersion,
		r.Jobspec, r.Variables, r.Label, time.Now().UTC().Format(time.RFC3339Nano))
	if err != nil {
		return registry.JobState{}, errors.New("cannot save job version")
	}
	for i, pin := range pins {
		_, err := tx.ExecContext(ctx, `
			INSERT INTO dependencies (namespace, job_id, version, position, required_job, required_version)
			VALUES (?, ?, ?, ?, ?, ?)`, key.Namespace, key.JobID, next.LastVersion, i, pin.JobID, pin.Version)
		if err != nil {
			return registry.JobState{}, errors.New("cannot save job dependency")
		}
	}
	if err := tx.Commit(); err != nil {
		return registry.JobState{}, errors.New("cannot commit registration")
	}
	return next, nil
}

type dependencyReader struct{ tx *sql.Tx }

func (r dependencyReader) DirectDependencies(ctx context.Context, pin registry.Pin) ([]registry.Pin, error) {
	// A leaf yields one row with NULL dependency columns. A missing version yields none.
	rows, err := r.tx.QueryContext(ctx, `
		SELECT required_job, required_version FROM versions
		LEFT JOIN dependencies USING (namespace, job_id, version)
		WHERE namespace = ? AND job_id = ? AND version = ?
		ORDER BY position`, pin.Namespace, pin.JobID, pin.Version)
	if err != nil {
		return nil, errors.New("cannot query dependencies")
	}
	defer rows.Close()
	var pins []registry.Pin
	for rows.Next() {
		var job sql.NullString
		var version sql.NullInt64
		if err := rows.Scan(&job, &version); err != nil {
			return nil, errors.New("cannot decode dependency")
		}
		if job.Valid {
			pins = append(pins, registry.Pin{JobKey: registry.JobKey{Namespace: pin.Namespace, JobID: job.String}, Version: version.Int64})
		} else {
			pins = []registry.Pin{}
		}
	}
	if rows.Err() != nil {
		return nil, errors.New("cannot read dependencies")
	}
	if pins == nil {
		return nil, registry.ErrDependencyNotFound
	}
	return pins, nil
}
