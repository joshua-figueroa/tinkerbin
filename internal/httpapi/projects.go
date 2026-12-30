package httpapi

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
	"github.com/joshua-figueroa/tinkerbin/internal/projects"
	"github.com/joshua-figueroa/tinkerbin/internal/workshop"
)

type projectHandlers struct {
	repository projects.Repository
	drafter    projects.Drafter
}

func (handlers projectHandlers) register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/projects", handlers.list)
	mux.HandleFunc("POST /api/projects", handlers.create)
	mux.HandleFunc("GET /api/projects/{id}", handlers.get)
	mux.HandleFunc("PUT /api/projects/{id}", handlers.updateDetails)
	mux.HandleFunc("DELETE /api/projects/{id}", handlers.delete)
	mux.HandleFunc("POST /api/projects/{id}/parts", handlers.addPart)
	mux.HandleFunc("PUT /api/projects/{id}/parts/{partId}", handlers.changePart)
	mux.HandleFunc("DELETE /api/projects/{id}/parts/{partId}", handlers.removePart)
	mux.HandleFunc("POST /api/projects/{id}/parts/{partId}/add-to-inventory", handlers.addPartToInventory)
	mux.HandleFunc("POST /api/projects/{id}/take-parts", handlers.takeParts)
	mux.HandleFunc("POST /api/projects/{id}/return-parts", handlers.returnParts)
	mux.HandleFunc("PUT /api/projects/{id}/diagram", handlers.saveDiagram)
	mux.HandleFunc("PUT /api/projects/{id}/code", handlers.saveCode)
	if handlers.drafter != nil {
		mux.HandleFunc("GET /api/projects/{id}/draft-preview", handlers.draftPreview)
		mux.HandleFunc("POST /api/projects/{id}/draft", handlers.generateDraft)
	}
	mux.HandleFunc("GET /api/components/{id}/projects", handlers.listComponentUses)
}

func (handlers projectHandlers) draftPreview(w http.ResponseWriter, r *http.Request) {
	id, ok := projectPathID(w, r, "id")
	if !ok {
		return
	}
	project, err := handlers.repository.Get(r.Context(), id)
	if err != nil {
		handlers.writeProject(w, r, "get project draft preview", project, err)
		return
	}
	preview, err := handlers.drafter.Preview(r.Context(), project)
	if err != nil {
		writeInternalError(w, r, "preview project draft", err)
		return
	}
	writeJSON(w, http.StatusOK, preview)
}

func (handlers projectHandlers) generateDraft(w http.ResponseWriter, r *http.Request) {
	id, ok := projectPathID(w, r, "id")
	if !ok {
		return
	}
	var project projects.Project
	var prepareErr error
	var generate func(context.Context) (projects.AIDraft, error)
	loadErr := scopedOperation(r.Context(), false, func(ctx context.Context) error {
		var err error
		project, err = handlers.repository.Get(ctx, id)
		if err != nil {
			return err
		}
		if preparer, ok := handlers.drafter.(projects.DraftPreparer); ok {
			generate, prepareErr = preparer.Prepare(ctx, project)
		} else {
			generate = func(ctx context.Context) (projects.AIDraft, error) { return handlers.drafter.Generate(ctx, project) }
		}
		return nil
	})
	if errors.Is(loadErr, workshop.ErrChanged) {
		writeWorkshopError(w, r, loadErr)
		return
	}
	if loadErr != nil {
		handlers.writeProject(w, r, "get project for draft", project, loadErr)
		return
	}
	var draft projects.AIDraft
	err := prepareErr
	if err == nil {
		draft, err = generate(r.Context())
	}
	if err != nil {
		switch {
		case errors.Is(err, context.Canceled):
			return
		case errors.Is(err, projects.ErrDraftNotConfigured), errors.Is(err, ideas.ErrNotConfigured):
			writeError(w, http.StatusServiceUnavailable, "ai_not_configured", "Choose an AI provider and add its key in Settings before drafting", nil)
		case errors.Is(err, ideas.ErrProviderChanged):
			writeError(w, http.StatusConflict, "ai_provider_changed", "The selected AI provider changed. Reload the preview before drafting", nil)
		case errors.Is(err, ideas.ErrKeyRejected):
			writeError(w, http.StatusBadGateway, "ai_key_rejected", "The configured provider rejected its key", nil)
		case errors.Is(err, ideas.ErrRateLimited):
			writeError(w, http.StatusTooManyRequests, "ai_rate_limited", "The configured provider is rate limiting requests", nil)
		case errors.Is(err, ideas.ErrTimeout), errors.Is(err, context.DeadlineExceeded):
			writeError(w, http.StatusGatewayTimeout, "ai_timeout", "The draft request timed out. Try again or simplify the project description", nil)
		case errors.Is(err, ideas.ErrIncompleteResponse):
			writeDraftResponseError(w, r, "ai_incomplete_response", "The provider stopped before finishing the draft. Try again or request a simpler build in the project description")
		case errors.Is(err, ideas.ErrRefusedResponse):
			writeDraftResponseError(w, r, "ai_refused_response", "The provider declined to generate this draft. Review the project description and try again")
		case errors.Is(err, projects.ErrDraftValidation):
			writeDraftResponseError(w, r, "ai_invalid_draft", "The generated draft failed wiring or code validation. Check that the project parts list includes exact board and component models, then try again")
		case errors.Is(err, ideas.ErrUnusableResponse), errors.Is(err, projects.ErrDraftUnusable):
			writeDraftResponseError(w, r, "ai_unreadable_response", "The provider returned a draft in an unreadable format. Try again or choose a different model in Settings")
		case errors.Is(err, ideas.ErrProviderUnavailable):
			writeError(w, http.StatusBadGateway, "ai_unavailable", "The configured provider is unavailable", nil)
		default:
			slog.ErrorContext(r.Context(), "project draft request failed", "error", requestLogError(r.Context(), err))
			writeError(w, http.StatusInternalServerError, "internal_error", "Could not draft wiring and code. Try again", nil)
		}
		return
	}
	writeJSON(w, http.StatusOK, draft)
}

