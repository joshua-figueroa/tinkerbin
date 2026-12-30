package httpapi

import (
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/joshua-figueroa/tinkerbin/internal/drawings"
	"github.com/joshua-figueroa/tinkerbin/internal/fritzing"
)

// PartLibrary is Fritzing's part library on this machine.
type PartLibrary interface {
	Search(query string) ([]fritzing.LibraryPart, error)
	Drawing(id string) (fritzing.Drawing, error)
}

type drawingHandlers struct {
	repository drawings.Repository
	library    PartLibrary
}

func (handlers drawingHandlers) register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/component-drawings", handlers.list)
	mux.HandleFunc("PUT /api/components/{id}/drawing", handlers.useLibraryPart)
	mux.HandleFunc("POST /api/components/{id}/drawing", handlers.upload)
	mux.HandleFunc("DELETE /api/components/{id}/drawing", handlers.delete)
	mux.HandleFunc("GET /api/components/{id}/drawing/image", handlers.image)
	// A part's ID holds a slash, so it travels as a query parameter.
	mux.HandleFunc("GET /api/fritzing/parts", handlers.search)
	mux.HandleFunc("GET /api/fritzing/part", handlers.libraryPart)
	mux.HandleFunc("GET /api/fritzing/part/image", handlers.libraryImage)
	mux.HandleFunc("POST /api/fritzing/part-file", handlers.previewUpload)
}

func (handlers drawingHandlers) list(w http.ResponseWriter, r *http.Request) {
	all, err := handlers.repository.List(r.Context())
	if err != nil {
		writeInternalError(w, r, "list component drawings", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string][]drawings.Drawing{"drawings": all})
}

type partSearchResponse struct {
	// LibraryReady is false until Fritzing's library has been copied to this machine.
	LibraryReady bool                   `json:"library_ready"`
	Parts        []fritzing.LibraryPart `json:"parts"`
}

func (handlers drawingHandlers) search(w http.ResponseWriter, r *http.Request) {
	parts, err := handlers.library.Search(r.URL.Query().Get("q"))
	if errors.Is(err, fritzing.ErrNoLibrary) {
		writeJSON(w, http.StatusOK, partSearchResponse{Parts: []fritzing.LibraryPart{}})
		return
	}
	if err != nil {
		writeInternalError(w, r, "search Fritzing parts", err)
		return
	}
	writeJSON(w, http.StatusOK, partSearchResponse{LibraryReady: true, Parts: parts})
}

func (handlers drawingHandlers) libraryPart(w http.ResponseWriter, r *http.Request) {
	drawing, err := handlers.library.Drawing(r.URL.Query().Get("id"))
	if err != nil {
		writeDrawingError(w, r, "read Fritzing part", err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Title  string         `json:"title"`
		Width  float64        `json:"width"`
		Height float64        `json:"height"`
		Pins   []fritzing.Pin `json:"pins"`
	}{drawing.Title, drawing.Width, drawing.Height, drawing.Pins})
}

func (handlers drawingHandlers) libraryImage(w http.ResponseWriter, r *http.Request) {
	drawing, err := handlers.library.Drawing(r.URL.Query().Get("id"))
	if err != nil {
		writeDrawingError(w, r, "read Fritzing part", err)
		return
	}
	writeSVG(w, drawing.SVG)
}

func (handlers drawingHandlers) useLibraryPart(w http.ResponseWriter, r *http.Request) {
	id, ok := componentID(w, r)
	if !ok {
		return
	}
	var request struct {
		LibraryPartID string `json:"library_part_id"`
	}
	if err := decodeJSON(w, r, &request); err != nil {
		writeDecodeError(w, err)
		return
	}
	drawing, err := handlers.library.Drawing(request.LibraryPartID)
	if err != nil {
		writeDrawingError(w, r, "read Fritzing part", err)
		return
	}
	saved, err := handlers.repository.Save(r.Context(), id, drawings.SourceLibrary, drawing)
	if err != nil {
		writeDrawingError(w, r, "save component drawing", err)
		return
	}
	writeJSON(w, http.StatusOK, saved)
}

