package httpapi

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/joshua-figueroa/tinkerbin/internal/settings"
	"github.com/joshua-figueroa/tinkerbin/internal/workshop"
)

const (
	sessionCookie      = "__Host-tinkerbin-workshop"
	confirmationHeader = "X-Tinkerbin-Confirmation"
)

func (app *Workspace) register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/workshop", app.metadata)
	mux.HandleFunc("GET /api/workshop/export", app.export)
	mux.HandleFunc("POST /api/workshop/import/preview", app.previewImport)
	mux.HandleFunc("POST /api/workshop/import", app.importFile)
	if app.Store.Hosted {
		mux.HandleFunc("POST /api/workshop/start", app.start)
		mux.HandleFunc("POST /api/workshop/visit", app.visit)
		mux.HandleFunc("POST /api/workshop/clear/preview", app.previewClear)
		mux.HandleFunc("POST /api/workshop/clear", app.clear)
	}
}

func workshopSession(r *http.Request) workshop.Session {
	cookie, err := r.Cookie(sessionCookie)
	if err != nil {
		return workshop.PresentedSession("")
	}
	return workshop.PresentedSession(cookie.Value)
}

func setSession(w http.ResponseWriter, token string, meta workshop.Metadata) {
	if token == "" || meta.ExpiresAt == nil {
		return
	}
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: token, Path: "/", Secure: true, HttpOnly: true,
		SameSite: http.SameSiteLaxMode, Expires: *meta.ExpiresAt, MaxAge: int(workshop.SessionLifetime / time.Second)})
}

func setWorkshopHeaders(w http.ResponseWriter, meta workshop.Metadata) {
	if !meta.Active {
		return
	}
	w.Header().Set(workshopHeader, meta.Scope())
	w.Header().Set("X-Tinkerbin-Workshop-ID", meta.ID.String())
	w.Header().Set("X-Tinkerbin-Generation", strconv.FormatInt(meta.Generation, 10))
	w.Header().Set("X-Tinkerbin-Revision", strconv.FormatInt(meta.Revision, 10))
}

// hostedMetadata carries the model choices, because hosted mode has no settings endpoint.
type hostedMetadata struct {
	workshop.Metadata
	AIProviders []settings.ProviderModels `json:"ai_providers"`
}

func (app *Workspace) sendMetadata(w http.ResponseWriter, meta workshop.Metadata) {
	meta.SourceURL = app.SourceURL
	setWorkshopHeaders(w, meta)
	if app.Store.Hosted {
		writeJSON(w, http.StatusOK, hostedMetadata{Metadata: meta, AIProviders: settings.SupportedProviders()})
		return
	}
	writeJSON(w, http.StatusOK, meta)
}

func (app *Workspace) allowVisitRate(w http.ResponseWriter, meta workshop.Metadata) bool {
	if app.Store.Hosted && meta.Active && !app.limits.allow("api-workshop", meta.ID.String(), 120, time.Minute) {
		rateLimited(w, 60)
		return false
	}
	return true
}

func (app *Workspace) metadata(w http.ResponseWriter, r *http.Request) {
	meta, err := app.Store.Metadata(r.Context(), workshopSession(r))
	if err != nil {
		writeWorkshopError(w, r, err)
		return
	}
	if app.allowVisitRate(w, meta) {
		app.sendMetadata(w, meta)
	}
}

func (app *Workspace) admission(w http.ResponseWriter, r *http.Request) bool {
	source, valid := app.sourceIP(r)
	if !valid {
		invalidFlyClientIP(w)
		return false
	}
	if !app.limits.allow("admission-ip", source, 5, time.Hour) ||
		!app.limits.allow("admission-total", "", 50, time.Hour) {
		rateLimited(w, 3600)
		return false
	}
	return true
}

func (app *Workspace) start(w http.ResponseWriter, r *http.Request) {
	session := workshopSession(r)
	current, err := app.Store.Metadata(r.Context(), session)
	if err != nil {
		writeWorkshopError(w, r, err)
		return
	}
	if current.Active {
		app.sendMetadata(w, current)
		return
	}
	if !app.admission(w, r) {
		return
	}
	meta, token, err := app.Store.Admit(r.Context(), session, true, nil, workshop.Seed)
	if err != nil {
		writeWorkshopError(w, r, err)
		return
	}
	setSession(w, token, meta)
	app.sendMetadata(w, meta)
}

