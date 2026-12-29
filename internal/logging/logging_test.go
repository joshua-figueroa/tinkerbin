package logging

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/buildinfo"
)

func TestNew_JSONLinesCarryServiceVersionAndRequestID(t *testing.T) {
	var output bytes.Buffer
	logger := New(&output, FormatJSON, slog.LevelInfo)

	logger.InfoContext(WithRequestID(context.Background(), "request-1"), "hello", "component", "led")

	var line map[string]any
	if err := json.Unmarshal(output.Bytes(), &line); err != nil {
		t.Fatalf("log line is not JSON: %v", err)
	}
	want := map[string]any{
		"msg": "hello", "component": "led", "request_id": "request-1",
		"service": "tinkerbin", "version": buildinfo.Version,
	}
	for key, value := range want {
		if line[key] != value {
			t.Errorf("%s = %v, want %v", key, line[key], value)
		}
	}
}

func TestNew_RequestIDSurvivesLoggerWith(t *testing.T) {
	var output bytes.Buffer
	logger := New(&output, FormatText, slog.LevelInfo).With("part", "relay")

	logger.InfoContext(WithRequestID(context.Background(), "request-1"), "hello")

	if !strings.Contains(output.String(), "request_id=request-1") {
		t.Errorf("log line = %q, want the request ID", output.String())
	}
}

func TestNew_OmitsRequestIDOutsideARequest(t *testing.T) {
	var output bytes.Buffer
	New(&output, FormatJSON, slog.LevelInfo).Info("hello")

	if strings.Contains(output.String(), "request_id") {
		t.Errorf("log line = %q, want no request ID", output.String())
	}
}

func TestNew_TextLeavesOutServiceAndVersion(t *testing.T) {
	var output bytes.Buffer
	New(&output, FormatText, slog.LevelInfo).Info("hello")

	if line := output.String(); !strings.Contains(line, "msg=hello") || strings.Contains(line, "service=") || strings.Contains(line, "version=") {
		t.Errorf("log line = %q, want msg without service or version", line)
	}
}

func TestNew_HidesLinesBelowTheLevel(t *testing.T) {
	var output bytes.Buffer
	New(&output, FormatJSON, slog.LevelWarn).Info("hello")

	if output.Len() != 0 {
		t.Errorf("log output = %q, want nothing", output.String())
	}
}
