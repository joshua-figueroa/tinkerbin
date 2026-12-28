package httpapi

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRouter_DeepLinkServesIndex(t *testing.T) {
	router := NewRouter(Dependencies{
		WebUI: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("spa")) }),
	})
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/components/123", nil))
	if response.Code != http.StatusOK || response.Body.String() != "spa" {
		t.Fatalf("GET /components/123 = status %d body %q, want 200 and spa", response.Code, response.Body.String())
	}
}

func TestRouter_UnknownAPIPathIsJSON404(t *testing.T) {
	router := NewRouter(Dependencies{
		WebUI: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("spa")) }),
	})
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/nope", nil))
	if response.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", response.Code, http.StatusNotFound)
	}
	if got := response.Header().Get("Content-Type"); got != "application/json; charset=utf-8" {
		t.Fatalf("Content-Type = %q, want JSON", got)
	}
	if got := response.Body.String(); got != "{\"error\":{\"code\":\"not_found\",\"message\":\"API endpoint not found\"}}\n" {
		t.Errorf("body = %q", got)
	}
}
