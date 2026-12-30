package httpapi

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image"
	"io"
	"net/http"
	"strings"
	"unicode/utf8"

	_ "image/jpeg"
	_ "image/png"

	"github.com/joshua-figueroa/tinkerbin/internal/drawingdraft"
	"github.com/joshua-figueroa/tinkerbin/internal/drawings"
	"github.com/joshua-figueroa/tinkerbin/internal/fritzing"
	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
	"github.com/joshua-figueroa/tinkerbin/internal/workshop"
)

// PartLibrary is Fritzing's part library on this machine.
type PartLibrary interface {
	Search(query string) ([]fritzing.LibraryPart, error)
	Drawing(id string) (fritzing.Drawing, error)
}

type drawingHandlers struct {
	repository drawings.Repository
	library    PartLibrary
	drafter    drawingdraft.Drafter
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
	if handlers.drafter != nil {
		mux.HandleFunc("GET /api/fritzing/drawing-draft-status", handlers.draftStatus)
		mux.HandleFunc("POST /api/fritzing/drawing-drafts", handlers.draft)
		mux.HandleFunc("POST /api/fritzing/drawing-drafts/size", handlers.resizeDraft)
	}
	mux.HandleFunc("POST /api/components/{id}/drawing/custom", handlers.applyCustom)
}

func (handlers drawingHandlers) draftStatus(w http.ResponseWriter, r *http.Request) {
	status, err := handlers.drafter.Status(r.Context())
	if err != nil {
		writeInternalError(w, r, "check drawing draft provider", err)
		return
	}
	writeJSON(w, http.StatusOK, status)
}

type drawingDraftRequest struct {
	Name             string `json:"name"`
	Manufacturer     string `json:"manufacturer"`
	PartNumber       string `json:"part_number"`
	SourceNotes      string `json:"source_notes"`
	ExpectedProvider string `json:"expected_provider"`
	PhotoMediaType   string `json:"photo_media_type"`
	PhotoBase64      string `json:"photo_base64"`
	IgnoreExisting   bool   `json:"ignore_existing"`
}

func (handlers drawingHandlers) draft(w http.ResponseWriter, r *http.Request) {
	var request drawingDraftRequest
	if err := decodeJSONWithin(w, r, &request, 6<<20); err != nil {
		writeDecodeError(w, err)
		return
	}
	photo, err := drawingReferencePhoto(request.PhotoMediaType, request.PhotoBase64)
	if err != nil {
		writeError(w, http.StatusUnprocessableEntity, "invalid_reference_photo", "Choose a JPEG or PNG reference photo up to 4 MB", nil)
		return
	}
	candidate, err := handlers.drafter.Generate(r.Context(), drawingdraft.Input{
		Name: request.Name, Manufacturer: request.Manufacturer, PartNumber: request.PartNumber,
		SourceNotes: request.SourceNotes, ExpectedProvider: request.ExpectedProvider, Photo: photo,
		IgnoreExisting: request.IgnoreExisting,
	})
	if err != nil {
		writeDrawingDraftError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, candidate)
}

func (handlers drawingHandlers) resizeDraft(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Archive  []byte  `json:"archive"`
		WidthMM  float64 `json:"width_mm"`
		HeightMM float64 `json:"height_mm"`
	}
	if err := decodeJSONWithin(w, r, &request, 11<<20); err != nil {
		writeDecodeError(w, err)
		return
	}
	resized, err := drawingdraft.Resize(request.Archive, request.WidthMM, request.HeightMM)
	if errors.Is(err, drawingdraft.ErrInvalidInput) {
		writeError(w, http.StatusUnprocessableEntity, "invalid_drawing_size", "Enter a width and height from 2 to 500 mm", nil)
		return
	}
	if err != nil {
		writeDrawingError(w, r, "resize drawing draft", err)
		return
	}
	writeJSON(w, http.StatusOK, resized)
}

