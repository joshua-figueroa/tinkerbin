package httpapi

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
)

type ideasFixture struct {
	cancel context.CancelFunc
	err    error
	status ideas.Status
	input  *ideas.Input
}

func (f ideasFixture) Status(context.Context) (ideas.Status, error) { return f.status, nil }
func (f ideasFixture) Generate(_ context.Context, input ideas.Input) (ideas.Result, error) {
	if f.input != nil {
		*f.input = input
	}
	if f.cancel != nil {
		f.cancel()
		return ideas.Result{Ideas: []ideas.Idea{{Title: "Garden"}}}, nil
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
			history := &historyFixture{}
			router := NewRouter(Dependencies{IdeasHistory: history, Ideas: ideasFixture{err: err}})
			res := httptest.NewRecorder()
			router.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/ideas/generate", strings.NewReader(tc.body)))
			if history.writes != 0 {
				t.Fatal("unexpected write")
			}
			if res.Code != tc.status || !strings.Contains(res.Body.String(), tc.code) || strings.Contains(res.Body.String(), marker) {
				t.Fatalf("%d %s", res.Code, res.Body.String())
			}
		})
	}
	var input ideas.Input
	router := NewRouter(Dependencies{IdeasHistory: &historyFixture{}, Ideas: ideasFixture{input: &input, status: ideas.Status{Provider: "anthropic", MissingSetting: "api_key"}}})
	res := httptest.NewRecorder()
	router.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/ideas/status", nil))
	if res.Code != 200 || !strings.Contains(res.Body.String(), `"missing_setting":"api_key"`) || strings.Contains(res.Body.String(), "has_stock") {
		t.Fatalf("%d %s", res.Code, res.Body.String())
	}
	res = httptest.NewRecorder()
	router.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/ideas/generate", strings.NewReader(`{"mood":"  garden ","max_extra_parts":2}`)))
	if res.Code != 200 || input.Mood != "garden" || input.MaxExtraParts != 2 {
		t.Fatalf("status=%d input=%+v", res.Code, input)
	}
}

type historyFixture struct {
	writes, reads int
	before        *uuid.UUID
	err           error
	live          bool
}

func (f *historyFixture) SaveGeneration(ctx context.Context, r ideas.Result) error {
	f.writes++
	_, deadline := ctx.Deadline()
	f.live = deadline && ctx.Err() == nil && len(r.Ideas) == 1 && r.Ideas[0].Title == "Garden"
	return f.err
}
func (f *historyFixture) ListGenerations(_ context.Context, before *uuid.UUID) (ideas.HistoryPage, error) {
	f.reads++
	f.before = before
	return ideas.HistoryPage{Generations: []ideas.Generation{}}, f.err
}
func TestIdeaHistoryHTTP(t *testing.T) {
	for _, fail := range []bool{false, true} {
		ctx, cancel := context.WithCancel(t.Context())
		h := &historyFixture{}
		if fail {
			h.err = fmt.Errorf("private detail")
		}
		router := NewRouter(Dependencies{IdeasHistory: h, Ideas: ideasFixture{cancel: cancel}})
		res := httptest.NewRecorder()
		router.ServeHTTP(res, httptest.NewRequestWithContext(ctx, "POST", "/api/ideas/generate", strings.NewReader("{}")))
		cancel()
		body := res.Body.String()
		if h.writes != 1 || !h.live {
			t.Fatal("expected one live, bounded write")
		}
		if fail {
			if res.Code != 500 || !strings.Contains(body, "idea_history_save_failed") || strings.Contains(body, "private detail") || strings.Contains(body, "Garden") {
				t.Fatal(body)
			}
		} else if res.Code != 200 || !strings.Contains(body, "Garden") {
			t.Fatal(body)
		}
	}
	h := &historyFixture{}
	router := NewRouter(Dependencies{IdeasHistory: h})
	read := func(query string) *httptest.ResponseRecorder {
		res := httptest.NewRecorder()
		router.ServeHTTP(res, httptest.NewRequest("GET", "/api/ideas/history"+query, nil))
		return res
	}
	if res := read("?before=bad"); res.Code != 400 || h.reads != 0 {
		t.Fatal(res.Body.String())
	}
	id := uuid.New()
	if res := read("?before=" + id.String()); res.Code != 200 || h.before == nil || *h.before != id || res.Header().Get("Cache-Control") != "no-store" {
		t.Fatal(res.Body.String())
	}
	h.err = fmt.Errorf("private detail")
	if res := read(""); res.Code != 500 || strings.Contains(res.Body.String(), "private detail") {
		t.Fatal(res.Body.String())
	}
}

type deleteFixture struct {
	historyFixture
	generation, idea uuid.UUID
}

func (f *deleteFixture) DeleteIdea(_ context.Context, generation, idea uuid.UUID) error {
	f.generation, f.idea = generation, idea
	return f.err
}

func TestDeleteIdeaHTTP(t *testing.T) {
	h := &deleteFixture{}
	router := NewRouter(Dependencies{IdeasHistory: h})
	generation, idea := uuid.New(), uuid.New()
	remove := func(g, i string) *httptest.ResponseRecorder {
		res := httptest.NewRecorder()
		router.ServeHTTP(res, httptest.NewRequest("DELETE", "/api/ideas/history/"+g+"/ideas/"+i, nil))
		return res
	}
	if remove("bad", idea.String()).Code != 400 || remove(generation.String(), "bad").Code != 400 || h.generation != uuid.Nil || h.idea != uuid.Nil {
		t.Fatal("invalid IDs reached repository")
	}
	if res := remove(generation.String(), idea.String()); res.Code != 204 || h.generation != generation || h.idea != idea {
		t.Fatalf("%d %s", res.Code, res.Body.String())
	}
	h.err = fmt.Errorf("private detail")
	if res := remove(generation.String(), idea.String()); res.Code != 500 || strings.Contains(res.Body.String(), "private detail") || !strings.Contains(res.Body.String(), "idea_delete_failed") {
		t.Fatal(res.Body.String())
	}
}
