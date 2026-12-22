//go:build !embedded

package web

import "net/http"

// Handler leaves the default build independent of frontend assets.
func Handler(api http.Handler) http.Handler { return api }
