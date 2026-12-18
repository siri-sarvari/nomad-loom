package registry

import (
	"context"
	"errors"
	"strings"
	"testing"
)

type dependencyReaderFunc func(context.Context, Pin) ([]Pin, error)

func (f dependencyReaderFunc) DirectDependencies(ctx context.Context, pin Pin) ([]Pin, error) {
	return f(ctx, pin)
}

func TestValidateDependencies(t *testing.T) {
	job := JobKey{"dev", "catalog"}
	older := Pin{job, 1}
	api := Pin{JobKey{"dev", "api"}, 2}
	worker := Pin{JobKey{"dev", "worker"}, 1}
	db := Pin{JobKey{"dev", "database"}, 3}
	next := Pin{db.JobKey, 4}
	foreign := Pin{JobKey{"prod", "database"}, 3}

	for _, tt := range []struct {
		name       string
		direct     []Pin
		registered map[Pin][]Pin
		want       error
	}{
		{"standalone", nil, nil, nil},
		{"shared prerequisite", []Pin{api, worker, db}, map[Pin][]Pin{
			api: {db}, worker: {db}, db: nil, next: {older},
		}, nil},
		{"unknown version", []Pin{db}, map[Pin][]Pin{next: nil}, ErrDependencyNotFound},
		{"missing transitive pin", []Pin{api}, map[Pin][]Pin{api: {db}}, ErrDependencyNotFound},
		{"other namespace", []Pin{foreign}, map[Pin][]Pin{foreign: nil}, ErrInvalidDependencies},
		{"transitive namespace crossing", []Pin{api}, map[Pin][]Pin{
			api: {foreign}, foreign: nil,
		}, ErrInvalidDependencies},
		{"no version", []Pin{{JobKey: db.JobKey}}, nil, ErrInvalidDependencies},
		{"empty ID", []Pin{{JobKey{"dev", ""}, 1}}, nil, ErrInvalidDependencies},
		{"duplicate direct pin", []Pin{db, db}, map[Pin][]Pin{db: nil}, ErrInvalidDependencies},
		{"direct return", []Pin{older}, map[Pin][]Pin{older: nil}, ErrInvalidDependencies},
		{"indirect return", []Pin{api}, map[Pin][]Pin{
			api: {worker}, worker: {older}, older: nil,
		}, ErrInvalidDependencies},
		{"cycle below root", []Pin{api}, map[Pin][]Pin{
			api: {worker}, worker: {api},
		}, ErrInvalidDependencies},
		{"direct conflict", []Pin{db, next}, map[Pin][]Pin{db: nil, next: nil}, ErrDependencyConflict},
		{"conflict across branches", []Pin{api, worker}, map[Pin][]Pin{
			api: {db}, worker: {next}, db: nil, next: nil,
		}, ErrDependencyConflict},
	} {
		t.Run(tt.name, func(t *testing.T) {
			read := make(map[Pin]bool)
			reader := dependencyReaderFunc(func(_ context.Context, pin Pin) ([]Pin, error) {
				if read[pin] {
					t.Fatalf("read %v more than once", pin)
				}
				read[pin] = true
				children, ok := tt.registered[pin]
				if !ok {
					return nil, ErrDependencyNotFound
				}
				return children, nil
			})
			err := ValidateDependencies(t.Context(), job, tt.direct, reader)
			if !errors.Is(err, tt.want) {
				t.Fatalf("ValidateDependencies() = %v, want %v", err, tt.want)
			}
			if tt.want == ErrDependencyConflict {
				for _, detail := range []string{"database", "3", "4"} {
					if !strings.Contains(err.Error(), detail) {
						t.Errorf("conflict %q missing %q", err, detail)
					}
				}
			}
		})
	}
}

func TestValidateDependenciesReadFailure(t *testing.T) {
	api := Pin{JobKey{"dev", "api"}, 2}
	db := Pin{JobKey{"dev", "database"}, 3}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	reader := dependencyReaderFunc(func(ctx context.Context, pin Pin) ([]Pin, error) {
		if pin == api {
			cancel()
			return []Pin{db}, nil
		}
		return nil, ctx.Err()
	})
	err := ValidateDependencies(ctx, JobKey{"dev", "catalog"}, []Pin{api}, reader)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("ValidateDependencies() = %v, want cancellation", err)
	}
}
