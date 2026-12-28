package web

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestHandlerFor_ServesAsset(t *testing.T) {
	files := fstest.MapFS{
		"index.html":    &fstest.MapFile{Data: []byte("<html>app</html>")},
		"assets/app.js": &fstest.MapFile{Data: []byte("console.log('app')")},
	}
	response := httptest.NewRecorder()
	handlerFor(files).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/assets/app.js", nil))
	if response.Code != http.StatusOK || response.Body.String() != "console.log('app')" {
		t.Fatalf("asset response = %d %q", response.Code, response.Body.String())
	}
	if got := response.Header().Get("Content-Type"); !strings.Contains(strings.ToLower(got), "javascript") {
		t.Errorf("asset Content-Type = %q, want JavaScript", got)
	}
}

func TestHandlerFor_DeepLinkServesIndex(t *testing.T) {
	files := fstest.MapFS{"index.html": &fstest.MapFile{Data: []byte("<html>app</html>")}}
	response := httptest.NewRecorder()
	handlerFor(files).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/components/123", nil))
	if response.Code != http.StatusOK || response.Body.String() != "<html>app</html>" {
		t.Fatalf("deep-link response = %d %q", response.Code, response.Body.String())
	}
}

func TestHandlerFor_MissingIndexReturnsUnavailable(t *testing.T) {
	response := httptest.NewRecorder()
	handlerFor(fstest.MapFS{}).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/components", nil))
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", response.Code)
	}
	if response.Body.String() != "Web UI not built. Run `make build-web`.\n" {
		t.Errorf("body = %q", response.Body.String())
	}
}
