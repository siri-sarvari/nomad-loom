// Package storage selects the configured adapter at startup.
package storage

import (
	"errors"
	"io"

	"github.com/siri-sarvari/nomad-loom/internal/storage/sqlite"
)

func Open(backend, path string) (io.Closer, error) {
	switch backend {
	case "sqlite":
		store, err := sqlite.Open(path)
		if err != nil {
			return nil, err
		}
		return store, nil
	default:
		return nil, errors.New("unsupported storage backend")
	}
}
