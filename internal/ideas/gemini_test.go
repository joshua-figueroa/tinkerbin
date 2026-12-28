package ideas

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func TestGeminiContract(t *testing.T) {
	candidate := func(reason, parts string) string {
		return fmt.Sprintf(`{"candidates":[{"content":{"role":"model","parts":%s},"finishReason":%q}]}`, parts, reason)
	}
	text := fmt.Sprintf(`[{"text":"fixture thought","thought":true},{"text":%q}]`, `{"ideas":[`+validIdea+`]}`)
	runAdapterContract(t, adapterContract{
		newAdapter: func(url string, client *http.Client) adapter {
			adapter, err := newGemini("synthetic-key", "fixture-model", url, client)
			if err != nil {
				t.Fatal(err)
			}
			return adapter
		},
		checkRequest: func(t *testing.T, r *http.Request) {
			var body struct {
				GenerationConfig struct {
					ResponseMIMEType   string         `json:"responseMimeType"`
					ResponseJSONSchema map[string]any `json:"responseJsonSchema"`
					MaxOutputTokens    int            `json:"maxOutputTokens"`
				} `json:"generationConfig"`
				Contents          []struct{ Parts []struct{ Text string } }
				SystemInstruction struct{ Parts []struct{ Text string } }
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Error(err)
				return
			}
			config := body.GenerationConfig
			if r.URL.Path != "/v1beta/models/fixture-model:generateContent" || r.Header.Get("x-goog-api-key") != "synthetic-key" || config.MaxOutputTokens != outputTokens || config.ResponseMIMEType != "application/json" || !sameOutputSchema(config.ResponseJSONSchema) {
				t.Errorf("unexpected request: %+v %s", body, r.URL.Path)
			}
			if len(body.Contents) != 1 || len(body.Contents[0].Parts) != 1 || !strings.Contains(body.Contents[0].Parts[0].Text, "BOARD-01") || len(body.SystemInstruction.Parts) != 1 || body.SystemInstruction.Parts[0].Text != instructions {
				t.Error("inventory or instructions absent")
			}
		},
		success:     candidate("STOP", text),
		refusal:     `{"promptFeedback":{"blockReason":"SAFETY"},"candidates":[]}`,
		truncated:   strings.Replace(candidate("MAX_TOKENS", text), `"finishReason"`, `"continuationToken":"Zml4dHVyZQ==","finishReason"`, 1),
		missingText: candidate("STOP", `[]`),
		errorEnvelope: func(status int, detail string) string {
			return fmt.Sprintf(`{"error":{"code":%d,"message":%q,"status":"FIXTURE_ERROR"}}`, status, detail)
		},
		extra: []wireCase{
			{name: "candidate safety", code: 200, response: candidate("SAFETY", text), want: ErrUnusableResponse},
			{name: "Gemini invalid key details", code: 400, response: `{"error":{"code":400,"message":"synthetic-upstream-private-text","status":"INVALID_ARGUMENT","details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"API_KEY_INVALID","domain":"googleapis.com"}]}}`, want: ErrKeyRejected, raw: true},
			{name: "other bad request", code: 400, response: "synthetic-upstream-private-text", want: ErrProviderUnavailable},
		},
	})
}
