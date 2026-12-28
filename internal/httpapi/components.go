package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
)

type componentHandlers struct {
	repository inventory.Repository
}

type componentInputRequest struct {
	Name         string             `json:"name"`
	Category     inventory.Category `json:"category"`
	Manufacturer string             `json:"manufacturer"`
	PartNumber   string             `json:"part_number"`
	// Quantity is nil when it was left out, which an update requires.
	Quantity *int32          `json:"quantity"`
	Location string          `json:"location"`
	Specs    json.RawMessage `json:"specs"`
	Notes    string          `json:"notes"`
}

func (request componentInputRequest) input() (inventory.ComponentInput, error) {
	input := inventory.ComponentInput{
		Name:         request.Name,
		Category:     request.Category,
		Manufacturer: request.Manufacturer,
		PartNumber:   request.PartNumber,
		Location:     request.Location,
		Notes:        request.Notes,
	}
	if request.Quantity != nil {
		input.Quantity = *request.Quantity
	}
	if len(request.Specs) == 0 {
		input.Specs = map[string]any{}
		return input, nil
	}
	encoded := bytes.TrimSpace(request.Specs)
	if len(encoded) == 0 || encoded[0] != '{' {
		return inventory.ComponentInput{}, &inventory.ValidationError{Fields: map[string]string{"specs": "must be a JSON object"}}
	}
	if err := json.Unmarshal(encoded, &input.Specs); err != nil || input.Specs == nil {
		return inventory.ComponentInput{}, &inventory.ValidationError{Fields: map[string]string{"specs": "must be a JSON object"}}
	}
	return input, nil
}

func (handlers componentHandlers) register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/categories", handlers.listCategories)
	mux.HandleFunc("GET /api/components", handlers.listComponents)
	mux.HandleFunc("POST /api/components", handlers.createComponent)
	mux.HandleFunc("GET /api/components/{id}", handlers.getComponent)
	mux.HandleFunc("PUT /api/components/{id}", handlers.updateComponent)
	mux.HandleFunc("DELETE /api/components/{id}", handlers.deleteComponent)
	mux.HandleFunc("POST /api/components/{id}/quantity-adjustments", handlers.adjustQuantity)
}

func (handlers componentHandlers) listCategories(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string][]inventory.Category{"categories": inventory.AllCategories})
}

func (handlers componentHandlers) listComponents(w http.ResponseWriter, r *http.Request) {
	category := inventory.Category(r.URL.Query().Get("category"))
	if category != "" && !category.Valid() {
		writeError(w, http.StatusUnprocessableEntity, "validation_failed", "Component filters are invalid", map[string]string{"category": "is not a supported category"})
		return
	}
	components, err := handlers.repository.List(r.Context(), inventory.ListFilter{Query: r.URL.Query().Get("q"), Category: category})
	if err != nil {
		writeInternalError(w, "list components", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string][]inventory.Component{"components": components})
}

func (handlers componentHandlers) createComponent(w http.ResponseWriter, r *http.Request) {
	var request componentInputRequest
	if !decodeComponentRequest(w, r, &request) {
		return
	}
	input, ok := validComponentInput(w, request)
	if !ok {
		return
	}
	component, err := handlers.repository.Create(r.Context(), input)
	if err != nil {
		handlers.writeRepositoryError(w, "create component", err)
		return
	}
	w.Header().Set("Location", fmt.Sprintf("/api/components/%s", component.ID))
	writeJSON(w, http.StatusCreated, component)
}

func (handlers componentHandlers) getComponent(w http.ResponseWriter, r *http.Request) {
	id, ok := componentID(w, r)
	if !ok {
		return
	}
	component, err := handlers.repository.Get(r.Context(), id)
	if err != nil {
		handlers.writeRepositoryError(w, "get component", err)
		return
	}
	writeJSON(w, http.StatusOK, component)
}

