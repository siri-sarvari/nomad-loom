//go:build embedded

package web

import (
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
)

func TestEmbeddedServing(t *testing.T) {
	api := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/jobs" {
			http.NotFound(w, r)
			return
		}
		if r.Method != http.MethodPost {
			http.Error(w, "unexpected API method", http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"status":"synthetic"}`))
	})
	handler := Handler(api)
	serve := func(method, target string, headers map[string]string) *httptest.ResponseRecorder {
		t.Helper()
		request := httptest.NewRequest(method, target, nil)
		for name, value := range headers {
			request.Header.Set(name, value)
		}
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		return recorder
	}

	for _, target := range []string{"/", "/ui"} {
		response := serve(http.MethodGet, target, nil)
		if response.Code != http.StatusFound || response.Header().Get("Location") != "/ui/jobs?namespace=default" {
			t.Errorf("%s: status %d, location %q", target, response.Code, response.Header().Get("Location"))
		}
	}

	route := "/ui/jobs/a%252F%E9%9B%AA%252F%3F%23/versions/2?namespace=dev"
	page := serve(http.MethodGet, route, nil)
	if page.Code != http.StatusOK || !strings.HasPrefix(page.Header().Get("Content-Type"), "text/html") ||
		page.Header().Get("Cache-Control") != "no-cache" || page.Header().Get("ETag") == "" {
		t.Fatalf("application route: status %d, headers %v", page.Code, page.Header())
	}
	html := page.Body.String()
	asset := regexp.MustCompile(`/ui/assets/[^"]+\.js`).FindString(html)
	if asset == "" {
		t.Fatalf("application route references no local script in %q", html)
	}
	for _, target := range []string{"/ui/jobs?namespace=default", "/ui/jobs/register?namespace=dev", "/ui/register", route} {
		direct := serve(http.MethodGet, target, nil)
		if direct.Code != http.StatusOK || direct.Body.String() != html {
			t.Errorf("%s: status %d, unexpected HTML", target, direct.Code)
		}
	}
	head := serve(http.MethodHead, route, nil)
	if head.Code != http.StatusOK || head.Body.Len() != 0 {
		t.Errorf("HEAD application route: status %d, body %q", head.Code, head.Body.String())
	}
	conditional := serve(http.MethodGet, route, map[string]string{"If-None-Match": page.Header().Get("ETag")})
	if conditional.Code != http.StatusNotModified || conditional.Body.Len() != 0 {
		t.Errorf("revalidation: status %d, body %q", conditional.Code, conditional.Body.String())
	}

	script := serve(http.MethodGet, asset, nil)
	if script.Code != http.StatusOK || !strings.Contains(script.Header().Get("Content-Type"), "javascript") ||
		script.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" || script.Body.Len() == 0 {
		t.Errorf("asset %s: status %d, headers %v", asset, script.Code, script.Header())
	}
	assetHead := serve(http.MethodHead, asset, nil)
	if assetHead.Code != http.StatusOK || assetHead.Body.Len() != 0 {
		t.Errorf("HEAD asset: status %d, body %q", assetHead.Code, assetHead.Body.String())
	}

	iconTag := regexp.MustCompile(`(?is)<link[^>]*rel="icon"[^>]*>`).FindString(html)
	iconHref := regexp.MustCompile(`(?is)href="([^"]+)"`).FindStringSubmatch(iconTag)
	if len(iconHref) != 2 || !strings.HasPrefix(iconHref[1], "/ui/assets/") || !strings.HasSuffix(iconHref[1], ".svg") {
		t.Fatalf("application route references no local SVG icon in %q", html)
	}
	icon := serve(http.MethodGet, iconHref[1], nil)
	if icon.Code != http.StatusOK || !strings.Contains(icon.Header().Get("Content-Type"), "image/svg+xml") ||
		icon.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" || icon.Body.Len() == 0 {
		t.Errorf("icon %s: status %d, headers %v", iconHref[1], icon.Code, icon.Header())
	}

	for _, target := range []string{"/unknown", "/ui/missing", "/ui/assets/missing.js", "/ui/jobs/a/extra", "/ui/jobs/...", "/ui/jobs/a%2Fb", "/ui/jobs/a%2Fb/versions/2"} {
		response := serve(http.MethodGet, target, nil)
		if response.Code != http.StatusNotFound {
			t.Errorf("%s: status %d, want 404", target, response.Code)
		}
	}
	for _, target := range []string{"/ui/jobs", "/ui/register"} {
		response := serve(http.MethodPost, target, nil)
		if response.Code != http.StatusMethodNotAllowed || response.Header().Get("Allow") != "GET, HEAD" {
			t.Errorf("POST %s: status %d, allow %q", target, response.Code, response.Header().Get("Allow"))
		}
	}

	apiResponse := serve(http.MethodPost, "/v1/jobs", nil)
	if apiResponse.Code != http.StatusCreated || apiResponse.Body.String() != `{"status":"synthetic"}` ||
		apiResponse.Header().Get("Content-Type") != "application/json" {
		t.Errorf("API response: status %d, body %q, headers %v", apiResponse.Code, apiResponse.Body.String(), apiResponse.Header())
	}
}
