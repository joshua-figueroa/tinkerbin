package httpapi

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
)

type ideasFixture struct {
	err    error
	status ideas.Status
	input  *ideas.Input
}

func (f ideasFixture) Status(context.Context) (ideas.Status, error) { return f.status, nil }
func (f ideasFixture) Generate(_ context.Context, input ideas.Input) (ideas.Result, error) {
	if f.input != nil {
		*f.input = input
	}
	return ideas.Result{Ideas: []ideas.Idea{}}, f.err
}

func TestIdeasHTTP(t *testing.T) {
	const marker = "synthetic-private-data"
	for _, tc := range []struct {
		body   string
		err    error
		status int
		code   string
	}{
		{`{}`, nil, 200, `"ideas":[]`},
		{`{"max_extra_parts":3}`, nil, 400, "validation_failed"},
		{`{"mood":"` + strings.Repeat("é", 201) + `"}`, nil, 400, "validation_failed"},
		{`{"max_extra_parts":1.5}`, nil, 400, "invalid_json"},
		{`{"max_extra_parts":null}`, nil, 400, "invalid_json"},
		{`{"mood":null}`, nil, 400, "invalid_json"},
		{`null`, nil, 400, "invalid_json"},
		{`{}{}`, nil, 400, "invalid_json"},
		{`{"private":1}`, nil, 400, "invalid_json"},
		{`{}`, ideas.ErrNotConfigured, 503, "ideas_not_configured"},
		{`{}`, ideas.ErrInventoryEmpty, 409, "inventory_empty"},
		{`{}`, ideas.ErrKeyRejected, 502, "provider_key_rejected"},
		{`{}`, ideas.ErrRateLimited, 429, "provider_rate_limited"},
		{`{}`, ideas.ErrTimeout, 504, "provider_timeout"},
		{`{}`, ideas.ErrUnusableResponse, 502, "provider_unusable_response"},
		{`{}`, ideas.ErrProviderUnavailable, 502, "provider_unavailable"},
	} {
		t.Run(fmt.Sprintf("%s %s", tc.body, tc.code), func(t *testing.T) {
			err := tc.err
			if err != nil {
				err = fmt.Errorf("%s: %w", marker, err)
			}
			router := NewRouter(Dependencies{Ideas: ideasFixture{err: err}})
			res := httptest.NewRecorder()
			router.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/ideas/generate", strings.NewReader(tc.body)))
			if res.Code != tc.status || !strings.Contains(res.Body.String(), tc.code) || strings.Contains(res.Body.String(), marker) {
				t.Fatalf("%d %s", res.Code, res.Body.String())
			}
		})
	}
	var input ideas.Input
	router := NewRouter(Dependencies{Ideas: ideasFixture{input: &input, status: ideas.Status{Provider: "anthropic", MissingSetting: "ANTHROPIC_API_KEY"}}})
	res := httptest.NewRecorder()
	router.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/ideas/status", nil))
	if res.Code != 200 || !strings.Contains(res.Body.String(), `"missing_setting":"ANTHROPIC_API_KEY"`) || strings.Contains(res.Body.String(), "has_stock") {
		t.Fatalf("%d %s", res.Code, res.Body.String())
	}
	res = httptest.NewRecorder()
	router.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/ideas/generate", strings.NewReader(`{"mood":"  garden ","max_extra_parts":2}`)))
	if res.Code != 200 || input.Mood != "garden" || input.MaxExtraParts != 2 {
		t.Fatalf("status=%d input=%+v", res.Code, input)
	}
}