func (handlers componentHandlers) updateComponent(w http.ResponseWriter, r *http.Request) {
	id, ok := componentID(w, r)
	if !ok {
		return
	}
	var request componentInputRequest
	if !decodeComponentRequest(w, r, &request) {
		return
	}
	if request.Quantity != nil {
		writeInventoryError(w, &inventory.ValidationError{Fields: map[string]string{"quantity": "can't be changed here. Adjust the stock instead"}})
		return
	}
	input, ok := validComponentInput(w, request)
	if !ok {
		return
	}
	component, err := handlers.repository.Update(r.Context(), id, input)
	if err != nil {
		handlers.writeRepositoryError(w, "update component", err)
		return
	}
	writeJSON(w, http.StatusOK, component)
}

func (handlers componentHandlers) deleteComponent(w http.ResponseWriter, r *http.Request) {
	id, ok := componentID(w, r)
	if !ok {
		return
	}
	if err := handlers.repository.Delete(r.Context(), id); err != nil {
		handlers.writeRepositoryError(w, "delete component", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (handlers componentHandlers) adjustQuantity(w http.ResponseWriter, r *http.Request) {
	id, ok := componentID(w, r)
	if !ok {
		return
	}
	var request struct {
		Delta int64 `json:"delta"`
	}
	if err := decodeJSON(w, r, &request); err != nil {
		writeDecodeError(w, err)
		return
	}
	if request.Delta == 0 || request.Delta < -100000 || request.Delta > 100000 {
		writeError(w, http.StatusUnprocessableEntity, "validation_failed", "Quantity adjustment is invalid", map[string]string{"delta": "must be nonzero and between -100000 and 100000"})
		return
	}
	component, err := handlers.repository.AdjustQuantity(r.Context(), id, int32(request.Delta))
	if err != nil {
		handlers.writeRepositoryError(w, "adjust component quantity", err)
		return
	}
	writeJSON(w, http.StatusOK, component)
}

func decodeComponentRequest(w http.ResponseWriter, r *http.Request, request *componentInputRequest) bool {
	if err := decodeJSON(w, r, request); err != nil {
		writeDecodeError(w, err)
		return false
	}
	return true
}

func validComponentInput(w http.ResponseWriter, request componentInputRequest) (inventory.ComponentInput, bool) {
	input, err := request.input()
	if err != nil {
		writeInventoryError(w, err)
		return inventory.ComponentInput{}, false
	}
	input = input.Normalized()
	if err := input.Validate(); err != nil {
		writeInventoryError(w, err)
		return inventory.ComponentInput{}, false
	}
	return input, true
}

func writeDecodeError(w http.ResponseWriter, err error) {
	var decodeError *requestDecodeError
	if errors.As(err, &decodeError) && decodeError.tooLarge {
		writeError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "Request body exceeds the 1 MiB limit", nil)
		return
	}
	writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be valid JSON with no unknown fields", nil)
}

func componentID(w http.ResponseWriter, r *http.Request) (uuid.UUID, bool) {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found", "Component not found", nil)
		return uuid.Nil, false
	}
	return id, true
}

func (handlers componentHandlers) writeRepositoryError(w http.ResponseWriter, operation string, err error) {
	if errors.Is(err, inventory.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "Component not found", nil)
		return
	}
	if errors.Is(err, inventory.ErrInsufficientQuantity) {
		writeError(w, http.StatusConflict, "insufficient_quantity", "Not enough components in stock", nil)
		return
	}
	if errors.Is(err, inventory.ErrInUse) {
		writeError(w, http.StatusConflict, "component_in_use", "A project holds parts from this component. Return them to stock first", nil)
		return
	}
	var validationError *inventory.ValidationError
	if errors.As(err, &validationError) {
		writeInventoryError(w, validationError)
		return
	}
	writeInternalError(w, operation, err)
}

func writeInventoryError(w http.ResponseWriter, err error) {
	var validationError *inventory.ValidationError
	if errors.As(err, &validationError) {
		writeError(w, http.StatusUnprocessableEntity, "validation_failed", "Component data is invalid", validationError.Fields)
		return
	}
	writeInternalError(w, "validate component", err)
}

func writeInternalError(w http.ResponseWriter, operation string, err error) {
	slog.Error(operation, "error", err)
	writeError(w, http.StatusInternalServerError, "internal", "An unexpected error occurred", nil)
}
