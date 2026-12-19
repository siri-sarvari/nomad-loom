package sqlite

import (
	"context"
	"database/sql"
	"errors"

	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

func (s *Store) SetDefault(ctx context.Context, pin registry.Pin, index int64) error {
	return s.edit(ctx, pin, index, true, nil)
}

func (s *Store) SetLabel(ctx context.Context, pin registry.Pin, index int64, label *string) error {
	if err := registry.ValidateLabel(label); err != nil {
		return err
	}
	return s.edit(ctx, pin, index, false, label)
}

var errEdit = errors.New("cannot update job metadata")

func (s *Store) edit(ctx context.Context, pin registry.Pin, index int64, setDefault bool, label *string) error {
	if index == 0 {
		return registry.ErrModifyIndexRequired
	}
	// BEGIN IMMEDIATE keeps the job and version locked through commit.
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return errEdit
	}
	defer tx.Rollback()

	var current, selected int64
	var version *int64
	var oldLabel *string
	err = tx.QueryRowContext(ctx, `
		SELECT j.modify_index, j.default_version, v.version, v.label`+selectedVersion+activeJob,
		pin.Version, pin.Namespace, pin.JobID).Scan(&current, &selected, &version, &oldLabel)
	switch {
	case err == sql.ErrNoRows:
		return registry.ErrJobNotFound
	case err != nil:
		return errRead
	case version == nil:
		return registry.ErrVersionNotFound
	case current != index:
		return registry.ErrModifyIndexConflict
	}

	if setDefault {
		if selected == pin.Version {
			return nil
		}
		selected = pin.Version
	} else {
		if oldLabel == nil && label == nil || oldLabel != nil && label != nil && *oldLabel == *label {
			return nil
		}
		_, err = tx.ExecContext(ctx, `
			UPDATE versions SET label = ? WHERE namespace = ? AND job_id = ? AND version = ?`,
			label, pin.Namespace, pin.JobID, pin.Version)
		if err != nil {
			return errEdit
		}
	}
	if current >= registry.MaxCounter {
		return errEdit
	}
	_, err = tx.ExecContext(ctx, `
		UPDATE jobs SET default_version = ?, modify_index = ? WHERE namespace = ? AND job_id = ?`,
		selected, current+1, pin.Namespace, pin.JobID)
	if err != nil || tx.Commit() != nil {
		return errEdit
	}
	return nil
}
