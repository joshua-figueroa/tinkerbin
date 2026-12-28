package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

type testPinger struct{ err error }

func (pinger testPinger) Ping(context.Context) error { return pinger.err }

func TestHealth_OK(t *testing.T) {
	router := NewRouter(Dependencies{Database: testPinger{}})
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/health", nil))

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", response.Code, http.StatusOK)
	}
	if got := response.Body.String(); got != "{\"database\":\"ok\",\"status\":\"ok\"}\n" {
		t.Errorf("body = %q", got)
	}
	if got := response.Header().Get("Content-Type"); got != "application/json; charset=utf-8" {
		t.Errorf("Content-Type = %q", got)
	}
}

func TestHealth_DatabaseDown(t *testing.T) {
	router := NewRouter(Dependencies{Database: testPinger{err: errors.New("database offline")}})
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/health", nil))

	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want %d", response.Code, http.StatusServiceUnavailable)
	}
	if got := response.Body.String(); got != "{\"database\":\"unreachable\",\"status\":\"degraded\"}\n" {
		t.Errorf("body = %q", got)
	}
}
