package httpapi

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/vision"
)

type staticVisionClient struct{ status vision.Status }

func (client staticVisionClient) Status(context.Context) vision.Status { return client.status }
func (staticVisionClient) IdentifyImage(context.Context, []byte, string) ([]vision.Detection, error) {
	return nil, vision.ErrUnavailable
}

func TestVisionStatus_Available(t *testing.T) {
	router := NewRouter(Dependencies{Vision: staticVisionClient{status: vision.Status{Available: true, Version: "0.1.0"}}})
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/vision/status", nil))
	if response.Code != http.StatusOK || response.Body.String() != "{\"available\":true,\"version\":\"0.1.0\"}\n" {
		t.Fatalf("response = %d %q", response.Code, response.Body.String())
	}
}

func TestVisionStatus_Unavailable(t *testing.T) {
	router := NewRouter(Dependencies{Vision: vision.NewUnavailableClient()})
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/vision/status", nil))
	if response.Code != http.StatusOK || response.Body.String() != "{\"available\":false,\"version\":\"\"}\n" {
		t.Fatalf("response = %d %q", response.Code, response.Body.String())
	}
}
