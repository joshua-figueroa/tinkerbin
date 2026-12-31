package httpapi

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
	"github.com/joshua-figueroa/tinkerbin/internal/settings"
	"github.com/joshua-figueroa/tinkerbin/internal/workshop"
)

const (
	workshopHeader   = "X-Tinkerbin-Workshop"
	workshopClient   = "X-Tinkerbin-Client"
	aiKeyHeader      = "X-Tinkerbin-AI-Key"
	aiProviderHeader = "X-Tinkerbin-AI-Provider"
	aiModelHeader    = "X-Tinkerbin-AI-Model"
)

type Workspace struct {
	Store            workshop.Store
	Origins          []string
	SourceURL        string
	Proxy            netip.Prefix
	FlyIngress       bool
	FileBytes        int64
	ScratchDirectory string
	ExportTimeout    time.Duration
	confirmations    workshop.Confirmations
	limits           limits
	exports          chan struct{}
	parses           chan struct{}
}

func NewWorkspace(store workshop.Store, origins []string, source string, proxy netip.Prefix, fileBytes int64, scratch string, exportTimeout time.Duration) (*Workspace, error) {
	return NewWorkspaceWithFlyIngress(store, origins, source, proxy, fileBytes, scratch, exportTimeout, false)
}

func NewWorkspaceWithFlyIngress(store workshop.Store, origins []string, source string, proxy netip.Prefix, fileBytes int64, scratch string, exportTimeout time.Duration, flyIngress bool) (*Workspace, error) {
	confirmations, err := workshop.NewConfirmations()
	if err != nil {
		return nil, err
	}
	if store.Hosted && (len(origins) == 0 || source == "" || (!proxy.IsValid() && !flyIngress)) {
		return nil, errors.New("hosted serving requires an HTTPS origin and source URL, plus a trusted proxy or Fly ingress")
	}
	if flyIngress && (!store.Hosted || proxy.IsValid()) {
		return nil, errors.New("Fly ingress requires hosted serving without a fixed trusted proxy")
	}
	return &Workspace{Store: store, Origins: origins, SourceURL: source, Proxy: proxy, FlyIngress: flyIngress, FileBytes: fileBytes, ScratchDirectory: scratch,
		ExportTimeout: exportTimeout, confirmations: confirmations, exports: make(chan struct{}, 2), parses: make(chan struct{}, 2)}, nil
}

type limitKey struct{ category, subject string }
type limitWindow struct {
	expires time.Time
	used    int
}
type limits struct {
	mu      sync.Mutex
	windows map[limitKey]limitWindow
	cleanup time.Time
	running map[string]bool
}

func (l *limits) allow(category, subject string, max int, period time.Duration) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if l.windows == nil {
		l.windows = make(map[limitKey]limitWindow)
	}
	if now.After(l.cleanup) {
		for key, value := range l.windows {
			if !value.expires.After(now) {
				delete(l.windows, key)
			}
		}
		l.cleanup = now.Add(time.Minute)
	}
	key := limitKey{category, subject}
	entry, exists := l.windows[key]
	if !exists && len(l.windows) >= 8192 {
		return false
	}
	if !entry.expires.After(now) {
		entry = limitWindow{expires: now.Add(period)}
	}
	if entry.used >= max {
		return false
	}
	entry.used++
	l.windows[key] = entry
	return true
}