func writeDraftResponseError(w http.ResponseWriter, r *http.Request, code, message string) {
	slog.WarnContext(r.Context(), "project draft request failed", "code", code)
	writeError(w, http.StatusBadGateway, code, message, nil)
}

func (handlers projectHandlers) list(w http.ResponseWriter, r *http.Request) {
	summaries, err := handlers.repository.List(r.Context())
	if err != nil {
		writeProjectError(w, r, "list projects", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string][]projects.Summary{"projects": summaries})
}

func (handlers projectHandlers) create(w http.ResponseWriter, r *http.Request) {
	var input projects.CreateInput
	if !decodeProjectBody(w, r, &input) {
		return
	}
	input = input.Normalized()
	if err := input.Validate(); err != nil {
		writeProjectError(w, r, "validate project", err)
		return
	}
	project, err := handlers.repository.Create(r.Context(), input)
	if err != nil {
		writeProjectError(w, r, "create project", err)
		return
	}
	w.Header().Set("Location", fmt.Sprintf("/api/projects/%s", project.ID))
	writeJSON(w, http.StatusCreated, project)
}

func (handlers projectHandlers) get(w http.ResponseWriter, r *http.Request) {
	id, ok := projectPathID(w, r, "id")
	if !ok {
		return
	}
	project, err := handlers.repository.Get(r.Context(), id)
	handlers.writeProject(w, r, "get project", project, err)
}

func (handlers projectHandlers) updateDetails(w http.ResponseWriter, r *http.Request) {
	id, ok := projectPathID(w, r, "id")
	if !ok {
		return
	}
	var input projects.DetailsInput
	if !decodeProjectBody(w, r, &input) {
		return
	}
	input = input.Normalized()
	if err := input.Validate(); err != nil {
		writeProjectError(w, r, "validate project", err)
		return
	}
	if !validVersion(w, input.Version) {
		return
	}
	project, err := handlers.repository.UpdateDetails(r.Context(), id, input)
	handlers.writeProject(w, r, "update project", project, err)
}

