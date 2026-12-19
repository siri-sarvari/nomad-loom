package sqlite

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

func execSQL(t *testing.T, db *sql.DB, query string) {
	t.Helper()
	if _, err := db.Exec(query); err != nil {
		t.Fatal(err)
	}
}

func TestRegistrationAndReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "loom.db")
	s := openStore(t, path)
	e := nomad.NewEvaluator("global")
	register := func(r registry.Registration) registry.Pin {
		t.Helper()
		p, err := registry.Register(t.Context(), e, s, r)
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	job := func(id string) registry.Registration {
		return registry.Registration{Jobspec: []byte(`job "` + id + `" {
  namespace = "team"
  task "server" { driver = "docker" }
}`)}
	}
	z := register(job("z"))
	a := register(job("a"))
	r := job("api")
	r.Jobspec = []byte("variable \"n\" { type = number }\r\n" + string(r.Jobspec) + "\r\n# original\r\n")
	r.Variables = []byte(`{ "n": 9007199254740993 }`)
	r.Label = new(" stable ")
	r.Dependencies = []registry.Dependency{{JobID: "z", Version: 1}, {JobID: "a", Version: 1}}
	before := time.Now()
	p := register(r)
	after := time.Now()
	if p.Namespace != "team" || p.JobID != "api" || p.Version != 1 {
		t.Fatalf("identity: %v", p)
	}
	verify := func() {
		t.Helper()
		var source, vars []byte
		var label, stamp string
		var state registry.JobState
		err := s.db.QueryRow(`SELECT jobspec, variables, label, registered_at, last_version, modify_index, default_version
			FROM versions JOIN jobs USING(namespace,job_id)
			WHERE namespace='team' AND job_id='api' AND version=1`).
			Scan(&source, &vars, &label, &stamp, &state.LastVersion, &state.ModifyIndex, &state.DefaultVersion)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(source, r.Jobspec) || !bytes.Equal(vars, r.Variables) || label != *r.Label {
			t.Fatal("registration inputs changed")
		}
		at, err := time.Parse(time.RFC3339Nano, stamp)
		if err != nil || at.Before(before) || at.After(after) || !strings.HasSuffix(stamp, "Z") {
			t.Fatalf("invalid timestamp %q", stamp)
		}
		if state != (registry.JobState{LastVersion: 2, ModifyIndex: 2, DefaultVersion: 2}) {
			t.Fatalf("state: %+v", state)
		}
		tx, err := s.db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		pins, err := (dependencyReader{tx}).DirectDependencies(t.Context(), p)
		if err != nil || !slices.Equal(pins, []registry.Pin{z, a}) {
			t.Fatalf("pins: %v, %v", pins, err)
		}
	}
	second := job("api")
	second.SetDefault, second.ModifyIndex = true, new(int64(1))
	register(second)
	verify()
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s = openStore(t, path)
	defer s.Close()
	verify()
	other := job("api")
	other.Jobspec = bytes.ReplaceAll(other.Jobspec, []byte("team"), []byte("other"))
	other.Dependencies = r.Dependencies
	if _, err := registry.Register(t.Context(), e, s, other); !errors.Is(err, registry.ErrDependencyNotFound) {
		t.Fatalf("cross-namespace pin: %v", err)
	}
	other.Dependencies = nil
	if got := register(other); got.Version != 1 {
		t.Fatalf("other namespace: %v", got)
	}
}

func TestCountersAfterRemoval(t *testing.T) {
	s := openStore(t, filepath.Join(t.TempDir(), "loom.db"))
	defer s.Close()
	execSQL(t, s.db, `INSERT INTO jobs(namespace,job_id,last_version,modify_index,default_version)
		VALUES ('default','api',4,7,NULL)`)
	key := registry.JobKey{Namespace: "default", JobID: "api"}
	r := registry.Registration{Jobspec: []byte("source"), Variables: []byte("{}"), ModifyIndex: new(int64(7))}
	if _, err := s.SaveRegistration(t.Context(), key, r); !errors.Is(err, registry.ErrModifyIndexConflict) {
		t.Fatalf("absent job: %v", err)
	}
	r.ModifyIndex = nil
	got, err := s.SaveRegistration(t.Context(), key, r)
	if err != nil || got != (registry.JobState{LastVersion: 5, ModifyIndex: 8, DefaultVersion: 5}) {
		t.Fatalf("re-registration: %+v, %v", got, err)
	}
}

func TestRegistrationFailure(t *testing.T) {
	s := openStore(t, filepath.Join(t.TempDir(), "loom.db"))
	defer s.Close()
	r := registry.Registration{Jobspec: []byte("source"), Variables: []byte("{}")}
	key := registry.JobKey{Namespace: "default"}
	for _, id := range []string{"a", "b", "api"} {
		key.JobID = id
		if _, err := s.SaveRegistration(t.Context(), key, r); err != nil {
			t.Fatal(err)
		}
	}
	r.SetDefault, r.ModifyIndex = true, new(int64(1))
	r.Dependencies = []registry.Dependency{{JobID: "a", Version: 1}, {JobID: "b", Version: 1}}
	check := func() {
		t.Helper()
		_, err := s.SaveRegistration(t.Context(), key, r)
		if err == nil || errors.Is(err, registry.ErrDependencyNotFound) || strings.Contains(err.Error(), "synthetic") {
			t.Fatalf("operational failure: %v", err)
		}
		var versions, pins, index, def, last int
		err = s.db.QueryRow(`SELECT (SELECT count(*) FROM versions), (SELECT count(*) FROM dependencies),
			modify_index, default_version,last_version FROM jobs WHERE job_id='api'`).Scan(&versions, &pins, &index, &def, &last)
		if err != nil || versions != 3 || pins != 0 || index != 1 || def != 1 || last != 1 {
			t.Fatalf("partial registration: %d %d %d %d %d, %v", versions, pins, index, def, last, err)
		}
	}
	execSQL(t, s.db, `CREATE TRIGGER fail BEFORE INSERT ON dependencies WHEN NEW.position=1
		BEGIN SELECT RAISE(ABORT,'synthetic'); END`)
	check()
	execSQL(t, s.db, `DROP TRIGGER fail; ALTER TABLE dependencies RENAME COLUMN required_job TO unavailable`)
	// Even an absent pin must report the failed lookup, not a missing version.
	r.Dependencies[0].Version = 2
	check()
}

func TestRegistrationDeadlineWaitingForStorage(t *testing.T) {
	s := openStore(t, filepath.Join(t.TempDir(), "loom.db"))
	defer s.Close()
	conn, err := s.db.Conn(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	key := registry.JobKey{Namespace: "default", JobID: "api"}
	r := registry.Registration{Jobspec: []byte("source"), Variables: []byte("{}")}
	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	_, err = s.SaveRegistration(ctx, key, r)
	conn.Close()
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("waiting for connection: %v", err)
	}
	state, err := s.SaveRegistration(t.Context(), key, r)
	if err != nil || state.LastVersion != 1 {
		t.Fatalf("retry: %+v, %v", state, err)
	}
}