func (l *limits) beginAI(id string) (func(), bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.running) >= 4 || l.running[id] {
		return nil, false
	}
	if l.running == nil {
		l.running = make(map[string]bool)
	}
	l.running[id] = true
	return func() { l.mu.Lock(); defer l.mu.Unlock(); delete(l.running, id) }, true
}
func (app *Workspace) sourceIP(r *http.Request) (string, bool) {
	if app.FlyIngress {
		values := r.Header.Values("Fly-Client-IP")
		if len(values) != 1 {
			return "", false
		}
		address, err := netip.ParseAddr(values[0])
		if err != nil || address.Zone() != "" {
			return "", false
		}
		return address.Unmap().String(), true
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	address, parseErr := netip.ParseAddr(host)
	if err != nil || parseErr != nil {
		return "unknown", true
	}
	if app.Proxy.Contains(address.Unmap()) {
		forwarded, err := netip.ParseAddr(r.Header.Get("X-Tinkerbin-Client-IP"))
		if err == nil {
			return forwarded.Unmap().String(), true
		}
	}
	return address.Unmap().String(), true
}

type scopeKey struct{}
type detachedScope struct {
	store    workshop.Store
	session  workshop.Session
	metadata workshop.Metadata
}

func scopeFrom(ctx context.Context) (detachedScope, bool) {
	scope, ok := ctx.Value(scopeKey{}).(detachedScope)
	return scope, ok
}

func scopedOperation(ctx context.Context, write bool, work func(context.Context) error) error {
	scope, ok := scopeFrom(ctx)
	if !ok {
		return work(ctx)
	}
	_, err := scope.store.Run(ctx, scope.session, scope.metadata.Scope(), write, func(ctx context.Context, _ pgx.Tx, _ workshop.Metadata) error {
		return work(ctx)
	})
	if errors.Is(err, workshop.ErrUnavailable) {
		return workshop.ErrChanged
	}
	return err
}

type ScopedStock struct{ ideas.StockReader }

func (stock ScopedStock) ListIdeasStock(ctx context.Context) ([]inventory.IdeasComponent, error) {
	var rows []inventory.IdeasComponent
	err := scopedOperation(ctx, false, func(ctx context.Context) error {
		var err error
		rows, err = stock.StockReader.ListIdeasStock(ctx)
		return err
	})
	return rows, err
}

func (app *Workspace) wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path
		if app.Store.Hosted {
			r = r.WithContext(context.WithValue(r.Context(), hostedRequestKey{}, true))
			w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; worker-src 'self' blob:")
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("X-Content-Type-Options", "nosniff")
		}
		if path != "/api" && !strings.HasPrefix(path, "/api/") {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		read := r.Method == http.MethodGet || r.Method == http.MethodHead
		ai := r.Method == http.MethodPost && (path == "/api/ideas/generate" || entityEndpoint(path, "/api/projects/", "/draft"))
		hasCredential := len(r.Header.Values(aiKeyHeader))+len(r.Header.Values(aiProviderHeader))+len(r.Header.Values(aiModelHeader)) > 0
		if hasCredential && (!app.Store.Hosted || !ai) {
			writeError(w, http.StatusBadRequest, "unexpected_ai_credential", "AI credentials are only accepted for hosted idea generation and project drafts", nil)
			return
		}
		if path == "/api/health" && read {
			next.ServeHTTP(w, r)
			return
		}
		source, sourceValid := app.sourceIP(r)
		if app.FlyIngress && !sourceValid {
			invalidFlyClientIP(w)
			return
		}
		if app.Store.Hosted {
			if !app.limits.allow("api-ip", source, 300, time.Minute) {
				rateLimited(w, 60)
				return
			}
			origin := r.Header.Get("Origin")
			known := slices.Contains(app.Origins, origin)
			if (origin != "" && !known) || (!read && (!known || len(r.Header.Values("Origin")) != 1 || r.Header.Get(workshopClient) != "1")) {
				writeError(w, http.StatusForbidden, "invalid_origin", "Use this action from the Tinkerbin website", nil)
				return
			}
			if strings.HasPrefix(path, "/api/settings") || strings.HasPrefix(path, "/api/vision") ||
				strings.HasPrefix(path, "/api/fritzing/drawing-draft") {
				apiNotFound(w, r)
				return
			}
		}
		if strings.HasPrefix(path, "/api/workshop/") || path == "/api/workshop" {
			if !app.Store.Hosted && !read && !localFileOrigin(r) {
				writeError(w, http.StatusForbidden, "invalid_origin", "Use this action from the Tinkerbin website", nil)
				return
			}
			next.ServeHTTP(w, r)
			return
		}
		if read && (path == "/api/fritzing/parts" || path == "/api/fritzing/part" || path == "/api/fritzing/part/image") {
			if app.Store.Hosted {
				r = r.WithContext(context.WithValue(r.Context(), passiveDrawingKey{}, true))
			}
			next.ServeHTTP(w, r)
			return
		}
		session := workshopSession(r)
		expected := r.Header.Get(workshopHeader)
		if expected == "" && read && entityEndpoint(path, "/api/components/", "/drawing/image") {
			expected = r.URL.Query().Get("scope")
		}
		drawingWrite := !read && (r.Method == http.MethodPost || r.Method == http.MethodPut) &&
			(entityEndpoint(path, "/api/components/", "/drawing") || entityEndpoint(path, "/api/components/", "/drawing/custom"))
		drawingPreview := r.Method == http.MethodPost && path == "/api/fritzing/part-file"
		selfHostedDrawingAI := !app.Store.Hosted && strings.HasPrefix(path, "/api/fritzing/drawing-drafts")
		if ai || drawingWrite || drawingPreview || selfHostedDrawingAI {
			app.detached(w, r, next, session, expected, source, ai, drawingWrite || drawingPreview)
			return
		}
		if !read && r.Body != nil && !readBodyBeforeTransaction(w, r, requestBodyLimit(path)) {
			return
		}
		result := newWorkshopResponse(app.Store.Hosted)
		meta, err := app.Store.Run(r.Context(), session, expected, !read, func(ctx context.Context, _ pgx.Tx, meta workshop.Metadata) error {
			if app.Store.Hosted && !app.limits.allow("api-workshop", meta.ID.String(), 120, time.Minute) {
				return errRate
			}
			next.ServeHTTP(result, r.WithContext(ctx))
			if result.failed {
				return workshop.ErrTooLarge
			}
			if result.status >= 400 {
				return errResponse
			}
			return nil
		})
		if errors.Is(err, errResponse) {
			result.send(w, workshop.Metadata{})
			return
		}
		if err != nil {
			writeWorkshopError(w, r, err)
			return
		}
		result.send(w, meta)
	})
}

