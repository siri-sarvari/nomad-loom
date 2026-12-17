package sqlite

import (
	"bytes"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func openStore(t *testing.T, path string) *Store {
	t.Helper()
	s, err := Open(path)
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
		if err := s.db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 1 {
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

func TestInitializationFailure(t *testing.T) {
	for _, tt := range []struct{ name, setup, want string }{
		{"unrelated database", "CREATE TABLE unrelated (id INTEGER)", "empty SQLite database"},
		{"future version", "PRAGMA application_id = 0x4c4f4f4d; PRAGMA user_version = 2", "unsupported SQLite schema version"},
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
			s, err := Open(path)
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
