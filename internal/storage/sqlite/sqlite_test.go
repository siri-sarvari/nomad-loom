package sqlite

import (
	"bytes"
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func openStore(t *testing.T, path string) *Store {
	t.Helper()
	s, err := Open(path, "global")
	if err != nil {
		t.Fatal(err)
	}

	return s
}

func TestRestartAndOfflineRestore(t *testing.T) {
	path := filepath.Join(t.TempDir(), "loom.db")
	s := openStore(t, path)
	if _, err := s.db.Exec("CREATE TABLE sample (value TEXT); INSERT INTO sample VALUES ('saved')"); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	backup, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	verify := func() {
		t.Helper()
		s := openStore(t, path)
		var value string
		if err := s.db.QueryRow("SELECT value FROM sample").Scan(&value); err != nil || value != "saved" {
			t.Fatalf("value = %q, err = %v", value, err)
		}
		var version int
		if err := s.db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != schemaVersion {
			t.Fatalf("schema version = %d, err = %v", version, err)
		}
		if err := s.Close(); err != nil {
			t.Fatal(err)
		}
	}
	verify()
	// Even rewriting the same version changes SQLite's file change counter.
	if after, err := os.ReadFile(path); err != nil || !bytes.Equal(backup, after) {
		t.Fatalf("restart changed the database or read failed: %v", err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, backup, 0600); err != nil {
		t.Fatal(err)
	}
	verify()
}

func TestRegionBeforeRegistration(t *testing.T) {
	path := filepath.Join(t.TempDir(), "loom.db")
	if err := openStore(t, path).Close(); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	s, err := Open(path, "Global")
	if err == nil {
		s.Close()
		t.Fatal("accepted a different region")
	}
	if after, err := os.ReadFile(path); err != nil || !bytes.Equal(before, after) {
		t.Fatalf("region mismatch changed database or read failed: %v", err)
	}
}

func TestInitializationFailure(t *testing.T) {
	for _, tt := range []struct{ name, setup, want string }{
		{"unrelated database", "CREATE TABLE unrelated (id INTEGER)", "empty SQLite database"},
		{"future version", fmt.Sprintf("PRAGMA application_id = 0x4c4f4f4d; PRAGMA user_version = %d", schemaVersion+1), "unsupported SQLite schema version"},
		{"before region binding", "PRAGMA application_id = 0x4c4f4f4d; PRAGMA user_version = 2", "unsupported SQLite schema version"},
		{"missing region", fmt.Sprintf("PRAGMA application_id = 0x4c4f4f4d; PRAGMA user_version = %d", schemaVersion), "cannot read the database Nomad region"},
		{"Phase 1", "PRAGMA application_id = 0x4c4f4f4d; PRAGMA user_version = 1", "fresh storage.path"},
		{"foreign ID", "PRAGMA application_id = 42", "unexpected SQLite application ID"},
		{"invalid file", "", "cannot"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "synthetic-secret.db")
			if tt.setup == "" {
				if err := os.WriteFile(path, []byte("synthetic-secret"), 0600); err != nil {
					t.Fatal(err)
				}
			} else {
				db, err := sql.Open("sqlite", path)
				if err != nil {
					t.Fatal(err)
				}
				_, err = db.Exec(tt.setup)
				if closeErr := db.Close(); closeErr != nil {
					t.Fatal(closeErr)
				}
				if err != nil {
					t.Fatal(err)
				}
			}
			before, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			s, err := Open(path, "global")
			if err == nil {
				s.Close()
				t.Fatal("unexpected success")
			}
			if !strings.Contains(err.Error(), tt.want) || strings.Contains(err.Error(), "synthetic-secret") {
				t.Fatalf("unexpected error: %v", err)
			}
			if after, err := os.ReadFile(path); err != nil || !bytes.Equal(before, after) {
				t.Fatalf("failed startup changed database or read failed: %v", err)
			}
		})
	}
}

