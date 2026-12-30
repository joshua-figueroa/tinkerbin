package httpapi

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/drawings"
	"github.com/joshua-figueroa/tinkerbin/internal/fritzing"
)

type savedDrawing struct {
	componentID uuid.UUID
	source      drawings.Source
	drawing     fritzing.Drawing
}

type drawingsFixture struct {
	saved []savedDrawing
	err   error
}

func (f *drawingsFixture) List(context.Context) ([]drawings.Drawing, error) {
	return []drawings.Drawing{}, f.err
}
func (f *drawingsFixture) Save(_ context.Context, id uuid.UUID, source drawings.Source, drawing fritzing.Drawing) (drawings.Drawing, error) {
	f.saved = append(f.saved, savedDrawing{id, source, drawing})
	return drawings.Drawing{ComponentID: id, Title: drawing.Title, Source: source, Pins: drawing.Pins}, f.err
}
func (f *drawingsFixture) SVG(context.Context, uuid.UUID) ([]byte, error) {
	return []byte("<svg/>"), f.err
}
func (f *drawingsFixture) Delete(context.Context, uuid.UUID) error { return f.err }

type libraryFixture struct{ err error }

func (f libraryFixture) Search(string) ([]fritzing.LibraryPart, error) {
	return []fritzing.LibraryPart{{ID: "core/relay.fzp", Title: "Relay", PinCount: 3}}, f.err
}
func (f libraryFixture) Drawing(id string) (fritzing.Drawing, error) {
	if id != "core/relay.fzp" {
		return fritzing.Drawing{}, fritzing.ErrPartNotFound
	}
	return fritzing.Drawing{Title: "Relay", SVG: []byte("<svg>library</svg>"), Pins: []fritzing.Pin{{Name: "GND"}}}, f.err
}

const drawingURL = "/api/components/11111111-1111-4111-8111-111111111111/drawing"

func requestDrawing(repository *drawingsFixture, library PartLibrary, method, path, contentType, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	request.Header.Set("Content-Type", contentType)
	response := httptest.NewRecorder()
	NewRouter(Dependencies{Drawings: repository, PartLibrary: library}).ServeHTTP(response, request)
	return response
}

func TestDrawingsHTTP_SearchSaysWhenTheLibraryIsMissing(t *testing.T) {
	response := requestDrawing(&drawingsFixture{}, libraryFixture{}, http.MethodGet, "/api/fritzing/parts?q=relay", "", "")
	if want := `{"library_ready":true,"parts":[{"id":"core/relay.fzp","title":"Relay","pin_count":3}]}` + "\n"; response.Code != http.StatusOK || response.Body.String() != want {
		t.Errorf("%d %s", response.Code, response.Body)
	}
	response = requestDrawing(&drawingsFixture{}, libraryFixture{err: fritzing.ErrNoLibrary}, http.MethodGet, "/api/fritzing/parts?q=relay", "", "")
	if want := `{"library_ready":false,"parts":[]}` + "\n"; response.Code != http.StatusOK || response.Body.String() != want {
		t.Errorf("%d %s", response.Code, response.Body)
	}
}

func TestDrawingsHTTP_UseLibraryPart(t *testing.T) {
	repository := &drawingsFixture{}
	response := requestDrawing(repository, libraryFixture{}, http.MethodPut, drawingURL, "application/json", `{"library_part_id":"core/relay.fzp"}`)
	if response.Code != http.StatusOK || len(repository.saved) != 1 || repository.saved[0].source != drawings.SourceLibrary || repository.saved[0].drawing.Title != "Relay" {
		t.Fatalf("%d %s, saved %+v", response.Code, response.Body, repository.saved)
	}
	response = requestDrawing(repository, libraryFixture{}, http.MethodPut, drawingURL, "application/json", `{"library_part_id":"../etc/passwd"}`)
	if response.Code != http.StatusNotFound || len(repository.saved) != 1 {
		t.Errorf("unknown part: %d %s", response.Code, response.Body)
	}
	missing := &drawingsFixture{err: drawings.ErrComponentNotFound}
	if response := requestDrawing(missing, libraryFixture{}, http.MethodPut, drawingURL, "application/json", `{"library_part_id":"core/relay.fzp"}`); response.Code != http.StatusNotFound {
		t.Errorf("unknown component: %d %s", response.Code, response.Body)
	}
}

