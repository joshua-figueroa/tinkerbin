package httpapi

import (
	"context"
	"log/slog"
	"net/http"
	"time"
)

type databasePinger interface {
	Ping(context.Context) error
}

func healthHandler(database databasePinger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if database == nil {
			writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := database.Ping(ctx); err != nil {
			slog.WarnContext(r.Context(), "database unreachable", "error", requestLogError(r.Context(), err))
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "degraded", "database": "unreachable"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "database": "ok"})
	}
}
