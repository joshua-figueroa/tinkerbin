package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/drawingdraft"
	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
)

type draftGeneratorFixture struct {
	response string
	err      error
}

func (f draftGeneratorFixture) Status(context.Context) (ideas.Status, error) {
	return ideas.Status{Available: true, Provider: "anthropic"}, nil
}
func (f draftGeneratorFixture) Generate(context.Context, ideas.StructuredRequest) (string, error) {
	return f.response, f.err
}

const draftResponse = `{"width_mm":90,"height_mm":80,"size_confirmed":false,"artwork":"<rect width=\"780\" height=\"800\"/>","pins":[{"name":"+","x":900,"y":100}],"unconfirmed":["Size"],"sources":[{"title":"Listing","url":"https://example.com"}],"existing_part":{"title":"","url":"","file_url":""}}`

func requestDraft(generator draftGeneratorFixture, method, path, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	NewRouter(Dependencies{
		Drawings: &drawingsFixture{}, PartLibrary: libraryFixture{}, DrawingDrafts: drawingdraft.New(generator, nil),
	}).ServeHTTP(response, request)
	return response
}

func TestDrawingDraftsHTTP_StatusSaysWhetherThePartCanBeResearched(t *testing.T) {
	response := requestDraft(draftGeneratorFixture{}, http.MethodGet, "/api/fritzing/drawing-draft-status", "")
	if got := strings.TrimSpace(response.Body.String()); got != `{"available":true,"provider":"anthropic","web_research":true}` {
		t.Errorf("status: %s", got)
	}
}

func TestDrawingDraftsHTTP_DraftThenResize(t *testing.T) {
	response := requestDraft(draftGeneratorFixture{response: draftResponse}, http.MethodPost, "/api/fritzing/drawing-drafts", `{"name":"Holder","expected_provider":"anthropic"}`)
	var draft map[string]any
	if err := json.Unmarshal(response.Body.Bytes(), &draft); err != nil || response.Code != http.StatusOK {
		t.Fatalf("%d %s", response.Code, response.Body)
	}
	if draft["width_mm"] != 90.0 || draft["size_confirmed"] != false || draft["title"] != "Holder" || draft["svg"] == "" {
		t.Errorf("draft: %v", draft)
	}
	if _, present := draft["existing_part"]; present {
		t.Error("an absent existing part was reported")
	}

	for _, tc := range []struct {
		width float64
		code  int
	}{{45, http.StatusOK}, {900, http.StatusUnprocessableEntity}} {
		body, _ := json.Marshal(map[string]any{"archive": draft["archive"], "width_mm": tc.width, "height_mm": 80})
		if resized := requestDraft(draftGeneratorFixture{}, http.MethodPost, "/api/fritzing/drawing-drafts/size", string(body)); resized.Code != tc.code {
			t.Errorf("width %v: %d %s", tc.width, resized.Code, resized.Body)
		}
	}
	if other := requestDraft(draftGeneratorFixture{}, http.MethodPost, "/api/fritzing/drawing-drafts/size", `{"archive":"eA==","width_mm":10,"height_mm":10}`); other.Code != http.StatusUnprocessableEntity {
		t.Errorf("not a part: %d %s", other.Code, other.Body)
	}
}

func TestDrawingDraftsHTTP_Failures(t *testing.T) {
	cases := []struct {
		err  error
		code int
		name string
	}{
		{ideas.ErrTimeout, http.StatusGatewayTimeout, "ai_timeout"},
		{ideas.ErrRefusedResponse, http.StatusBadGateway, "ai_refused_response"},
		{ideas.ErrIncompleteResponse, http.StatusBadGateway, "drawing_draft_unusable"},
		{ideas.ErrKeyRejected, http.StatusBadGateway, "ai_key_rejected"},
		{drawingdraft.ErrNoPins, http.StatusUnprocessableEntity, "drawing_pins_unknown"},
	}
	for _, tc := range cases {
		response := requestDraft(draftGeneratorFixture{err: tc.err}, http.MethodPost, "/api/fritzing/drawing-drafts", `{"name":"Holder","expected_provider":"anthropic"}`)
		if response.Code != tc.code || !strings.Contains(response.Body.String(), tc.name) {
			t.Errorf("%v: %d %s", tc.err, response.Code, response.Body)
		}
	}
}
