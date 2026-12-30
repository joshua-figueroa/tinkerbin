package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"time"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
	"github.com/joshua-figueroa/tinkerbin/internal/workshop"
)

type ideaHandlers struct {
	suggester ideas.ProjectSuggester
	history   ideas.HistoryRepository
	stock     ideas.StockReader
}

func (h ideaHandlers) register(mux *http.ServeMux) {
	if h.suggester != nil {
		mux.HandleFunc("GET /api/ideas/status", h.status)
	}
	if h.history != nil {
		mux.HandleFunc("GET /api/ideas/history", h.listHistory)
		if deleter, ok := h.history.(ideas.IdeaDeleter); ok {
			mux.HandleFunc("DELETE /api/ideas/history/{generationId}/ideas/{ideaId}", deleteIdea(deleter))
		}
	}
	if h.suggester != nil && h.history != nil {
		mux.HandleFunc("POST /api/ideas/generate", h.generate)
	}
}

func deleteIdea(history ideas.IdeaDeleter) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		generationID, generationErr := uuid.Parse(r.PathValue("generationId"))
		ideaID, ideaErr := uuid.Parse(r.PathValue("ideaId"))
		if generationErr != nil || ideaErr != nil {
			writeError(w, http.StatusBadRequest, "validation_failed", "Use valid generation and idea IDs", nil)
			return
		}
		if err := history.DeleteIdea(r.Context(), generationID, ideaID); err != nil {
			slog.ErrorContext(r.Context(), "idea deletion failed", "error", requestLogError(r.Context(), err))
			writeError(w, http.StatusInternalServerError, "idea_delete_failed", "Could not delete idea. Try again.", nil)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func (h ideaHandlers) listHistory(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var before *uuid.UUID
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		writeError(w, http.StatusBadRequest, "validation_failed", "Invalid history query", nil)
		return
	}
	if values, ok := query["before"]; ok {
		id, err := uuid.Parse(values[0])
		if err != nil || len(values) != 1 {
			writeError(w, http.StatusBadRequest, "validation_failed", "Use a valid generation ID for before", nil)
			return
		}
		before = &id
	}
	page, err := h.history.ListGenerations(r.Context(), before)
	if err != nil {
		writeIdeasError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, page)
}

func (h ideaHandlers) status(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	status, err := h.suggester.Status(r.Context())
	if _, hosted := r.Context().Value(hostedRequestKey{}).(bool); hosted && h.stock != nil {
		stocked, stockErr := h.stock.HasIdeasStock(r.Context())
		if stockErr != nil {
			writeIdeasError(w, r, stockErr)
			return
		}
		status.HasStock = &stocked
	}
	if err != nil {
		writeIdeasError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, status)
}

func (h ideaHandlers) generate(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var payload *struct {
		Mood          json.RawMessage `json:"mood"`
		MaxExtraParts json.RawMessage `json:"max_extra_parts"`
	}
	if err := decodeJSON(w, r, &payload); err != nil {
		writeDecodeError(w, err)
		return
	}
	var input ideas.Input
	if payload == nil || !decodeOptionalIdeaField(payload.Mood, &input.Mood) || !decodeOptionalIdeaField(payload.MaxExtraParts, &input.MaxExtraParts) {
		writeError(w, http.StatusBadRequest, "invalid_json", "Use a string for mood and an integer for the purchase allowance", nil)
		return
	}
	input, err := input.Normalize()
	if err != nil {
		writeIdeasError(w, r, err)
		return
	}
	result, err := h.suggester.Generate(r.Context(), input)
	if err != nil {
		writeIdeasError(w, r, err)
		return
	}
	if len(result.Ideas) > 0 {
		// Finish storing validated ideas even if the client disconnects.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
		defer cancel()
		if err := scopedOperation(ctx, true, func(ctx context.Context) error { return h.history.SaveGeneration(ctx, result) }); err != nil {
			if errors.Is(err, workshop.ErrChanged) || errors.Is(err, workshop.ErrQuota) || errors.Is(err, workshop.ErrTooLarge) || errors.Is(err, workshop.ErrReadOnly) {
				writeWorkshopError(w, r, err)
				return
			}
			slog.ErrorContext(ctx, "idea history save failed", "error", requestLogError(r.Context(), err))
			writeError(w, http.StatusInternalServerError, "idea_history_save_failed", "Could not save generated ideas. Try again.", nil)
			return
		}
	}
	writeJSON(w, http.StatusOK, result)
}

func decodeOptionalIdeaField(raw json.RawMessage, target any) bool {
	return raw == nil || (!bytes.Equal(raw, []byte("null")) && json.Unmarshal(raw, target) == nil)
}

var ideaErrors = []struct {
	err           error
	status        int
	code, message string
}{
	{ideas.ErrInvalidInput, http.StatusBadRequest, "validation_failed", "Use a mood of up to 200 characters and a purchase allowance of 0, 1 or 2"},
	{ideas.ErrNotConfigured, http.StatusServiceUnavailable, "ideas_not_configured", "Choose an AI provider and add its API key in Settings"},
	{ideas.ErrInventoryEmpty, http.StatusConflict, "inventory_empty", "Add a component with stock before generating ideas"},
	{ideas.ErrKeyRejected, http.StatusBadGateway, "provider_key_rejected", "The provider rejected the API key. Check it in Settings"},
	{ideas.ErrRateLimited, http.StatusTooManyRequests, "provider_rate_limited", "The provider is limiting requests. Wait a moment and try again"},
	{ideas.ErrTimeout, http.StatusGatewayTimeout, "provider_timeout", "The provider took too long. Try again"},
	{ideas.ErrUnusableResponse, http.StatusBadGateway, "provider_unusable_response", "The provider returned an incomplete or unreadable result. Try again or adjust your mood"},
	{ideas.ErrProviderUnavailable, http.StatusBadGateway, "provider_unavailable", "The provider request failed. Check the model in Settings or try again later"},
}

func writeIdeasError(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, workshop.ErrChanged) {
		writeWorkshopError(w, r, err)
		return
	}
	if errors.Is(err, context.Canceled) {
		return
	}
	for _, failure := range ideaErrors {
		if errors.Is(err, failure.err) {
			if failure.status >= http.StatusInternalServerError {
				slog.WarnContext(r.Context(), "ideas request failed", "code", failure.code, "error", requestLogError(r.Context(), err))
			}
			writeError(w, failure.status, failure.code, failure.message, nil)
			return
		}
	}
	slog.ErrorContext(r.Context(), "ideas request failed", "error", requestLogError(r.Context(), err))
	writeError(w, http.StatusInternalServerError, "internal", "Ideas could not be loaded. Try again", nil)
}