func drawingReferencePhoto(mediaType, encoded string) (ideas.ImageInput, error) {
	if encoded == "" && mediaType == "" {
		return ideas.ImageInput{}, nil
	}
	if mediaType != "image/jpeg" && mediaType != "image/png" || len(encoded) > base64.StdEncoding.EncodedLen(4<<20) {
		return ideas.ImageInput{}, errors.New("unsupported reference photo")
	}
	contents, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(contents) == 0 || len(contents) > 4<<20 {
		return ideas.ImageInput{}, errors.New("invalid reference photo")
	}
	configuration, format, err := image.DecodeConfig(bytes.NewReader(contents))
	if err != nil || (format == "jpeg") != (mediaType == "image/jpeg") || (format == "png") != (mediaType == "image/png") ||
		configuration.Width < 1 || configuration.Height < 1 || int64(configuration.Width)*int64(configuration.Height) > 20_000_000 {
		return ideas.ImageInput{}, errors.New("invalid reference photo")
	}
	return ideas.ImageInput{MediaType: mediaType, Data: contents}, nil
}

func writeDrawingDraftError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, context.Canceled):
		// The browser stopped waiting, so nobody is left to answer.
	case errors.Is(err, drawingdraft.ErrInvalidInput):
		writeError(w, http.StatusUnprocessableEntity, "invalid_drawing_draft", "Enter a name of at most 120 characters and notes of at most 4,000", nil)
	case errors.Is(err, drawingdraft.ErrNoPins):
		writeError(w, http.StatusUnprocessableEntity, "drawing_pins_unknown", "The AI could not find where this part connects. Name its pins or wires in the notes, or add a photo that shows them", nil)
	case errors.Is(err, ideas.ErrRefusedResponse):
		writeError(w, http.StatusBadGateway, "ai_refused_response", "The configured provider declined to draw this part", nil)
	case errors.Is(err, drawingdraft.ErrUnusableDraft), errors.Is(err, ideas.ErrUnusableResponse):
		writeError(w, http.StatusBadGateway, "drawing_draft_unusable", "The AI's drawing could not be used. Try again, or add a link or photo of the part", nil)
	case errors.Is(err, ideas.ErrNotConfigured):
		writeError(w, http.StatusServiceUnavailable, "ai_not_configured", "Choose an AI provider and add its key in Settings before creating a drawing", nil)
	case errors.Is(err, ideas.ErrProviderChanged):
		writeError(w, http.StatusConflict, "ai_provider_changed", "The selected AI provider changed. Review the disclosure and try again", nil)
	case errors.Is(err, ideas.ErrKeyRejected):
		writeError(w, http.StatusBadGateway, "ai_key_rejected", "The configured provider rejected its key", nil)
	case errors.Is(err, ideas.ErrRateLimited):
		writeError(w, http.StatusTooManyRequests, "ai_rate_limited", "The configured provider is rate limiting requests", nil)
	case errors.Is(err, ideas.ErrTimeout), errors.Is(err, context.DeadlineExceeded):
		writeError(w, http.StatusGatewayTimeout, "ai_timeout", "Researching and drawing this part took too long. Try again, or add a link to the exact part", nil)
	case errors.Is(err, ideas.ErrProviderUnavailable):
		writeError(w, http.StatusBadGateway, "ai_unavailable", "The configured AI provider is unavailable", nil)
	default:
		writeInternalError(w, r, "create component drawing preview", err)
	}
}

type customDrawingRequest struct {
	Archive     []byte `json:"archive"`
	Source      string `json:"source"`
	SourceNotes string `json:"source_notes"`
}

