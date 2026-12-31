package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"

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
	// Stock is nil when it was left out, which an update requires.
	Stock []inventory.StockLine `json:"stock"`
	Specs json.RawMessage       `json:"specs"`
	Notes string                `json:"notes"`
}

func (request componentInputRequest) input() (inventory.ComponentInput, error) {
	input := inventory.ComponentInput{
		Name:         request.Name,
		Category:     request.Category,
		Manufacturer: request.Manufacturer,
		PartNumber:   request.PartNumber,
		Stock:        request.Stock,
		Notes:        request.Notes,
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
	mux.HandleFunc("POST /api/components/{id}/stock-moves", handlers.moveStock)
}

func (handlers componentHandlers) listCategories(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string][]inventory.Category{"categories": inventory.AllCategories})
}

const (
	defaultComponentPageSize = 25
	maxComponentPageSize     = 100
	// maxComponentPage keeps page × page_size inside an int32 offset.
	maxComponentPage = 1_000_000
)

type componentListResponse struct {
	Components []inventory.Component `json:"components"`
	// The totals cover everything the filter matches, not only the components on this page.
	TotalKinds  int64 `json:"total_kinds"`
	TotalPieces int64 `json:"total_pieces"`
	// KindsByCategory counts the search's matches in each category, ignoring the category filter.
	KindsByCategory map[inventory.Category]int64 `json:"kinds_by_category"`
	// KindsByPlace counts the matches in every place, ignoring the place filter, fullest place first.
	KindsByPlace []inventory.PlaceCount `json:"kinds_by_place"`
}

// listComponents returns one page when `page` or `page_size` is given, and otherwise every match
// up to inventory.MaxListLimit, which is what the part pickers ask for.
func (handlers componentHandlers) listComponents(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	filter := inventory.ListFilter{Query: query.Get("q"), Category: inventory.Category(query.Get("category"))}
	// `place=` with nothing after it asks for the pieces with no place written down.
	if query.Has("place") {
		place := query.Get("place")
		filter.Place = &place
	}
	fields := map[string]string{}
	if filter.Category != "" && !filter.Category.Valid() {
		fields["category"] = "is not a supported category"
	}
	if query.Has("page") || query.Has("page_size") {
		page, pageOK := positiveIntParam(query.Get("page"), 1, maxComponentPage)
		if !pageOK {
			fields["page"] = fmt.Sprintf("must be a whole number from 1 to %d", maxComponentPage)
		}
		pageSize, pageSizeOK := positiveIntParam(query.Get("page_size"), defaultComponentPageSize, maxComponentPageSize)
		if !pageSizeOK {
			fields["page_size"] = fmt.Sprintf("must be a whole number from 1 to %d", maxComponentPageSize)
		}
		filter.Limit = pageSize
		filter.Offset = (page - 1) * pageSize
	}
	if len(fields) > 0 {
		writeError(w, http.StatusUnprocessableEntity, "validation_failed", "Component filters are invalid", fields)
		return
	}
	components, err := handlers.repository.List(r.Context(), filter)
	if err != nil {
		writeInternalError(w, r, "list components", err)
		return
	}
	totals, err := handlers.repository.Totals(r.Context(), filter)
	if err != nil {
		writeInternalError(w, r, "count components", err)
		return
	}
	writeJSON(w, http.StatusOK, componentListResponse{
		Components:      components,
		TotalKinds:      totals.Kinds,
		TotalPieces:     totals.Pieces,
		KindsByCategory: totals.KindsByCategory,
		KindsByPlace:    totals.KindsByPlace,
	})
}

// positiveIntParam reads a query parameter that must be between 1 and maximum. An absent
// parameter takes the fallback.
func positiveIntParam(raw string, fallback, maximum int32) (int32, bool) {
	if raw == "" {
		return fallback, true
	}
	value, err := strconv.ParseInt(raw, 10, 32)
	if err != nil || value < 1 || value > int64(maximum) {
		return 0, false
	}
	return int32(value), true
}

