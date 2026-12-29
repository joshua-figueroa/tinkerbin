package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
	"github.com/joshua-figueroa/tinkerbin/internal/logging/loggingtest"
)

func TestRequestLog_Levels(t *testing.T) {
	webUI := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("spa")) })
	tests := []struct {
		name, path string
		pingError  error
		wantLevel  string
		wantStatus float64
	}{
		{"API request", "/api/missing", nil, "INFO", 404},
		{"healthy health check", "/api/health", nil, "DEBUG", 200},
		{"failing health check", "/api/health", errors.New("database offline"), "WARN", 503},
		{"web UI file", "/assets/index.js", nil, "DEBUG", 200},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			logs := loggingtest.Start(t)
			router := NewRouter(Dependencies{Database: testPinger{err: test.pingError}, WebUI: webUI})
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, test.path, nil))

			line := logs.Line(t, "request completed")
			if line["level"] != test.wantLevel || line["status"] != test.wantStatus || line["path"] != test.path || line["method"] != "GET" {
				t.Errorf("log line = %v, want %s with status %v", line, test.wantLevel, test.wantStatus)
			}
			if line["bytes"] != float64(response.Body.Len()) {
				t.Errorf("bytes = %v, want %d", line["bytes"], response.Body.Len())
			}
			if _, ok := line["duration_ms"].(float64); !ok {
				t.Errorf("duration_ms = %v, want a number", line["duration_ms"])
			}
		})
	}
}

func TestRequestLog_LeavesOutTheQuery(t *testing.T) {
	logs := loggingtest.Start(t)
	NewRouter(Dependencies{}).ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/missing?q=private-search", nil))

	if strings.Contains(logs.String(), "private-search") {
		t.Errorf("log contains the query: %s", logs)
	}
}

func TestRequestLog_ErrorSharesTheResponsesRequestID(t *testing.T) {
	logs := loggingtest.Start(t)
	router := NewRouter(Dependencies{
		Ideas:        ideasFixture{err: errors.New("stock query failed")},
		IdeasHistory: &historyFixture{},
	})
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/ideas/generate", strings.NewReader(`{}`)))

	requestID := response.Header().Get("X-Request-ID")
	if requestID == "" {
		t.Fatal("response has no X-Request-ID")
	}
	failure := logs.Line(t, "ideas request failed")
	if failure["error"] != "stock query failed" {
		t.Errorf("error = %v, want the cause", failure["error"])
	}
	if failure["request_id"] != requestID || logs.Line(t, "request completed")["request_id"] != requestID {
		t.Errorf("log lines don't share request ID %s:\n%s", requestID, logs)
	}
}

func TestRequestLog_ClientDisconnect(t *testing.T) {
	logs := loggingtest.Start(t)
	ctx, cancel := context.WithCancel(context.Background())
	handler := logRequests(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { cancel() }))
	handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/ideas", nil).WithContext(ctx))

	line := logs.Line(t, "request completed")
	if line["status"] != float64(statusClientClosedRequest) || line["level"] != "INFO" {
		t.Errorf("log line = %v, want INFO with status %d", line, statusClientClosedRequest)
	}
}

func TestRequestLog_Panic(t *testing.T) {
	logs := loggingtest.Start(t)
	handler := logRequests(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic("broken handler") }))

	func() {
		defer func() {
			if recovered := recover(); recovered != http.ErrAbortHandler {
				t.Errorf("recovered %v, want http.ErrAbortHandler so net/http doesn't log it again", recovered)
			}
		}()
		handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/components", nil))
	}()

	line := logs.Line(t, "request panicked")
	stack, _ := line["stack"].(string)
	if line["panic"] != "broken handler" || line["request_id"] == nil || !strings.Contains(stack, "TestRequestLog_Panic") {
		t.Errorf("log line = %v, want the panic, its request ID and its stack", line)
	}
}

func TestRequestLog_KeepsResponseControllerWorking(t *testing.T) {
	loggingtest.Start(t)
	var flushError error
	handler := logRequests(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		flushError = http.NewResponseController(w).Flush()
	}))
	handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/stream", nil))

	if flushError != nil {
		t.Errorf("Flush() error = %v", flushError)
	}
}

func TestIdeasLog_ProviderFailureNamesTheCode(t *testing.T) {
	logs := loggingtest.Start(t)
	router := NewRouter(Dependencies{Ideas: ideasFixture{err: ideas.ErrUnusableResponse}, IdeasHistory: &historyFixture{}})
	router.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/ideas/generate", strings.NewReader(`{}`)))

	line := logs.Line(t, "ideas request failed")
	if line["level"] != "WARN" || line["code"] != "provider_unusable_response" {
		t.Errorf("log line = %v, want WARN with the error code", line)
	}
}
