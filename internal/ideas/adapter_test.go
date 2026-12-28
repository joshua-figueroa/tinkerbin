package ideas

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type adapterContract struct {
	newAdapter                               func(string, *http.Client) adapter
	checkRequest                             func(*testing.T, *http.Request)
	success, refusal, truncated, missingText string
	errorEnvelope                            func(int, string) string
	extra                                    []wireCase
}

func TestClaudeContract(t *testing.T) {
	message := func(reason, content string) string {
		return fmt.Sprintf(`{"id":"msg_fixture","type":"message","role":"assistant","model":"fixture-model","content":%s,"stop_reason":%q,"usage":{"input_tokens":10,"output_tokens":10}}`, content, reason)
	}
	text := fmt.Sprintf(`[{"type":"text","text":%q}]`, `{"ideas":[`+validIdea+`]}`)
	runAdapterContract(t, adapterContract{
		newAdapter: func(url string, client *http.Client) adapter {
			return newClaude("synthetic-key", "fixture-model", url, client)
		},
		checkRequest: func(t *testing.T, r *http.Request) {
			var body struct {
				Model        string
				MaxTokens    int `json:"max_tokens"`
				Messages     []struct{ Content []struct{ Text string } }
				OutputConfig struct {
					Format struct {
						Type   string
						Schema map[string]any
					}
				} `json:"output_config"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Error(err)
				return
			}
			if r.URL.Path != "/v1/messages" || r.Header.Get("x-api-key") != "synthetic-key" || body.Model != "fixture-model" || body.MaxTokens != outputTokens || body.OutputConfig.Format.Type != "json_schema" || !sameOutputSchema(body.OutputConfig.Format.Schema) {
				t.Errorf("unexpected request: %+v %s", body, r.URL.Path)
			}
			if len(body.Messages) != 1 || len(body.Messages[0].Content) != 1 || !strings.Contains(body.Messages[0].Content[0].Text, "BOARD-01") {
				t.Error("inventory absent from message")
			}
		},
		errorEnvelope: func(status int, detail string) string {
			return fmt.Sprintf(`{"type":"error","error":{"type":"fixture_error","message":%q}}`, detail)
		},
		success:     message("end_turn", text),
		refusal:     message("refusal", text),
		truncated:   message("max_tokens", text),
		missingText: message("end_turn", `[]`),
	})
}

type loopbackTransport struct {
	url       string
	transport http.RoundTripper
}

func (l loopbackTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.Scheme+"://"+r.URL.Host != l.url {
		return nil, errors.New("fixture only allows loopback server")
	}
	return l.transport.RoundTrip(r)
}

type wireCase struct {
	name     string
	code     int
	response string
	want     error
	raw      bool
}

func runAdapterContract(t *testing.T, contract adapterContract) {
	t.Helper()
	const sensitive = "synthetic-upstream-private-text"
	cases := []wireCase{
		{"success", 200, contract.success, nil, false},
		{"key rejected", 401, sensitive, ErrKeyRejected, false},
		{"permission rejected", 403, sensitive, ErrKeyRejected, false},
		{"rate limit", 429, sensitive, ErrRateLimited, false},
		{"upstream error", 503, sensitive, ErrProviderUnavailable, false},
		{"upstream timeout", 504, sensitive, ErrTimeout, false},
		{"refusal", 200, contract.refusal, ErrUnusableResponse, false},
		{"truncation", 200, contract.truncated, ErrUnusableResponse, false},
		{"missing text", 200, contract.missingText, ErrUnusableResponse, false},
		{"malformed JSON", 200, `{"bad":`, ErrUnusableResponse, false},
		{"deadline", 200, "", ErrTimeout, false},
		{"cancellation", 200, "", context.Canceled, false},
	}
	for _, tc := range append(cases, contract.extra...) {
		t.Run(tc.name, func(t *testing.T) {
			var requests atomic.Int32
			received := make(chan struct{}, 1)
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if requests.Add(1) > 1 {
					http.Error(w, "duplicate fixture request", http.StatusInternalServerError)
					return
				}
				contract.checkRequest(t, r)
				if tc.name == "deadline" || tc.name == "cancellation" {
					received <- struct{}{}
					<-r.Context().Done()
					return
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tc.code)
				if tc.code >= 400 && contract.errorEnvelope != nil && !tc.raw {
					fmt.Fprint(w, contract.errorEnvelope(tc.code, tc.response))
				} else {
					fmt.Fprint(w, tc.response)
				}
			}))
			defer server.Close()
			client := server.Client()
			client.Transport = loopbackTransport{server.URL, client.Transport}
			suggester := newSuggester("fixture", fixtureStock, contract.newAdapter(server.URL, client))
			if _, err := suggester.Status(t.Context()); err != nil || requests.Load() != 0 {
				t.Fatalf("status made a provider request: %v", err)
			}
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			if tc.name == "deadline" {
				deadlineCtx, stop := context.WithTimeout(ctx, 500*time.Millisecond)
				defer stop()
				ctx = deadlineCtx
			}
			if tc.name == "cancellation" {
				go func() {
					select {
					case <-received:
						cancel()
					case <-ctx.Done():
					}
				}()
			}
			result, err := suggester.Generate(ctx, Input{})
			if !errors.Is(err, tc.want) || (err != nil && strings.Contains(err.Error(), sensitive)) || requests.Load() != 1 {
				t.Fatalf("unexpected error or request count: %v, %d", err, requests.Load())
			}
			if tc.want == nil && (len(result.Ideas) != 1 || result.Ideas[0].OwnedParts[0].ComponentID != fixtureID) {
				t.Fatalf("result: %+v", result)
			}
		})
	}
}

func sameOutputSchema(actual map[string]any) bool {
	got, _ := json.Marshal(actual)
	want, _ := json.Marshal(outputSchema())
	return bytes.Equal(got, want)
}
