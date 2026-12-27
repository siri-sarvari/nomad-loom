//go:build embedded

package web

import (
	"crypto/sha256"
	"embed"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

//go:embed dist/index.html
var index string

//go:embed all:dist/ui/assets
var assets embed.FS

// Handler serves the Vite bundle alongside the API and health endpoints.
func Handler(api http.Handler) http.Handler {
	etag := fmt.Sprintf(`"%x"`, sha256.Sum256([]byte(index)))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.EscapedPath()
		if path != "/" && path != "/ui" && !strings.HasPrefix(path, "/ui/") {
			api.ServeHTTP(w, r)
			return
		}
		switch {
		case path == "/" || path == "/ui":
			if allowRead(w, r) {
				http.Redirect(w, r, "/ui/jobs?namespace=default", http.StatusFound)
			}
		case strings.HasPrefix(path, "/ui/assets/"):
			serveAsset(w, r, path)
		case applicationPath(path):
			if allowRead(w, r) {
				w.Header().Set("Cache-Control", "no-cache")
				w.Header().Set("ETag", etag)
				http.ServeContent(w, r, "index.html", time.Time{}, strings.NewReader(index))
			}
		default:
			http.NotFound(w, r)
		}
	})
}

func allowRead(w http.ResponseWriter, r *http.Request) bool {
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		return true
	}
	w.Header().Set("Allow", "GET, HEAD")
	http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
	return false
}

// Match src/urls.ts after single-decoding the ID segment. Unsupported slash IDs
// are not recognized browser routes.
func applicationPath(path string) bool {
	if path == "/ui/jobs" || path == "/ui/register" {
		return true
	}
	rest, ok := strings.CutPrefix(path, "/ui/jobs/")
	if !ok {
		return false
	}
	segment, tail, more := strings.Cut(rest, "/")
	id, err := url.PathUnescape(segment)
	if err != nil || !utf8.ValidString(id) || id == "" || strings.ContainsAny(id, " /\x00") ||
		id == "." || id == ".." || id == "..." {
		return false
	}
	if !more {
		return true
	}
	version, ok := strings.CutPrefix(tail, "versions/")
	// Browser versions must be positive safe integers in canonical decimal form.
	_, err = strconv.ParseUint(version, 10, 53)
	return ok && err == nil && version[0] != '0'
}

func serveAsset(w http.ResponseWriter, r *http.Request, path string) {
	file, err := assets.Open("dist" + path)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	// Embedded regular files support seeking. Directories have no public listing.
	content, ok := file.(io.ReadSeeker)
	if !ok {
		http.NotFound(w, r)
		return
	}
	if !allowRead(w, r) {
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeContent(w, r, path, time.Time{}, content)
}
