// Package loggingtest lets tests read what the code under test logs.
package loggingtest

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"sync"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/logging"
)

type Capture struct {
	mutex  sync.Mutex
	output bytes.Buffer
}

func (capture *Capture) Write(line []byte) (int, error) {
	capture.mutex.Lock()
	defer capture.mutex.Unlock()
	return capture.output.Write(line)
}

// Start replaces the default logger until the test ends, so the test can't run in parallel.
func Start(t *testing.T) *Capture {
	t.Helper()
	capture := &Capture{}
	original := slog.Default()
	slog.SetDefault(logging.New(capture, logging.FormatJSON, slog.LevelDebug))
	t.Cleanup(func() { slog.SetDefault(original) })
	return capture
}

func (capture *Capture) String() string {
	capture.mutex.Lock()
	defer capture.mutex.Unlock()
	return capture.output.String()
}

// Line returns the only line logged with the message, and fails the test if there isn't exactly one.
func (capture *Capture) Line(t *testing.T, message string) map[string]any {
	t.Helper()
	var found []map[string]any
	decoder := json.NewDecoder(bytes.NewBufferString(capture.String()))
	for decoder.More() {
		var line map[string]any
		if err := decoder.Decode(&line); err != nil {
			t.Fatalf("decode log line: %v", err)
		}
		if line["msg"] == message {
			found = append(found, line)
		}
	}
	if len(found) != 1 {
		t.Fatalf("%d log lines say %q, want 1. Log:\n%s", len(found), message, capture.String())
	}
	return found[0]
}
