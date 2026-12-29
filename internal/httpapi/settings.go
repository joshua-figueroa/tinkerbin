package httpapi

import (
	"errors"
	"log/slog"
	"net/http"

	"github.com/joshua-figueroa/tinkerbin/internal/buildinfo"
	"github.com/joshua-figueroa/tinkerbin/internal/settings"
)

type settingsHandlers struct {
	repository settings.Repository
}

type settingsResponse struct {
	AI    settings.AI   `json:"ai"`
	About aboutResponse `json:"about"`
}

type aboutResponse struct {
	Version   string `json:"version"`
	Copyright string `json:"copyright"`
	Licence   string `json:"licence"`
	SourceURL string `json:"source_url"`
}

func (handlers settingsHandlers) register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/settings", handlers.get)
	mux.HandleFunc("PUT /api/settings/ai", handlers.saveAI)
	mux.HandleFunc("DELETE /api/settings/ai/providers/{provider}/key", handlers.removeKey)
}

func (handlers settingsHandlers) get(w http.ResponseWriter, r *http.Request) {
	ai, err := handlers.repository.GetAI(r.Context())
	handlers.respond(w, r, "get settings", ai, err)
}

func (handlers settingsHandlers) saveAI(w http.ResponseWriter, r *http.Request) {
	var input settings.AIInput
	if err := decodeJSON(w, r, &input); err != nil {
		writeDecodeError(w, err)
		return
	}
	input = input.Normalized()
	if err := input.Validate(); err != nil {
		writeSettingsError(w, r, "validate AI settings", err)
		return
	}
	ai, err := handlers.repository.SaveAI(r.Context(), input)
	handlers.respond(w, r, "save AI settings", ai, err)
}

func (handlers settingsHandlers) removeKey(w http.ResponseWriter, r *http.Request) {
	ai, err := handlers.repository.RemoveKey(r.Context(), settings.Provider(r.PathValue("provider")))
	handlers.respond(w, r, "remove API key", ai, err)
}

func (handlers settingsHandlers) respond(w http.ResponseWriter, r *http.Request, operation string, ai settings.AI, err error) {
	if err != nil {
		writeSettingsError(w, r, operation, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, settingsResponse{
		AI:    ai,
		About: aboutResponse{Version: buildinfo.Version, Copyright: buildinfo.Copyright, Licence: buildinfo.Licence, SourceURL: buildinfo.SourceURL},
	})
}

func writeSettingsError(w http.ResponseWriter, r *http.Request, operation string, err error) {
	var validationError *settings.ValidationError
	switch {
	case errors.As(err, &validationError):
		writeError(w, http.StatusUnprocessableEntity, "validation_failed", "Settings are invalid", validationError.Fields)
	case errors.Is(err, settings.ErrUnknownProvider):
		writeError(w, http.StatusNotFound, "not_found", "AI provider not found", nil)
	default:
		slog.ErrorContext(r.Context(), "settings request failed", "operation", operation, "error", err)
		writeError(w, http.StatusInternalServerError, "internal", "The settings request could not be completed", nil)
	}
}
