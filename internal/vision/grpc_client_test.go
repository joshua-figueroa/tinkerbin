package vision

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	visionv1 "github.com/joshua-figueroa/tinkerbin/internal/gen/tinkerbin/vision/v1"
	"github.com/joshua-figueroa/tinkerbin/internal/gen/tinkerbin/vision/v1/visionv1connect"
	"github.com/joshua-figueroa/tinkerbin/internal/logging/loggingtest"
)

type testVisionService struct{}

func (testVisionService) GetStatus(context.Context, *connect.Request[visionv1.GetStatusRequest]) (*connect.Response[visionv1.GetStatusResponse], error) {
	return connect.NewResponse(&visionv1.GetStatusResponse{Ready: true, Version: "test"}), nil
}

func (testVisionService) IdentifyImage(_ context.Context, request *connect.Request[visionv1.IdentifyImageRequest]) (*connect.Response[visionv1.IdentifyImageResponse], error) {
	return connect.NewResponse(&visionv1.IdentifyImageResponse{
		Detections: []*visionv1.Detection{{
			Label: "resistor", Confidence: 0.75,
			Box: &visionv1.BoundingBox{X: 0.1, Y: 0.2, Width: 0.3, Height: 0.4},
		}},
	}), nil
}

func startTestGRPCServer(t *testing.T) (*httptest.Server, Client) {
	t.Helper()
	mux := http.NewServeMux()
	prefix, handler := visionv1connect.NewVisionServiceHandler(testVisionService{})
	mux.Handle(prefix, handler)
	server := httptest.NewUnstartedServer(mux)
	protocols := new(http.Protocols)
	protocols.SetUnencryptedHTTP2(true)
	server.Config.Protocols = protocols
	server.Start()
	t.Cleanup(server.Close)
	address := strings.TrimPrefix(server.URL, "http://")
	return server, NewGRPCClient(address)
}

func TestGRPCClient_StatusAvailable(t *testing.T) {
	_, client := startTestGRPCServer(t)
	if status := client.Status(context.Background()); status != (Status{Available: true, Version: "test"}) {
		t.Fatalf("Status() = %+v, want available test status", status)
	}
}

func TestGRPCClient_IdentifyImageMapsDetections(t *testing.T) {
	_, client := startTestGRPCServer(t)
	detections, err := client.IdentifyImage(context.Background(), []byte("png"), "image/png")
	if err != nil {
		t.Fatalf("IdentifyImage() error = %v", err)
	}
	want := []Detection{{Label: "resistor", Confidence: 0.75, Box: BoundingBox{X: 0.1, Y: 0.2, Width: 0.3, Height: 0.4}}}
	if len(detections) != 1 || detections[0] != want[0] {
		t.Errorf("IdentifyImage() = %#v, want %#v", detections, want)
	}
}

func TestGRPCClient_StatusUnavailableAfterServerStops(t *testing.T) {
	server, client := startTestGRPCServer(t)
	if status := client.Status(context.Background()); !status.Available {
		t.Fatalf("initial Status() = %+v, want available", status)
	}
	server.Close()
	started := time.Now()
	status := client.Status(context.Background())
	if elapsed := time.Since(started); elapsed >= 1500*time.Millisecond {
		t.Errorf("Status() after server stop took %s, want under 1.5s", elapsed)
	}
	if status != (Status{}) {
		t.Errorf("Status() after server stop = %+v, want unavailable status", status)
	}
}

func TestGRPCClient_IdentifyImageWhenDownIsErrUnavailable(t *testing.T) {
	server, client := startTestGRPCServer(t)
	server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_, err := client.IdentifyImage(ctx, []byte("png"), "image/png")
	if !errors.Is(err, ErrUnavailable) {
		t.Fatalf("IdentifyImage() error = %v, want ErrUnavailable", err)
	}
}

func TestUnavailableClient(t *testing.T) {
	client := NewUnavailableClient()
	if status := client.Status(context.Background()); status != (Status{}) {
		t.Errorf("Status() = %+v, want unavailable", status)
	}
	if _, err := client.IdentifyImage(context.Background(), []byte("png"), "image/png"); !errors.Is(err, ErrUnavailable) {
		t.Errorf("IdentifyImage() error = %v, want ErrUnavailable", err)
	}
}

func TestGRPCClient_StatusLogsWhyVisionIsUnavailable(t *testing.T) {
	logs := loggingtest.Start(t)
	server, client := startTestGRPCServer(t)
	server.Close()

	client.Status(context.Background())

	line := logs.Line(t, "vision service unavailable")
	if line["level"] != "DEBUG" || line["error"] == "" || line["error"] == nil {
		t.Errorf("log line = %v, want DEBUG with the cause", line)
	}
}