func TestRestartRequiresWritableStorage(t *testing.T) {
	for _, target := range []string{"database", "directory"} {
		t.Run(target, func(t *testing.T) {
			dir := t.TempDir()
			path := filepath.Join(dir, "loom.db")
			if err := openStore(t, path).Close(); err != nil {
				t.Fatal(err)
			}

			name, mode := path, os.FileMode(0400)
			if target == "directory" {
				name, mode = dir, 0500
			}
			if err := os.Chmod(name, mode); err != nil {
				t.Fatal(err)
			}
			defer os.Chmod(name, mode|0200)

			// Privileged users and some filesystems can bypass mode bits.
			probe := path
			if target == "directory" {
				probe = filepath.Join(dir, "probe")
			}
			if f, err := os.OpenFile(probe, os.O_CREATE|os.O_WRONLY, 0600); err == nil {
				f.Close()
				t.Skip("write permission restriction not enforced")
			}
			if s, err := Open(path, "global"); err == nil {
				s.Close()
				t.Fatalf("startup succeeded with a read-only %s", target)
			}
		})
	}
}

func TestStoragePathTraversal(t *testing.T) {
	t.Chdir(t.TempDir())
	if err := os.MkdirAll("volume/current", 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("volume/current", "active"); err != nil {
		t.Skipf("symlink unavailable: %v", err)
	}
	s := openStore(t, "volume/loom.db")
	if _, err := s.db.Exec("CREATE TABLE sample (value TEXT)"); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}

	reopened := openStore(t, "active/../loom.db")
	defer reopened.Close()
	if _, err := reopened.db.Exec("INSERT INTO sample VALUES ('saved')"); err != nil {
		t.Fatalf("expected the existing database: %v", err)
	}
}

func TestInvalidStoragePaths(t *testing.T) {
	for _, path := range []string{"missing/../loom.db", "loom.db/", "loom.db/."} {
		t.Run(path, func(t *testing.T) {
			t.Chdir(t.TempDir())
			if s, err := Open(path, "global"); err == nil {
				s.Close()
				t.Errorf("accepted invalid path %q", path)
			}
			if _, err := os.Stat("loom.db"); !os.IsNotExist(err) {
				t.Errorf("expected no database, stat returned %v", err)
			}
		})
	}
}

func TestReadinessRequiresOriginalDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "loom.db")
	store := openStore(t, path)
	defer store.Close()
	if err := os.Rename(path, path+".old"); err != nil {
		t.Fatal(err)
	}
	if store.Ready(t.Context()) {
		t.Error("ready with missing database")
	}
	replacement := openStore(t, path)
	defer replacement.Close()
	if store.Ready(t.Context()) {
		t.Error("ready with replaced database")
	}
}

func TestReadinessRequiresWritableJournal(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "loom.db")
	store := openStore(t, path)
	defer store.Close()
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(dir, 0500); err != nil {
		t.Fatal(err)
	}
	defer os.Chmod(dir, 0700)
	if f, err := os.CreateTemp(dir, "probe"); err == nil {
		f.Close()
		t.Skip("write permission restriction not enforced")
	}
	if store.Ready(t.Context()) {
		t.Error("ready without permission to create a rollback journal")
	}
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if !store.Ready(t.Context()) {
		t.Error("not ready after restoring directory permissions")
	}
	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(before, after) {
		t.Error("readiness changed database contents")
	}
	if _, err := os.Stat(path + "-journal"); !os.IsNotExist(err) {
		t.Errorf("expected no rollback journal, stat returned %v", err)
	}
}

func TestReadinessAfterCancellation(t *testing.T) {
	store := openStore(t, filepath.Join(t.TempDir(), "loom.db"))
	defer store.Close()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if store.Ready(ctx) {
		t.Error("ready with canceled context")
	}
	if !store.Ready(t.Context()) {
		t.Error("not ready after canceled probe")
	}
}