func (app *Workspace) visit(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie(sessionCookie)
	if err != nil {
		writeWorkshopError(w, r, workshop.ErrUnavailable)
		return
	}
	presented := workshop.PresentedSession(cookie.Value)
	current, err := app.Store.Metadata(r.Context(), presented)
	if err != nil {
		writeWorkshopError(w, r, err)
		return
	}
	if !app.allowVisitRate(w, current) {
		return
	}
	meta, err := app.Store.Visit(r.Context(), presented, r.Header.Get(workshopHeader))
	if err != nil {
		writeWorkshopError(w, r, err)
		return
	}
	setSession(w, cookie.Value, meta)
	app.sendMetadata(w, meta)
}

func (app *Workspace) fileAllowed(r *http.Request, meta workshop.Metadata) bool {
	if !app.Store.Hosted {
		return true
	}
	source, valid := app.sourceIP(r)
	return valid && app.limits.allow("file-ip", source, 24, time.Minute) &&
		(!meta.Active || app.limits.allow("file-workshop", meta.ID.String(), 6, time.Minute))
}

func (app *Workspace) fileRate(w http.ResponseWriter, r *http.Request, meta workshop.Metadata) bool {
	if !app.fileAllowed(r, meta) {
		rateLimited(w, 60)
		return false
	}
	return true
}

type filePreview struct {
	Workshop     workshop.Metadata `json:"workshop"`
	Summary      *workshop.Summary `json:"summary,omitempty"`
	Confirmation string            `json:"confirmation"`
}

func (app *Workspace) fileDestination(w http.ResponseWriter, r *http.Request) (workshop.Metadata, bool) {
	session := workshopSession(r)
	meta, err := app.Store.Metadata(r.Context(), session)
	if err != nil {
		writeWorkshopError(w, r, err)
		return workshop.Metadata{}, false
	}
	if expected := r.Header.Get(workshopHeader); expected != "" && expected != meta.Scope() {
		writeWorkshopError(w, r, workshop.ErrChanged)
		return workshop.Metadata{}, false
	}
	return meta, true
}