func invalidFlyClientIP(w http.ResponseWriter) {
	writeError(w, http.StatusBadRequest, "invalid_client_ip", "A single valid Fly client IP is required", nil)
}

func localFileOrigin(r *http.Request) bool {
	if r.Header.Get(workshopClient) != "1" {
		return false
	}
	origin := r.Header.Get("Origin")
	return origin == "http://"+r.Host || origin == "https://"+r.Host
}

func entityEndpoint(path, prefix, suffix string) bool {
	segment, ok := strings.CutPrefix(path, prefix)
	if !ok {
		return false
	}
	id, ok := strings.CutSuffix(segment, suffix)
	return ok && id != "" && !strings.Contains(id, "/")
}

func readBodyBeforeTransaction(w http.ResponseWriter, r *http.Request, limit int64) bool {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	_ = r.Body.Close()
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, 413, "payload_too_large", "The request is too large", nil)
		} else {
			writeError(w, 400, "invalid_body", "The request body did not arrive in full", nil)
		}
		return false
	}
	r.Body = io.NopCloser(bytes.NewReader(body))
	return true
}

func (app *Workspace) detached(w http.ResponseWriter, r *http.Request, next http.Handler, session workshop.Session, expected, source string,
	ai, parseDrawing bool) {
	meta, err := app.Store.Run(r.Context(), session, expected, false, nil)
	if err != nil {
		writeWorkshopError(w, r, err)
		return
	}
	ctx := context.WithValue(r.Context(), scopeKey{}, detachedScope{store: app.Store, session: session, metadata: meta})
	if app.Store.Hosted {
		if !app.limits.allow("api-workshop", meta.ID.String(), 120, time.Minute) {
			rateLimited(w, 60)
			return
		}
		ctx = context.WithValue(ctx, passiveDrawingKey{}, true)
		if parseDrawing {
			if !takePermit(app.parses) {
				rateLimited(w, 15)
				return
			}
			defer releasePermit(app.parses)
		}
		if ai {
			credential := settings.AIInput{Provider: settings.Provider(r.Header.Get(aiProviderHeader)), Model: r.Header.Get(aiModelHeader), APIKey: r.Header.Get(aiKeyHeader)}
			_, credentialError := credential.ActiveForRequest()
			if len(r.Header.Values(aiKeyHeader)) != 1 || len(r.Header.Values(aiProviderHeader)) != 1 || len(r.Header.Values(aiModelHeader)) > 1 ||
				credential.APIKey == "" || credential.Provider == "" || credentialError != nil {
				writeError(w, 422, "invalid_ai_credential", "Choose a supported provider and enter a valid key and one of its available models", nil)
				return
			}
			id := meta.ID.String()
			if !app.limits.allow("ai-ip", source, 20, time.Hour) || !app.limits.allow("ai-workshop", id, 6, time.Hour) {
				rateLimited(w, 3600)
				return
			}
			release, ok := app.limits.beginAI(id)
			if !ok {
				rateLimited(w, 15)
				return
			}
			defer release()
			ctx = ideas.WithHostedProvider(ctx, credential)
			r.Header.Del(aiKeyHeader)
			r.Header.Del(aiProviderHeader)
			r.Header.Del(aiModelHeader)
		}
	}
	result := newWorkshopResponse(app.Store.Hosted)
	next.ServeHTTP(result, r.WithContext(ctx))
	if result.failed {
		writeWorkshopError(w, r, workshop.ErrTooLarge)
		return
	}
	if result.status >= 400 {
		result.send(w, workshop.Metadata{})
		return
	}
	latest, err := app.Store.Run(r.Context(), session, meta.Scope(), false, nil)
	if errors.Is(err, workshop.ErrUnavailable) {
		err = workshop.ErrChanged
	}
	if err != nil {
		writeWorkshopError(w, r, err)
		return
	}
	result.send(w, latest)
}