// upload takes a .fzpz file as the request body.
func (handlers drawingHandlers) upload(w http.ResponseWriter, r *http.Request) {
	id, ok := componentID(w, r)
	if !ok {
		return
	}
	drawing, ok := readUploadedPart(w, r)
	if !ok {
		return
	}
	saved, err := handlers.repository.Save(r.Context(), id, drawings.SourceUpload, drawing)
	if err != nil {
		writeDrawingError(w, r, "save component drawing", err)
		return
	}
	writeJSON(w, http.StatusOK, saved)
}

// previewUpload reads a .fzpz file without saving it, for a component that doesn't exist yet.
func (handlers drawingHandlers) previewUpload(w http.ResponseWriter, r *http.Request) {
	drawing, ok := readUploadedPart(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Title  string         `json:"title"`
		Width  float64        `json:"width"`
		Height float64        `json:"height"`
		Pins   []fritzing.Pin `json:"pins"`
		// SVG is base64 in the JSON, which keeps a file that isn't UTF-8 intact.
		SVG []byte `json:"svg"`
	}{drawing.Title, drawing.Width, drawing.Height, drawing.Pins, drawing.SVG})
}

// readUploadedPart writes the error response itself when it returns false.
func readUploadedPart(w http.ResponseWriter, r *http.Request) (fritzing.Drawing, bool) {
	// Browsers let any web page post a plain form here, but must ask first to send this type.
	if r.Header.Get("Content-Type") != "application/zip" {
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_media_type", "Send the .fzpz file as application/zip", nil)
		return fritzing.Drawing{}, false
	}
	contents, err := io.ReadAll(http.MaxBytesReader(w, r.Body, fritzing.MaxArchiveBytes))
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		writeError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "The part file is larger than 8 MB", nil)
		return fritzing.Drawing{}, false
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_body", "The part file did not arrive in full. Try again", nil)
		return fritzing.Drawing{}, false
	}
	drawing, err := fritzing.ReadArchive(contents)
	if err != nil {
		writeDrawingError(w, r, "read Fritzing part file", err)
		return fritzing.Drawing{}, false
	}
	return drawing, true
}

func (handlers drawingHandlers) delete(w http.ResponseWriter, r *http.Request) {
	id, ok := componentID(w, r)
	if !ok {
		return
	}
	if err := handlers.repository.Delete(r.Context(), id); err != nil {
		writeInternalError(w, r, "delete component drawing", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (handlers drawingHandlers) image(w http.ResponseWriter, r *http.Request) {
	id, ok := componentID(w, r)
	if !ok {
		return
	}
	svg, err := handlers.repository.SVG(r.Context(), id)
	if err != nil {
		writeDrawingError(w, r, "get component drawing", err)
		return
	}
	writeSVG(w, svg)
}

// writeSVG sends a picture that came from someone else's file. The page only ever shows it in an
// <img>, where scripts don't run. The policy covers opening its address directly.
func writeSVG(w http.ResponseWriter, svg []byte) {
	header := w.Header()
	header.Set("Content-Type", "image/svg+xml")
	header.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox")
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("Cache-Control", "private, max-age=3600")
	_, _ = w.Write(svg)
}

func writeDrawingError(w http.ResponseWriter, r *http.Request, operation string, err error) {
	switch {
	case errors.Is(err, fritzing.ErrInvalidPart):
		reason := strings.TrimPrefix(err.Error(), fritzing.ErrInvalidPart.Error()+": ")
		writeError(w, http.StatusUnprocessableEntity, "invalid_part", "This part can't be used: "+reason, nil)
	case errors.Is(err, fritzing.ErrPartNotFound), errors.Is(err, fritzing.ErrNoLibrary):
		writeError(w, http.StatusNotFound, "part_not_found", "That part is not in the Fritzing library on this machine", nil)
	case errors.Is(err, drawings.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", "This component has no drawing", nil)
	case errors.Is(err, drawings.ErrComponentNotFound):
		writeError(w, http.StatusNotFound, "not_found", "Component not found", nil)
	default:
		writeInternalError(w, r, operation, err)
	}
}
