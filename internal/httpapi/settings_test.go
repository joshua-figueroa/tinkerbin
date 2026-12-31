package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/settings"
)

type settingsFixture struct {
	err     error
	saved   *settings.AIInput
	removed *settings.Provider
}

var fixtureAI = settings.AI{Provider: settings.ProviderAnthropic, Providers: []settings.ProviderSettings{
	{
		ProviderModels: settings.ProviderModels{ID: settings.ProviderAnthropic, Models: []string{"claude-small", "claude-large"}},
		MaskedKey:      "••••••••wxyz",
	},
}}

func (f settingsFixture) GetAI(context.Context) (settings.AI, error) { return fixtureAI, f.err }
func (f settingsFixture) SaveAI(_ context.Context, input settings.AIInput) (settings.AI, error) {
	if f.saved != nil {
		*f.saved = input
	}
	return fixtureAI, f.err
}
func (f settingsFixture) RemoveKey(_ context.Context, provider settings.Provider) (settings.AI, error) {
	if f.removed != nil {
		*f.removed = provider
	}
	return fixtureAI, f.err
}

func requestSettings(deps Dependencies, method, path, body string) *httptest.ResponseRecorder {
	response := httptest.NewRecorder()
	NewRouter(deps).ServeHTTP(response, httptest.NewRequest(method, path, strings.NewReader(body)))
	return response
}

func TestSettingsHTTP_Get(t *testing.T) {
	response := requestSettings(Dependencies{Settings: settingsFixture{}}, http.MethodGet, "/api/settings", "")
	const want = `{"ai":{"provider":"anthropic","providers":[{"id":"anthropic","models":["claude-small","claude-large"],"masked_key":"••••••••wxyz","model":""}]},` +
		`"about":{"version":"0.1.0","copyright":"© 2026 Joshua Figueroa","licence":"AGPL-3.0","source_url":"https://github.com/joshua-figueroa/tinkerbin"}}` + "\n"
	if response.Code != http.StatusOK || response.Body.String() != want {
		t.Fatalf("%d %s\nwant %s", response.Code, response.Body.String(), want)
	}
	if got := response.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control = %q", got)
	}
}

func TestSettingsHTTP_SaveNeverEchoesTheKey(t *testing.T) {
	const key = "synthetic-private-key"
	var saved settings.AIInput
	response := requestSettings(Dependencies{Settings: settingsFixture{saved: &saved}}, http.MethodPut, "/api/settings/ai",
		`{"provider":"anthropic","api_key":" `+key+` ","model":"claude-opus-5-6"}`)
	if response.Code != http.StatusOK || strings.Contains(response.Body.String(), key) || !strings.Contains(response.Body.String(), `"about"`) {
		t.Fatalf("%d %s", response.Code, response.Body.String())
	}
	if saved != (settings.AIInput{Provider: settings.ProviderAnthropic, APIKey: key, Model: "claude-opus-5-6"}) {
		t.Fatalf("saved a different input for provider %q", saved.Provider)
	}
}

func TestSettingsHTTP_RemoveKey(t *testing.T) {
	var removed settings.Provider
	response := requestSettings(Dependencies{Settings: settingsFixture{removed: &removed}}, http.MethodDelete, "/api/settings/ai/providers/openai/key", "")
	if response.Code != http.StatusOK || removed != settings.ProviderOpenAI {
		t.Fatalf("%d %s, removed %q", response.Code, response.Body.String(), removed)
	}
}

func TestSettingsHTTP_Errors(t *testing.T) {
	const marker = "synthetic-private-key"
	for _, testCase := range []struct {
		name, method, path, body string
		err                      error
		status                   int
		want                     string
	}{
		{"unknown field", http.MethodPut, "/api/settings/ai", `{"key":"` + marker + `"}`, nil, 400, "invalid_json"},
		{"invalid key", http.MethodPut, "/api/settings/ai", `{"provider":"openai","api_key":"` + marker + ` x"}`, nil, 422, `"api_key"`},
		{"unlisted model", http.MethodPut, "/api/settings/ai", `{"provider":"openai","model":"gpt-custom"}`, nil, 422, `"model"`},
		{"key required", http.MethodPut, "/api/settings/ai", `{"provider":"openai"}`, &settings.ValidationError{Fields: map[string]string{"api_key": "is required"}}, 422, `"api_key":"is required"`},
		{"unknown provider", http.MethodDelete, "/api/settings/ai/providers/nope/key", "", settings.ErrUnknownProvider, 404, "not_found"},
		{"storage failure", http.MethodGet, "/api/settings", "", errors.New(marker), 500, "internal"},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			response := requestSettings(Dependencies{Settings: settingsFixture{err: testCase.err}}, testCase.method, testCase.path, testCase.body)
			if response.Code != testCase.status || !strings.Contains(response.Body.String(), testCase.want) || strings.Contains(response.Body.String(), marker) {
				t.Fatalf("%d %s", response.Code, response.Body.String())
			}
		})
	}
}
