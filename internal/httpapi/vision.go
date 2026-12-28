package httpapi

import (
	"net/http"

	"github.com/joshua-figueroa/tinkerbin/internal/vision"
)

func visionStatusHandler(client vision.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		status := client.Status(r.Context())
		if !status.Available {
			status.Version = ""
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"available": status.Available,
			"version":   status.Version,
		})
	}
}