func (handlers projectHandlers) delete(w http.ResponseWriter, r *http.Request) {
	id, ok := projectPathID(w, r, "id")
	if !ok {
		return
	}
	// Left out means "I didn't know it held parts": the repository then refuses
	// to delete a project that does, so the screen can ask.
	var returnParts *bool
	if raw := r.URL.Query().Get("return_parts"); raw != "" {
		if raw != "true" && raw != "false" {
			writeError(w, http.StatusUnprocessableEntity, "validation_failed", "Project request is invalid", map[string]string{"return_parts": "must be true or false"})
			return
		}
		choice := raw == "true"
		returnParts = &choice
	}
	if err := handlers.repository.Delete(r.Context(), id, returnParts); err != nil {
		writeProjectError(w, r, "delete project", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (handlers projectHandlers) addPart(w http.ResponseWriter, r *http.Request) {
	id, ok := projectPathID(w, r, "id")
	if !ok {
		return
	}
	var input projects.NewPartInput
	if !decodeProjectBody(w, r, &input) {
		return
	}
	if err := input.Validate(); err != nil {
		writeProjectError(w, r, "validate project part", err)
		return
	}
	if !validVersion(w, input.Version) {
		return
	}
	project, err := handlers.repository.AddPart(r.Context(), id, input)
	handlers.writeProject(w, r, "add project part", project, err)
}

func (handlers projectHandlers) changePart(w http.ResponseWriter, r *http.Request) {
	id, partID, ok := projectAndPartIDs(w, r)
	if !ok {
		return
	}
	var change projects.PartChange
	if !decodeProjectBody(w, r, &change) || !validVersion(w, change.Version) {
		return
	}
	project, err := handlers.repository.ChangePart(r.Context(), id, partID, change)
	handlers.writeProject(w, r, "change project part", project, err)
}

func (handlers projectHandlers) removePart(w http.ResponseWriter, r *http.Request) {
	id, partID, ok := projectAndPartIDs(w, r)
	if !ok {
		return
	}
	// A DELETE has no body, so the version travels in the query string.
	// A missing or unreadable version parses as zero and is refused.
	version, _ := strconv.ParseInt(r.URL.Query().Get("version"), 10, 32)
	if !validVersion(w, int32(version)) {
		return
	}
	project, err := handlers.repository.RemovePart(r.Context(), id, partID, int32(version))
	handlers.writeProject(w, r, "remove project part", project, err)
}

func (handlers projectHandlers) addPartToInventory(w http.ResponseWriter, r *http.Request) {
	id, partID, ok := projectAndPartIDs(w, r)
	if !ok {
		return
	}
	var input projects.AddToInventoryInput
	if !decodeProjectBody(w, r, &input) || !validVersion(w, input.Version) {
		return
	}
	project, err := handlers.repository.AddPartToInventory(r.Context(), id, partID, input)
	handlers.writeProject(w, r, "add project part to inventory", project, err)
}

func (handlers projectHandlers) takeParts(w http.ResponseWriter, r *http.Request) {
	handlers.changeStock(w, r, "take project parts", handlers.repository.TakeParts)
}

func (handlers projectHandlers) returnParts(w http.ResponseWriter, r *http.Request) {
	handlers.changeStock(w, r, "return project parts", handlers.repository.ReturnParts)
}

func (handlers projectHandlers) changeStock(w http.ResponseWriter, r *http.Request, operation string, change func(ctx context.Context, id uuid.UUID, version int32) (projects.Project, error)) {
	id, ok := projectPathID(w, r, "id")
	if !ok {
		return
	}
	var request struct {
		Version int32 `json:"version"`
	}
	if !decodeProjectBody(w, r, &request) || !validVersion(w, request.Version) {
		return
	}
	project, err := change(r.Context(), id, request.Version)
	handlers.writeProject(w, r, operation, project, err)
}

func (handlers projectHandlers) saveDiagram(w http.ResponseWriter, r *http.Request) {
	id, ok := projectPathID(w, r, "id")
	if !ok {
		return
	}
	var input projects.DiagramInput
	if !decodeProjectBody(w, r, &input) || !validVersion(w, input.Version) {
		return
	}
	hosted, _ := r.Context().Value(hostedRequestKey{}).(bool)
	if hosted && input.Diagram != nil && len(projects.ValidateDiagram([]byte(*input.Diagram))) == 0 {
		if err := workshop.ValidatePortableDiagram([]byte(*input.Diagram)); err != nil {
			writeError(w, 422, "invalid_diagram", "Check the diagram for duplicate fields and invalid component references", nil)
			return
		}
	}
	project, err := handlers.repository.SaveDiagram(r.Context(), id, input)
	handlers.writeProject(w, r, "save project diagram", project, err)
}

// A code folder holds up to 1 MiB of text, and JSON can write one byte of it as six.
const maxCodeRequestBodyBytes = 8 << 20

func (handlers projectHandlers) saveCode(w http.ResponseWriter, r *http.Request) {
	id, ok := projectPathID(w, r, "id")
	if !ok {
		return
	}
	var input projects.CodeInput
	if err := decodeJSONWithin(w, r, &input, maxCodeRequestBodyBytes); err != nil {
		var decodeError *requestDecodeError
		if errors.As(err, &decodeError) && decodeError.tooLarge {
			writeError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "The code is too large to save in one go", nil)
			return
		}
		writeDecodeError(w, err)
		return
	}
	if err := input.Validate(); err != nil {
		writeProjectError(w, r, "validate project code", err)
		return
	}
	if !validVersion(w, input.Version) {
		return
	}
	project, err := handlers.repository.SaveCode(r.Context(), id, input)
	handlers.writeProject(w, r, "save project code", project, err)
}

func (handlers projectHandlers) listComponentUses(w http.ResponseWriter, r *http.Request) {
	id, ok := componentID(w, r)
	if !ok {
		return
	}
	uses, err := handlers.repository.ListComponentUses(r.Context(), id)
	if err != nil {
		writeProjectError(w, r, "list projects using component", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string][]projects.ComponentUse{"projects": uses})
}

func (handlers projectHandlers) writeProject(w http.ResponseWriter, r *http.Request, operation string, project projects.Project, err error) {
	if err != nil {
		writeProjectError(w, r, operation, err)
		return
	}
	writeJSON(w, http.StatusOK, project)
}

func decodeProjectBody(w http.ResponseWriter, r *http.Request, target any) bool {
	if err := decodeJSON(w, r, target); err != nil {
		writeDecodeError(w, err)
		return false
	}
	return true
}

// Every write names the version the browser last saw. Versions start at 1, so
// zero means it was left out.
func validVersion(w http.ResponseWriter, version int32) bool {
	if version < 1 {
		writeError(w, http.StatusUnprocessableEntity, "validation_failed", "Project request is invalid", map[string]string{"version": "is required"})
		return false
	}
	return true
}

func projectPathID(w http.ResponseWriter, r *http.Request, name string) (uuid.UUID, bool) {
	id, err := uuid.Parse(r.PathValue(name))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found", "Project not found", nil)
		return uuid.Nil, false
	}
	return id, true
}

func projectAndPartIDs(w http.ResponseWriter, r *http.Request) (uuid.UUID, uuid.UUID, bool) {
	id, ok := projectPathID(w, r, "id")
	if !ok {
		return uuid.Nil, uuid.Nil, false
	}
	partID, ok := projectPathID(w, r, "partId")
	return id, partID, ok
}

func writeProjectError(w http.ResponseWriter, r *http.Request, operation string, err error) {
	var validationError *projects.ValidationError
	var stockError *projects.InsufficientStockError
	var limitError *projects.StockLimitError
	var diagramError *projects.DiagramError
	switch {
	case errors.As(err, &diagramError):
		writeErrorWithDetails(w, http.StatusUnprocessableEntity, "invalid_diagram", "The wiring diagram is not valid Wokwi diagram.json. Nothing was saved",
			map[string][]projects.DiagramProblem{"problems": diagramError.Problems})
	case errors.Is(err, projects.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", "Project not found", nil)
	case errors.Is(err, projects.ErrPartNotFound):
		writeError(w, http.StatusNotFound, "not_found", "Project part not found", nil)
	case errors.Is(err, projects.ErrProjectChanged):
		writeError(w, http.StatusConflict, "project_changed", "This project was changed somewhere else. Reload it to see the latest version", nil)
	case errors.Is(err, projects.ErrHoldsParts):
		writeError(w, http.StatusConflict, "project_holds_parts", "This project holds parts from stock. Choose whether to return them first", nil)
	case errors.Is(err, projects.ErrPartHeld):
		writeError(w, http.StatusConflict, "part_held", "This project holds this part. Return parts to stock before removing it or lowering its quantity", nil)
	case errors.As(err, &validationError):
		writeError(w, http.StatusUnprocessableEntity, "validation_failed", "Project data is invalid", validationError.Fields)
	case errors.As(err, &stockError):
		writeErrorWithDetails(w, http.StatusConflict, "insufficient_stock", "Not enough parts in stock. Nothing was taken",
			map[string][]projects.ShortPart{"short_parts": stockError.ShortParts})
	case errors.As(err, &limitError):
		writeErrorWithDetails(w, http.StatusConflict, "stock_limit", "Returning these parts would pass the stock limit of 100000. Nothing was returned",
			map[string][]string{"components": limitError.ComponentNames})
	default:
		writeInternalError(w, r, operation, err)
	}
}
