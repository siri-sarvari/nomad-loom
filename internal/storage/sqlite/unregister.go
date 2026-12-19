package sqlite

import (
	"context"
	"database/sql"
	"errors"

	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

var errUnregister = errors.New("cannot unregister job")

func (s *Store) Unregister(ctx context.Context, key registry.JobKey, index int64) error {
	if index == 0 {
		return registry.ErrModifyIndexRequired
	}
	// BEGIN IMMEDIATE serializes the reference check with registration.
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return errUnregister
	}
	defer tx.Rollback()

	var current int64
	var referenced bool
	err = tx.QueryRowContext(ctx, `
		SELECT j.modify_index, EXISTS (
			SELECT 1 FROM dependencies d WHERE d.namespace = j.namespace AND d.required_job = j.job_id
		) FROM jobs j`+activeJob, key.Namespace, key.JobID).Scan(&current, &referenced)
	switch {
	case err == sql.ErrNoRows:
		return registry.ErrJobNotFound
	case err != nil:
		return errRead
	case current != index:
		return registry.ErrModifyIndexConflict
	case referenced:
		return registry.ErrJobReferenced
	case current >= registry.MaxCounter:
		return errUnregister
	}

	_, err = tx.ExecContext(ctx, `
		UPDATE jobs SET default_version = NULL, modify_index = ? WHERE namespace = ? AND job_id = ?`,
		current+1, key.Namespace, key.JobID)
	if err != nil {
		return errUnregister
	}
	// Deleting versions also cascades to their outgoing dependencies.
	_, err = tx.ExecContext(ctx, `DELETE FROM versions WHERE namespace = ? AND job_id = ?`, key.Namespace, key.JobID)
	if err != nil || tx.Commit() != nil {
		return errUnregister
	}
	return nil
}