type bufferedWorkshopResponse struct {
	headers         http.Header
	body            bytes.Buffer
	status          int
	bounded, failed bool
}

func newWorkshopResponse(bounded bool) *bufferedWorkshopResponse {
	return &bufferedWorkshopResponse{headers: make(http.Header), bounded: bounded}
}
func (r *bufferedWorkshopResponse) Header() http.Header { return r.headers }
func (r *bufferedWorkshopResponse) WriteHeader(status int) {
	if r.status == 0 {
		r.status = status
	}
}
func (r *bufferedWorkshopResponse) Write(data []byte) (int, error) {
	r.WriteHeader(200)
	if r.bounded && len(data) > 32<<20-r.body.Len() {
		r.failed = true
		return 0, workshop.ErrTooLarge
	}
	return r.body.Write(data)
}
func (r *bufferedWorkshopResponse) send(w http.ResponseWriter, meta workshop.Metadata) {
	for key, value := range r.headers {
		if key != "Cache-Control" {
			w.Header()[key] = value
		}
	}
	if meta.Active {
		setWorkshopHeaders(w, meta)
	}
	w.WriteHeader(max(r.status, 200))
	_, _ = r.body.WriteTo(w)
}

var errResponse = errors.New("request returned an error response")
var errRate = errors.New("request rate limit")

type passiveDrawingKey struct{}
type hostedRequestKey struct{}

func rateLimited(w http.ResponseWriter, seconds int) {
	w.Header().Set("Retry-After", fmt.Sprint(seconds))
	writeError(w, 429, "workshop_rate_limited", "Too many requests. Wait a moment and try again", nil)
}
func takePermit(permits chan struct{}) bool {
	select {
	case permits <- struct{}{}:
		return true
	default:
		return false
	}
}
func releasePermit(permits chan struct{}) { <-permits }

func writeWorkshopError(w http.ResponseWriter, r *http.Request, err error) {
	var validation *workshop.InvalidFile
	switch {
	case errors.Is(err, workshop.ErrUnavailable):
		writeError(w, 401, "workshop_unavailable", "Start a workshop or open a saved copy", nil)
	case errors.Is(err, workshop.ErrChanged):
		writeError(w, 409, "workshop_changed", "The destination workshop changed. Refresh and confirm again", nil)
	case errors.Is(err, workshop.ErrTooLarge):
		writeError(w, 413, "workshop_file_too_large", "The workshop exceeds the file size limit", nil)
	case errors.Is(err, workshop.ErrQuota):
		writeError(w, 422, "workshop_quota", "The workshop has reached a stored content limit", nil)
	case errors.Is(err, workshop.ErrCapacity):
		writeError(w, 503, "workshop_capacity", "All workshops are currently in use. Try again later", nil)
	case errors.Is(err, workshop.ErrReadOnly):
		writeError(w, 503, "workshop_read_only", "Workshop growth is temporarily paused. You can still save a copy", nil)
	case errors.Is(err, errRate):
		rateLimited(w, 60)
	case errors.As(err, &validation):
		writeError(w, 422, "invalid_workshop_file", validation.Error(), map[string]string{validation.Field: validation.Problem})
	case !errors.Is(err, context.Canceled):
		slog.ErrorContext(r.Context(), "workshop operation failed", "category", fmt.Sprintf("%T", err))
		writeError(w, 503, "workshop_operation_unavailable", "The workshop action could not be completed", nil)
	}
}

func requestBodyLimit(path string) int64 {
	if entityEndpoint(path, "/api/projects/", "/code") {
		return maxCodeRequestBodyBytes
	}
	return maxRequestBodyBytes
}