func (app *Workspace) parseFile(w http.ResponseWriter, r *http.Request) (*workshop.Stage, error) {
	if r.ContentLength > app.FileBytes {
		return nil, workshop.ErrTooLarge
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
	defer cancel()
	return workshop.Parse(ctx, r.Body, app.FileBytes, max(32<<20, app.FileBytes*3), app.ScratchDirectory, app.Store.Hosted)
}

func (app *Workspace) doImport(w http.ResponseWriter, r *http.Request, preview bool) {
	if r.Header.Get("Content-Type") != workshop.MIMEType {
		writeError(w, 415, "unsupported_media_type", "Choose a .tinkerbin saved copy", nil)
		return
	}
	initial, ok := app.fileDestination(w, r)
	if !ok || !app.fileRate(w, r, initial) {
		return
	}
	if !takePermit(app.parses) {
		rateLimited(w, 15)
		return
	}
	defer releasePermit(app.parses)
	file, err := app.parseFile(w, r)
	if err != nil {
		writeWorkshopError(w, r, err)
		return
	}
	defer file.Close()
	session := workshopSession(r)
	if preview {
		current, ok := app.fileDestination(w, r)
		if !ok {
			return
		}
		if current.Scope() != initial.Scope() {
			writeWorkshopError(w, r, workshop.ErrChanged)
			return
		}
		confirmation, err := app.confirmations.Issue("import", current, session, file.Digest)
		if err != nil {
			writeWorkshopError(w, r, err)
			return
		}
		writeJSON(w, 200, filePreview{Workshop: current, Summary: &file.Summary, Confirmation: confirmation})
		return
	}
	confirmation, err := app.confirmations.Check(r.Header.Get(confirmationHeader), "import", file.Digest, session)
	if err != nil {
		writeWorkshopError(w, r, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
	defer cancel()
	var meta workshop.Metadata
	if confirmation.Fresh {
		if initial.Active {
			writeWorkshopError(w, r, workshop.ErrChanged)
			return
		}
		if !app.admission(w, r) {
			return
		}
		var token string
		meta, token, err = app.Store.Admit(ctx, session, false, &confirmation, file.Apply)
		if err == nil {
			setSession(w, token, meta)
		}
	} else {
		meta, err = app.Store.Replace(ctx, session, confirmation, file.Apply)
	}
	if err != nil {
		writeWorkshopError(w, r, err)
		return
	}
	app.sendMetadata(w, meta)
}

func (app *Workspace) previewImport(w http.ResponseWriter, r *http.Request) { app.doImport(w, r, true) }
func (app *Workspace) importFile(w http.ResponseWriter, r *http.Request)    { app.doImport(w, r, false) }

func (app *Workspace) previewClear(w http.ResponseWriter, r *http.Request) {
	meta, ok := app.fileDestination(w, r)
	if !ok {
		return
	}
	if !meta.Active || !meta.Samples {
		writeWorkshopError(w, r, workshop.ErrChanged)
		return
	}
	if !app.fileRate(w, r, meta) {
		return
	}
	confirmation, err := app.confirmations.Issue("clear", meta, workshopSession(r), [32]byte{})
	if err != nil {
		writeWorkshopError(w, r, err)
		return
	}
	writeJSON(w, 200, filePreview{Workshop: meta, Confirmation: confirmation})
}
func (app *Workspace) clear(w http.ResponseWriter, r *http.Request) {
	current, ok := app.fileDestination(w, r)
	if !ok || !app.fileRate(w, r, current) {
		return
	}
	confirmation, err := app.confirmations.Check(r.Header.Get(confirmationHeader), "clear", [32]byte{}, workshopSession(r))
	if err != nil || confirmation.Fresh {
		writeWorkshopError(w, r, workshop.ErrChanged)
		return
	}
	meta, err := app.Store.Replace(r.Context(), workshopSession(r), confirmation, nil)
	if err != nil {
		writeWorkshopError(w, r, err)
		return
	}
	app.sendMetadata(w, meta)
}

func (app *Workspace) export(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet || r.Header.Get(workshopClient) != "1" {
		writeError(w, 403, "invalid_workshop_export", "Save a copy from the Tinkerbin website", nil)
		return
	}
	if !takePermit(app.exports) {
		rateLimited(w, 15)
		return
	}
	defer releasePermit(app.exports)
	var buffer bytes.Buffer
	var file *os.File
	var snapshot io.ReadWriter = &buffer
	if !app.Store.Hosted {
		var err error
		file, err = os.CreateTemp(app.ScratchDirectory, "tinkerbin-export-*.partial")
		if err != nil {
			writeWorkshopError(w, r, err)
			return
		}
		defer func() { _ = file.Close(); _ = os.Remove(file.Name()) }()
		snapshot = file
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	stamp := time.Now().UTC()
	var size int64
	meta, err := app.Store.Run(ctx, workshopSession(r), r.Header.Get(workshopHeader), false,
		func(ctx context.Context, tx pgx.Tx, meta workshop.Metadata) error {
			if !app.fileAllowed(r, meta) {
				return errRate
			}
			var err error
			size, err = workshop.WriteSnapshot(ctx, tx, snapshot, stamp, app.FileBytes)
			return err
		})
	cancel()
	if err != nil {
		writeWorkshopError(w, r, err)
		return
	}
	if file != nil {
		if _, err := file.Seek(0, io.SeekStart); err != nil {
			writeWorkshopError(w, r, err)
			return
		}
	}
	if err := http.NewResponseController(w).SetWriteDeadline(time.Now().Add(app.ExportTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		writeWorkshopError(w, r, err)
		return
	}
	setWorkshopHeaders(w, meta)
	w.Header().Set("Content-Type", workshop.MIMEType)
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="tinkerbin-workshop-%s.tinkerbin"`, stamp.Format("2006-01-02")))
	w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
	w.Header().Set("X-Tinkerbin-Exported-At", stamp.Format(time.RFC3339Nano))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if _, err := io.Copy(w, snapshot); err != nil && r.Context().Err() == nil {
		slog.WarnContext(r.Context(), "workshop export interrupted")
	}
}