func (handlers componentHandlers) createComponent(w http.ResponseWriter, r *http.Request) {
	var request componentInputRequest
	if !decodeComponentRequest(w, r, &request) {
		return
	}
	input, ok := validComponentInput(w, r, request)
	if !ok {
		return
	}
	component, err := handlers.repository.Create(r.Context(), input)
	if err != nil {
		handlers.writeRepositoryError(w, r, "create component", err)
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
		handlers.writeRepositoryError(w, r, "get component", err)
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
	if request.Stock != nil {
		writeInventoryError(w, r, &inventory.ValidationError{Fields: map[string]string{"stock": "can't be changed here. Adjust or move it instead"}})
		return
	}
	input, ok := validComponentInput(w, r, request)
	if !ok {
		return
	}
	component, err := handlers.repository.Update(r.Context(), id, input)
	if err != nil {
		handlers.writeRepositoryError(w, r, "update component", err)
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
		handlers.writeRepositoryError(w, r, "delete component", err)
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
		Delta    int64  `json:"delta"`
		Location string `json:"location"`
	}
	if err := decodeJSON(w, r, &request); err != nil {
		writeDecodeError(w, err)
		return
	}
	if request.Delta == 0 || request.Delta < -100000 || request.Delta > 100000 {
		writeError(w, http.StatusUnprocessableEntity, "validation_failed", "Quantity adjustment is invalid", map[string]string{"delta": "must be nonzero and between -100000 and 100000"})
		return
	}
	if err := inventory.ValidateLocation(request.Location); err != nil {
		writeInventoryError(w, r, err)
		return
	}
	component, err := handlers.repository.AdjustQuantity(r.Context(), id, request.Location, int32(request.Delta))
	if err != nil {
		handlers.writeRepositoryError(w, r, "adjust component quantity", err)
		return
	}
	writeJSON(w, http.StatusOK, component)
}

func (handlers componentHandlers) moveStock(w http.ResponseWriter, r *http.Request) {
	id, ok := componentID(w, r)
	if !ok {
		return
	}
	var move inventory.StockMove
	if err := decodeJSON(w, r, &move); err != nil {
		writeDecodeError(w, err)
		return
	}
	if err := move.Validate(); err != nil {
		writeInventoryError(w, r, err)
		return
	}
	component, err := handlers.repository.MoveStock(r.Context(), id, move)
	if err != nil {
		handlers.writeRepositoryError(w, r, "move component stock", err)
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

func validComponentInput(w http.ResponseWriter, r *http.Request, request componentInputRequest) (inventory.ComponentInput, bool) {
	input, err := request.input()
	if err != nil {
		writeInventoryError(w, r, err)
		return inventory.ComponentInput{}, false
	}
	input = input.Normalized()
	if err := input.Validate(); err != nil {
		writeInventoryError(w, r, err)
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

func (handlers componentHandlers) writeRepositoryError(w http.ResponseWriter, r *http.Request, operation string, err error) {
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
	var nameTaken *inventory.NameTakenError
	if errors.As(err, &nameTaken) {
		writeJSON(w, http.StatusConflict, errorEnvelope{Error: apiError{
			Code:    "component_exists",
			Message: "You already have a component with this name",
			Fields:  map[string]string{"name": "is already in your inventory"},
			Details: map[string]uuid.UUID{"existing_component_id": nameTaken.ExistingID},
		}})
		return
	}
	var validationError *inventory.ValidationError
	if errors.As(err, &validationError) {
		writeInventoryError(w, r, validationError)
		return
	}
	writeInternalError(w, r, operation, err)
}

func writeInventoryError(w http.ResponseWriter, r *http.Request, err error) {
	var validationError *inventory.ValidationError
	if errors.As(err, &validationError) {
		writeError(w, http.StatusUnprocessableEntity, "validation_failed", "Component data is invalid", validationError.Fields)
		return
	}
	writeInternalError(w, r, "validate component", err)
}

func writeInternalError(w http.ResponseWriter, r *http.Request, operation string, err error) {
	if errors.Is(err, context.Canceled) {
		return
	}
	slog.ErrorContext(r.Context(), operation, "error", requestLogError(r.Context(), err))
	writeError(w, http.StatusInternalServerError, "internal", "An unexpected error occurred", nil)
}
