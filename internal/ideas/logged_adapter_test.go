package ideas

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/logging/loggingtest"
)

type adapterFixture struct {
	response string
	err      error
}

func (fixture adapterFixture) generate(_ context.Context, request providerRequest) (string, error) {
	request.usage.add(tokenUsage{uncachedInput: 7, cacheRead: 90, output: 3})
	return fixture.response, fixture.err
}

func TestLoggedAdapter(t *testing.T) {
	tests := []struct {
		name      string
		err       error
		message   string
		wantLevel string
	}{
		{"success", nil, "AI request completed", "INFO"},
		{"failure", ErrRateLimited, "AI request failed", "WARN"},
		{"cancelled by the user", context.Canceled, "AI request cancelled", "INFO"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			logs := loggingtest.Start(t)
			adapter := loggedAdapter{provider: "anthropic", model: "fixture-model", next: adapterFixture{"private-response", test.err}}

			response, err := adapter.generate(context.Background(), providerRequest{
				schemaName: "project_ideas", data: "private-data", instructions: "private-instructions",
			})

			if response != "private-response" || err != test.err {
				t.Errorf("generate() = %q, %v, want the adapter's own result", response, err)
			}
			line := logs.Line(t, test.message)
			if line["level"] != test.wantLevel || line["provider"] != "anthropic" || line["model"] != "fixture-model" || line["operation"] != "project_ideas" {
				t.Errorf("log line = %v", line)
			}
			if _, ok := line["duration_ms"].(float64); !ok {
				t.Errorf("duration_ms = %v, want a number", line["duration_ms"])
			}
			if line["input_tokens"] != 7.0 || line["cache_read_tokens"] != 90.0 || line["output_tokens"] != 3.0 {
				t.Errorf("token counts missing: %v", line)
			}
			if test.wantLevel == "WARN" && line["error"] != test.err.Error() {
				t.Errorf("error = %v, want %v", line["error"], test.err)
			}
			if strings.Contains(logs.String(), "private-") {
				t.Errorf("log contains request or response content: %s", logs)
			}
		})
	}
}

func TestProviderFailure_NamesTheHTTPStatusButNotTheBody(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"type":"error","error":{"type":"not_found_error","message":"private-detail"}}`))
	}))
	defer server.Close()

	_, err := newClaude("synthetic-key", "missing-model", server.URL, server.Client()).generate(context.Background(), providerRequest{outputTokens: 1})

	if err == nil || !strings.Contains(err.Error(), "404") || strings.Contains(err.Error(), "private-detail") {
		t.Errorf("error = %v, want the HTTP status without the provider's message", err)
	}
}