func partFile(t *testing.T) string {
	t.Helper()
	var file bytes.Buffer
	writer := zip.NewWriter(&file)
	for name, contents := range map[string]string{
		"part.led.fzp": `<module><title>My LED</title><views><breadboardView><layers image="breadboard/led.svg"/></breadboardView></views>
			<connectors><connector id="connector0" name="A"><views><breadboardView><p svgId="pin"/></breadboardView></views></connector></connectors></module>`,
		"svg.breadboard.led.svg": `<svg width="1in" height="1in" viewBox="0 0 96 96"><circle id="pin" cx="9" cy="8" r="1"/></svg>`,
	} {
		entry, err := writer.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := entry.Write([]byte(contents)); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return file.String()
}

func TestDrawingsHTTP_PreviewUploadSavesNothing(t *testing.T) {
	const previewURL = "/api/fritzing/part-file"
	repository := &drawingsFixture{}
	response := requestDrawing(repository, libraryFixture{}, http.MethodPost, previewURL, "application/zip", partFile(t))
	var preview struct {
		Title string
		Width float64
		Pins  []fritzing.Pin
		SVG   []byte
	}
	if err := json.Unmarshal(response.Body.Bytes(), &preview); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusOK || preview.Title != "My LED" || preview.Width != 96 || len(preview.Pins) != 1 || !strings.Contains(string(preview.SVG), "<svg") {
		t.Errorf("%d %s", response.Code, response.Body)
	}
	response = requestDrawing(repository, libraryFixture{}, http.MethodPost, previewURL, "application/zip", "hello")
	if response.Code != http.StatusUnprocessableEntity || !strings.Contains(response.Body.String(), "not a .fzpz part") {
		t.Errorf("not a part: %d %s", response.Code, response.Body)
	}
	if len(repository.saved) != 0 {
		t.Errorf("a preview was saved")
	}
}

func TestDrawingsHTTP_Upload(t *testing.T) {
	file := partFile(t)
	repository := &drawingsFixture{}
	response := requestDrawing(repository, libraryFixture{}, http.MethodPost, drawingURL, "application/zip", file)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"pins":[{"name":"A","x":9,"y":8}]`) || repository.saved[0].source != drawings.SourceUpload {
		t.Fatalf("%d %s", response.Code, response.Body)
	}
	for name, testCase := range map[string]struct {
		contentType, body string
		status            int
		message           string
	}{
		"not a part":   {"application/zip", "hello", http.StatusUnprocessableEntity, "This part can't be used: the file is not a .fzpz part"},
		"plain form":   {"text/plain", file, http.StatusUnsupportedMediaType, "application/zip"},
		"far too big":  {"application/zip", strings.Repeat("x", fritzing.MaxArchiveBytes+1), http.StatusRequestEntityTooLarge, "larger than 8 MB"},
		"empty upload": {"application/zip", "", http.StatusUnprocessableEntity, "not a .fzpz part"},
	} {
		t.Run(name, func(t *testing.T) {
			response := requestDrawing(repository, libraryFixture{}, http.MethodPost, drawingURL, testCase.contentType, testCase.body)
			if response.Code != testCase.status || !strings.Contains(response.Body.String(), testCase.message) {
				t.Errorf("%d %s", response.Code, response.Body)
			}
		})
	}
	if len(repository.saved) != 1 {
		t.Errorf("a refused file was saved")
	}
}

func TestDrawingsHTTP_PicturesCannotRunScripts(t *testing.T) {
	for path, want := range map[string]string{
		drawingURL + "/image":                          "<svg/>",
		"/api/fritzing/part/image?id=core%2Frelay.fzp": "<svg>library</svg>",
	} {
		response := requestDrawing(&drawingsFixture{}, libraryFixture{}, http.MethodGet, path, "", "")
		policy := response.Header().Get("Content-Security-Policy")
		if response.Code != http.StatusOK || response.Body.String() != want || response.Header().Get("Content-Type") != "image/svg+xml" ||
			!strings.Contains(policy, "default-src 'none'") || !strings.Contains(policy, "sandbox") || strings.Contains(policy, "script-src") ||
			response.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("%s: %d %v %s", path, response.Code, response.Header(), response.Body)
		}
	}
	response := requestDrawing(&drawingsFixture{err: drawings.ErrNotFound}, libraryFixture{}, http.MethodGet, drawingURL+"/image", "", "")
	if response.Code != http.StatusNotFound {
		t.Errorf("no drawing: %d", response.Code)
	}
}
