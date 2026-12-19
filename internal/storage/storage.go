// Package storage selects the configured adapter at startup.
package storage

import (
	"context"
	"errors"
	"io"

	"github.com/siri-sarvari/nomad-loom/internal/registry"
	"github.com/siri-sarvari/nomad-loom/internal/storage/sqlite"
)

// Store exposes the storage operations required by the server.
type Store interface {
	io.Closer
	registry.RegistrationStore
	registry.Reader
	registry.Editor
	Ready(context.Context) bool
}

func Open(backend, path, region string) (Store, error) {
	switch backend {
	case "sqlite":
		store, err := sqlite.Open(path, region)
		if err != nil {
			return nil, err
		}
		return store, nil
	default:
		return nil, errors.New("unsupported storage backend")
	}
}