func (handlers drawingHandlers) applyCustom(w http.ResponseWriter, r *http.Request) {
	id, ok := componentID(w, r)
	if !ok {
		return
	}
	var request customDrawingRequest
	if err := decodeJSONWithin(w, r, &request, 11<<20); err != nil {
		writeDecodeError(w, err)
		return
	}
	if len(request.Archive) == 0 || len(request.Archive) > fritzing.MaxArchiveBytes || utf8.RuneCountInString(request.SourceNotes) > 8000 ||
		(request.Source != string(drawings.SourceGenerated) && request.Source != string(drawings.SourceUpload)) {
		writeError(w, http.StatusUnprocessableEntity, "invalid_part", "Provide a valid part file and source notes within the size limits", nil)
		return
	}
	drawing, err := fritzing.ReadArchive(request.Archive)
	if err != nil {
		writeDrawingError(w, r, "read reviewed Fritzing part file", err)
		return
	}
	repository, ok := handlers.repository.(drawings.NotesRepository)
	if !ok {
		writeInternalError(w, r, "save reviewed component drawing", errors.New("drawing repository does not support source notes"))
		return
	}
	saved, err := saveScopedDrawing(r, drawing, func(ctx context.Context) (drawings.Drawing, error) {
		return repository.SaveWithNotes(ctx, id, drawings.Source(request.Source), strings.TrimSpace(request.SourceNotes), drawing)
	})
	if err != nil {
		writeDrawingError(w, r, "save reviewed component drawing", err)
		return
	}
	writeJSON(w, http.StatusOK, saved)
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

// libraryDrawing reads a part from Fritzing's library. A hosted workshop gets it with the editor
// leftovers taken out, since few of Fritzing's own files pass the passive check as they are.
func (handlers drawingHandlers) libraryDrawing(r *http.Request, id string) (fritzing.Drawing, error) {
	drawing, err := handlers.library.Drawing(id)
	if err != nil {
		return fritzing.Drawing{}, err
	}
	if passive, _ := r.Context().Value(passiveDrawingKey{}).(bool); passive {
		if drawing.SVG, err = fritzing.CleanPassiveSVG(drawing.SVG); err != nil {
			return fritzing.Drawing{}, err
		}
	}
	return drawing, nil
}

func (handlers drawingHandlers) libraryImage(w http.ResponseWriter, r *http.Request) {
	drawing, err := handlers.libraryDrawing(r, r.URL.Query().Get("id"))
	if err != nil {
		writeDrawingError(w, r, "read Fritzing part", err)
		return
	}
	if err := validatePassiveDrawing(r, drawing); err != nil {
		writeDrawingError(w, r, "validate library drawing", err)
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
	drawing, err := handlers.libraryDrawing(r, request.LibraryPartID)
	if err != nil {
		writeDrawingError(w, r, "read Fritzing part", err)
		return
	}
	saved, err := saveScopedDrawing(r, drawing, func(ctx context.Context) (drawings.Drawing, error) {
		return handlers.repository.Save(ctx, id, drawings.SourceLibrary, drawing)
	})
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
	saved, err := saveScopedDrawing(r, drawing, func(ctx context.Context) (drawings.Drawing, error) {
		return handlers.repository.Save(ctx, id, drawings.SourceUpload, drawing)
	})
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
	if err := validatePassiveDrawing(r, drawing); err != nil {
		writeDrawingError(w, r, "validate uploaded drawing", err)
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
	if errors.Is(err, workshop.ErrChanged) || errors.Is(err, workshop.ErrQuota) || errors.Is(err, workshop.ErrTooLarge) || errors.Is(err, workshop.ErrReadOnly) {
		writeWorkshopError(w, r, err)
		return
	}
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

func validatePassiveDrawing(r *http.Request, drawing fritzing.Drawing) error {
	passive, _ := r.Context().Value(passiveDrawingKey{}).(bool)
	if passive {
		return fritzing.ValidatePassiveSVG(drawing.SVG)
	}
	return nil
}

func saveScopedDrawing(r *http.Request, drawing fritzing.Drawing,
	save func(context.Context) (drawings.Drawing, error)) (drawings.Drawing, error) {
	if err := validatePassiveDrawing(r, drawing); err != nil {
		return drawings.Drawing{}, err
	}
	var saved drawings.Drawing
	err := scopedOperation(r.Context(), true, func(ctx context.Context) error {
		var err error
		saved, err = save(ctx)
		return err
	})
	return saved, err
}
