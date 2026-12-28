package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
)

type ideaHandlers struct{ suggester ideas.ProjectSuggester }

func (h ideaHandlers) register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/ideas/status", h.status)
	mux.HandleFunc("POST /api/ideas/generate", h.generate)
}

func (h ideaHandlers) status(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	status, err := h.suggester.Status(r.Context())
	if err != nil {
		writeIdeasError(w, err)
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
		writeIdeasError(w, err)
		return
	}
	result, err := h.suggester.Generate(r.Context(), input)
	if err != nil {
		writeIdeasError(w, err)
		return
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
	{ideas.ErrNotConfigured, http.StatusServiceUnavailable, "ideas_not_configured", "Check the Ideas setup instructions and restart Tinkerbin"},
	{ideas.ErrInventoryEmpty, http.StatusConflict, "inventory_empty", "Add a component with stock before generating ideas"},
	{ideas.ErrKeyRejected, http.StatusBadGateway, "provider_key_rejected", "Check the selected provider's API key and restart Tinkerbin"},
	{ideas.ErrRateLimited, http.StatusTooManyRequests, "provider_rate_limited", "The provider is limiting requests. Wait a moment and try again"},
	{ideas.ErrTimeout, http.StatusGatewayTimeout, "provider_timeout", "The provider took too long. Try again"},
	{ideas.ErrUnusableResponse, http.StatusBadGateway, "provider_unusable_response", "The provider returned an incomplete or unreadable result. Try again or adjust your mood"},
	{ideas.ErrProviderUnavailable, http.StatusBadGateway, "provider_unavailable", "The provider request failed. Check the model setting or try again later"},
}

func writeIdeasError(w http.ResponseWriter, err error) {
	if errors.Is(err, context.Canceled) {
		return
	}
	for _, failure := range ideaErrors {
		if errors.Is(err, failure.err) {
			writeError(w, failure.status, failure.code, failure.message, nil)
			return
		}
	}
	slog.Error("ideas request failed")
	writeError(w, http.StatusInternalServerError, "internal", "Ideas could not be loaded. Try again", nil)
}
