package httpapi

import (
	"context"
	"net/http"

	"github.com/joshua-figueroa/tinkerbin/internal/drawingdraft"
	"github.com/joshua-figueroa/tinkerbin/internal/drawings"
	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
	"github.com/joshua-figueroa/tinkerbin/internal/projects"
	"github.com/joshua-figueroa/tinkerbin/internal/settings"
	"github.com/joshua-figueroa/tinkerbin/internal/vision"
)

type Dependencies struct {
	Workshop *Workspace
	Database interface {
		Ping(ctx context.Context) error
	}
	Inventory     inventory.Repository
	WebUI         http.Handler
	Vision        vision.Client
	Ideas         ideas.ProjectSuggester
	IdeasHistory  ideas.HistoryRepository
	Projects      projects.Repository
	ProjectDrafts projects.Drafter
	Settings      settings.Repository
	// Drawings needs PartLibrary as well.
	Drawings      drawings.Repository
	PartLibrary   PartLibrary
	DrawingDrafts drawingdraft.Drafter
}

func NewRouter(deps Dependencies) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", healthHandler(deps.Database))
	if deps.Workshop != nil {
		deps.Workshop.register(mux)
	}
	if deps.Vision != nil {
		mux.HandleFunc("GET /api/vision/status", visionStatusHandler(deps.Vision))
	}
	if deps.Inventory != nil {
		(componentHandlers{repository: deps.Inventory}).register(mux)
	}
	stock, _ := deps.Inventory.(ideas.StockReader)
	(ideaHandlers{suggester: deps.Ideas, history: deps.IdeasHistory, stock: stock}).register(mux)
	if deps.Projects != nil {
		(projectHandlers{repository: deps.Projects, drafter: deps.ProjectDrafts}).register(mux)
	}
	if deps.Drawings != nil && deps.PartLibrary != nil {
		(drawingHandlers{repository: deps.Drawings, library: deps.PartLibrary, drafter: deps.DrawingDrafts}).register(mux)
	}
	if deps.Settings != nil {
		(settingsHandlers{repository: deps.Settings}).register(mux)
	}
	mux.HandleFunc("/api", apiNotFound)
	mux.HandleFunc("/api/", apiNotFound)
	if deps.WebUI != nil {
		mux.Handle("/", deps.WebUI)
	}
	if deps.Workshop != nil {
		return logRequestsMode(deps.Workshop.wrap(mux), deps.Workshop.Store.Hosted)
	}
	return logRequests(mux)
}

func apiNotFound(w http.ResponseWriter, _ *http.Request) {
	writeError(w, http.StatusNotFound, "not_found", "API endpoint not found", nil)
}
