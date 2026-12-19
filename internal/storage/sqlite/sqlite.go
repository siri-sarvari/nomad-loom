// Package sqlite owns Loom's SQLite connection and schema.
package sqlite

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"
)

type Store struct {
	db   *sql.DB
	path string
	file os.FileInfo
}

// Open initializes a local file. Only static errors cross the adapter boundary.
func Open(path, region string) (*Store, error) {
	// Resolve the existing directory before cleaning ".." components.
	// The database itself may not exist yet.
	dir, name := filepath.Split(path)
	if name == "" || name == "." || name == ".." {
		return nil, errors.New("invalid storage path")
	}
	if dir != "" {
		resolved, err := filepath.EvalSymlinks(dir)
		if err != nil {
			return nil, errors.New("cannot open SQLite database directory")
		}
		path = filepath.Join(resolved, name)
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return nil, errors.New("invalid storage path")
	}
	// Escape the filename so it cannot override connection settings.
	uri := url.URL{Scheme: "file", Path: filepath.ToSlash(abs), RawQuery: "_txlock=immediate&_pragma=foreign_keys(ON)&_pragma=synchronous(FULL)"}
	db, err := sql.Open("sqlite", uri.String())
	if err != nil {
		return nil, errors.New("cannot open SQLite database")
	}
	db.SetMaxOpenConns(1)
	if err := initialize(db, region); err != nil {
		db.Close()
		return nil, err
	}
	file, err := os.Stat(abs)
	if err != nil {
		db.Close()
		return nil, errors.New("cannot inspect SQLite database")
	}
	return &Store{db, abs, file}, nil
}

// Ready verifies the original database and exercises the rollback journal.
func (s *Store) Ready(ctx context.Context) bool {
	// An open connection can keep reading an unlinked or replaced file.
	file, err := os.Stat(s.path)
	if err != nil || !os.SameFile(s.file, file) {
		return false
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false
	}
	defer tx.Rollback()
	var id int
	if err := tx.QueryRowContext(ctx, "PRAGMA application_id").Scan(&id); err != nil || id != applicationID {
		return false
	}
	return checkWrite(ctx, tx) == nil && ctx.Err() == nil
}

func (s *Store) Close() error {
	if err := s.db.Close(); err != nil {
		return errors.New("cannot close SQLite database")
	}
	return nil
}

// SQLite reserves application_id and user_version for the file owner.
const (
	applicationID = 0x4c4f4f4d // LOOM
	schemaVersion = 3
)

//go:embed schema.sql
var schema string

func initialize(db *sql.DB, region string) error {
	tx, err := db.Begin()
	if err != nil {
		return errors.New("cannot open SQLite database for writing")
	}
	defer tx.Rollback()

	var id, version int
	if err := tx.QueryRow("PRAGMA application_id").Scan(&id); err != nil {
		return errors.New("cannot read SQLite application ID")
	}
	if err := tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return errors.New("cannot read SQLite schema version")
	}
	if id == applicationID {
		if version != schemaVersion {
			return errors.New("unsupported SQLite schema version. Use a matching Loom build or a fresh storage.path")
		}
		var storedRegion string
		if err := tx.QueryRow("SELECT nomad_region FROM installation WHERE id = 1").Scan(&storedRegion); err != nil {
			return errors.New("cannot read the database Nomad region")
		}
		if storedRegion != region {
			return errors.New("nomad.region differs from the database region. Restore the original region or use a fresh storage.path")
		}
		return checkWrite(context.Background(), tx)
	}
	if id != 0 || version != 0 {
		return errors.New("unexpected SQLite application ID")
	}
	var empty bool
	if err := tx.QueryRow("SELECT NOT EXISTS (SELECT 1 FROM sqlite_schema)").Scan(&empty); err != nil || !empty {
		return errors.New("expected an empty SQLite database")
	}
	if _, err := tx.Exec(schema); err != nil {
		return errors.New("cannot create SQLite schema")
	}
	if _, err := tx.Exec("INSERT INTO installation (id, nomad_region) VALUES (1, ?)", region); err != nil {
		return errors.New("cannot store the database Nomad region")
	}
	if _, err := tx.Exec(fmt.Sprintf("PRAGMA application_id = %d; PRAGMA user_version = %d", applicationID, schemaVersion)); err != nil {
		return errors.New("cannot identify SQLite database")
	}
	if err := tx.Commit(); err != nil {
		return errors.New("cannot commit SQLite initialization")
	}
	return nil
}

// BEGIN IMMEDIATE alone can succeed on read-only storage. Rewrite the
// validated application ID to exercise the journal, then roll back.
func checkWrite(ctx context.Context, tx *sql.Tx) error {
	if _, err := tx.ExecContext(ctx, fmt.Sprintf("PRAGMA application_id = %d", applicationID)); err != nil {
		return errors.New("cannot write SQLite database or journal")
	}
	if err := tx.Rollback(); err != nil {
		return errors.New("cannot roll back SQLite write check")
	}
	return nil
}
