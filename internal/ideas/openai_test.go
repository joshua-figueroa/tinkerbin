package ideas

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func TestOpenAIContract(t *testing.T) {
	response := func(status, content string) string {
		return fmt.Sprintf(`{"id":"resp_fixture","object":"response","status":%q,"output":[{"id":"msg_fixture","type":"message","role":"assistant","status":"completed","content":%s}]}`, status, content)
	}
	text := fmt.Sprintf(`[{"type":"output_text","text":%q,"annotations":[]}]`, `{"ideas":[`+validIdea+`]}`)
	runAdapterContract(t, adapterContract{
		newAdapter: func(url string, client *http.Client) adapter {
			return newOpenAI("synthetic-key", "fixture-model", url+"/v1/", client)
		},
		checkRequest: func(t *testing.T, r *http.Request) {
			var body struct {
				Model           string
				Store           *bool
				MaxOutputTokens int `json:"max_output_tokens"`
				Input           string
				Instructions    string
				Text            struct {
					Format struct {
						Type   string
						Strict bool
						Schema map[string]any
					}
				}
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Error(err)
				return
			}
			if r.URL.Path != "/v1/responses" || r.Header.Get("Authorization") != "Bearer synthetic-key" || body.Model != "fixture-model" || body.Store == nil || *body.Store || body.MaxOutputTokens != outputTokens || body.Text.Format.Type != "json_schema" || !body.Text.Format.Strict || !sameOutputSchema(body.Text.Format.Schema) {
				t.Errorf("unexpected request: %+v %s", body, r.URL.Path)
			}
			if !strings.Contains(body.Input, "BOARD-01") || body.Instructions != instructions {
				t.Error("inventory or instructions absent")
			}
		},
		success:     response("completed", text),
		refusal:     response("completed", `[{"type":"refusal","refusal":"synthetic refusal"}]`),
		truncated:   response("incomplete", text),
		missingText: response("completed", `[]`),
		errorEnvelope: func(status int, detail string) string {
			return fmt.Sprintf(`{"error":{"type":"fixture_error","code":%q,"message":%q}}`, fmt.Sprint(status), detail)
		},
	})
}
