package ideas

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func streamed(stopReason string, blocks ...string) string {
	var events strings.Builder
	send := func(name, data string) { fmt.Fprintf(&events, "event: %s\ndata: %s\n\n", name, data) }
	send("message_start", `{"type":"message_start","message":{"id":"msg","type":"message","role":"assistant","model":"m","content":[],"stop_reason":null,"usage":{"input_tokens":1,"output_tokens":1}}}`)
	for index, block := range blocks {
		send("content_block_start", fmt.Sprintf(`{"type":"content_block_start","index":%d,"content_block":%s}`, index, block))
		if strings.Contains(block, `"server_tool_use"`) {
			send("content_block_delta", fmt.Sprintf(`{"type":"content_block_delta","index":%d,"delta":{"type":"input_json_delta","partial_json":"{\"query\":\"holder\"}"}}`, index))
		}
		send("content_block_stop", fmt.Sprintf(`{"type":"content_block_stop","index":%d}`, index))
	}
	send("message_delta", fmt.Sprintf(`{"type":"message_delta","delta":{"stop_reason":%q},"usage":{"input_tokens":100,"cache_creation_input_tokens":2000,"cache_read_input_tokens":9000,"output_tokens":5,"server_tool_use":{"web_search_requests":1}}}`, stopReason))
	send("message_stop", `{"type":"message_stop"}`)
	return events.String()
}

const (
	searchCall   = `{"type":"server_tool_use","id":"srvtoolu_1","name":"web_search","input":{}}`
	searchResult = `{"type":"web_search_tool_result","tool_use_id":"srvtoolu_1","content":[{"type":"web_search_result","url":"https://example.com","title":"Holder","encrypted_content":"opaque","page_age":null}]}`
)

func runResearch(t *testing.T, status int, replies ...string) (string, []string, error) {
	t.Helper()
	return runCountedResearch(t, nil, status, replies...)
}

func runCountedResearch(t *testing.T, usage *tokenUsage, status int, replies ...string) (string, []string, error) {
	t.Helper()
	var bodies []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		bodies = append(bodies, string(body))
		if status != http.StatusOK {
			http.Error(w, "private upstream text", status)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, replies[min(len(bodies), len(replies))-1])
	}))
	defer server.Close()
	text, err := newClaude("key", "m", server.URL, server.Client()).generate(t.Context(), providerRequest{
		data: "{}", schema: map[string]any{"type": "object"}, outputTokens: 32_000, webResearch: true, usage: usage,
		instructions: "Draw it",
	})
	return text, bodies, err
}

func TestClaudeResearch_ResumesAPausedTurnAndReadsTheLastText(t *testing.T) {
	text, bodies, err := runResearch(t, http.StatusOK,
		streamed("pause_turn", searchCall, searchResult),
		streamed("end_turn", `{"type":"text","text":"Found it."}`, `{"type":"text","text":"{\"ok\":true}"}`))
	if err != nil || text != `{"ok":true}` || len(bodies) != 2 {
		t.Fatalf("text %q, %d requests, %v", text, len(bodies), err)
	}
	var resumed struct {
		Stream   bool
		Tools    []struct{ Type, Name string }
		Messages []struct {
			Role    string
			Content []map[string]any
		}
	}
	if err := json.Unmarshal([]byte(bodies[1]), &resumed); err != nil {
		t.Fatal(err)
	}
	if !resumed.Stream || len(resumed.Tools) != 2 || resumed.Tools[0].Name != "web_search" || resumed.Tools[1].Name != "web_fetch" {
		t.Errorf("request: %+v", resumed)
	}
	if len(resumed.Messages) != 2 || resumed.Messages[1].Role != "assistant" || len(resumed.Messages[1].Content) != 2 {
		t.Fatalf("paused answer was not sent back: %+v", resumed.Messages)
	}
	sent, _ := json.Marshal(resumed.Messages[1].Content)
	for _, kept := range []string{`"query":"holder"`, `"encrypted_content":"opaque"`} {
		if !strings.Contains(string(sent), kept) {
			t.Errorf("resumed turn lost %s: %s", kept, sent)
		}
	}
}

func TestClaudeResearch_Failures(t *testing.T) {
	cases := []struct {
		name     string
		status   int
		reply    string
		want     error
		requests int
	}{
		{"never finishes", 200, streamed("pause_turn", searchCall, searchResult), ErrIncompleteResponse, maxResearchResumes + 1},
		{"cut short", 200, streamed("max_tokens", `{"type":"text","text":"{"}`), ErrIncompleteResponse, 1},
		{"refused", 200, streamed("refusal"), ErrRefusedResponse, 1},
		{"no answer", 200, streamed("end_turn", searchCall, searchResult), ErrUnusableResponse, 1},
		{"key rejected", 401, "", ErrKeyRejected, 1},
		{"rate limited", 429, "", ErrRateLimited, 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, bodies, err := runResearch(t, tc.status, tc.reply)
			if !errors.Is(err, tc.want) || len(bodies) != tc.requests || strings.Contains(fmt.Sprint(err), "private") {
				t.Errorf("got %v after %d requests, want %v", err, len(bodies), tc.want)
			}
		})
	}
}

func TestClaudeResearch_CachesAndCountsEveryStep(t *testing.T) {
	var usage tokenUsage
	_, bodies, err := runCountedResearch(t, &usage, http.StatusOK,
		streamed("pause_turn", searchCall, searchResult), streamed("end_turn", `{"type":"text","text":"{}"}`))
	if err != nil {
		t.Fatal(err)
	}
	for index, body := range bodies {
		var sent struct {
			System []struct {
				CacheControl struct{ Type string } `json:"cache_control"`
			}
		}
		if err := json.Unmarshal([]byte(body), &sent); err != nil || len(sent.System) != 1 || sent.System[0].CacheControl.Type != "ephemeral" {
			t.Errorf("request %d is not cached: %+v (%v)", index, sent, err)
		}
	}
	if want := (tokenUsage{uncachedInput: 200, cacheWrite: 4000, cacheRead: 18000, output: 10, webSearches: 2}); usage != want {
		t.Errorf("usage = %+v, want %+v", usage, want)
	}
}

func TestClaude_SingleRequestsAreNotCached(t *testing.T) {
	var body string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		contents, _ := io.ReadAll(r.Body)
		body = string(contents)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"type":"message","role":"assistant","content":[{"type":"text","text":"{}"}],"stop_reason":"end_turn","usage":{"input_tokens":30,"output_tokens":4}}`)
	}))
	defer server.Close()
	var usage tokenUsage
	_, err := newClaude("key", "m", server.URL, server.Client()).generate(t.Context(), providerRequest{data: "{}", outputTokens: 10, usage: &usage})
	if err != nil || strings.Contains(body, "cache_control") || usage != (tokenUsage{uncachedInput: 30, output: 4}) {
		t.Errorf("body %s, usage %+v, %v", body, usage, err)
	}
}
