package httpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/database/databasetest"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
	"github.com/joshua-figueroa/tinkerbin/internal/projects"
	"github.com/joshua-figueroa/tinkerbin/internal/workshop"
)

const workshopTestOrigin = "https://workshop.example"

type workshopBrowser struct {
	router http.Handler
	scope  string
	cookie *http.Cookie
}

func workshopTestRouter(t *testing.T, store workshop.Store) http.Handler {
	t.Helper()
	app, err := NewWorkspace(store, []string{workshopTestOrigin}, "https://source.example/tinkerbin",
		netip.MustParsePrefix("127.0.0.1/32"), workshop.HostedFileBytes, t.TempDir(), time.Second)
	if err != nil {
		t.Fatal(err)
	}
	return NewRouter(Dependencies{
		Workshop:  app,
		Database:  store.Pool,
		Inventory: inventory.NewPostgresRepository(store.Pool),
		Projects:  projects.NewPostgresRepository(store.Pool),
	})
}

func (b workshopBrowser) request(t *testing.T, method, path string, body []byte, confirmation string) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequestWithContext(t.Context(), method, workshopTestOrigin+path, bytes.NewReader(body))
	r.Header.Set("Origin", workshopTestOrigin)
	r.Header.Set(workshopClient, "1")
	if b.scope != "" {
		r.Header.Set(workshopHeader, b.scope)
	}
	if b.cookie != nil {
		r.AddCookie(b.cookie)
	}
	if strings.HasPrefix(path, "/api/workshop/import") {
		r.Header.Set("Content-Type", workshop.MIMEType)
	} else if len(body) != 0 {
		r.Header.Set("Content-Type", "application/json")
	}
	if confirmation != "" {
		r.Header.Set(confirmationHeader, confirmation)
	}
	w := httptest.NewRecorder()
	b.router.ServeHTTP(w, r)
	return w
}

func decodeWorkshopResponse[T any](t *testing.T, w *httptest.ResponseRecorder, status int) T {
	t.Helper()
	var value T
	if w.Code != status {
		t.Fatalf("status = %d, want %d; body=%s", w.Code, status, w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), &value); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	return value
}

func (b workshopBrowser) export(t *testing.T) *httptest.ResponseRecorder {
	t.Helper()
	w := b.request(t, http.MethodGet, "/api/workshop/export", nil, "")
	if w.Code != http.StatusOK || w.Header().Get("Content-Type") != workshop.MIMEType ||
		w.Header().Get("Content-Length") != strconv.Itoa(w.Body.Len()) ||
		!strings.HasSuffix(w.Header().Get("Content-Disposition"), `.tinkerbin"`) {
		t.Fatalf("invalid export response (HTTP %d, %v): %s", w.Code, w.Header(), w.Body)
	}
	return w
}

func TestSelfHostedWorkshopTransferPreservesStockAndRollsBackOnWriteFailure(t *testing.T) {
	ctx := t.Context()
	pool := databasetest.Start(t)
	_, err := pool.Exec(ctx, `
		insert into components (name, category) values ('Bench resistor', 'passive');
		insert into component_stock (component_id, location, quantity)
		select id, 'Drawer A', 3 from components union all select id, 'Drawer B', 4 from components;
		insert into projects (title) values ('Bench project');
		insert into project_parts (project_id, component_id, name, quantity_needed, quantity_taken)
		select projects.id, components.id, 'Bench resistor', 4, 3 from projects cross join components;
		insert into project_part_sources (project_part_id, location, quantity)
		select id, 'Drawer A', 2 from project_parts union all select id, 'Drawer B', 1 from project_parts;
		insert into project_files (project_id, path, content) select id, 'src/resistor.h', '// bench' from projects;
		insert into ai_providers (provider, api_key, is_selected) values ('openai', 'placeholder-fixture-key', true);`)
	if err != nil {
		t.Fatalf("seed self-hosted workshop: %v", err)
	}
	browser := workshopBrowser{router: workshopTestRouter(t, workshop.Store{Pool: pool})}
	original := decodeWorkshopResponse[workshop.Metadata](t, browser.request(t, http.MethodGet, "/api/workshop", nil, ""), http.StatusOK)
	browser.scope = original.Scope()
	saved := browser.export(t).Body.Bytes()
	if bytes.Contains(saved, []byte("placeholder-fixture-key")) || bytes.Contains(saved, []byte("ai_providers")) {
		t.Fatal("export includes AI settings")
	}
	var originalProject, originalComponent, originalPart uuid.UUID
	err = pool.QueryRow(ctx, "select project_id, component_id, id from project_parts").Scan(&originalProject, &originalComponent, &originalPart)
	if err != nil {
		t.Fatal(err)
	}

	preview := func() filePreview {
		w := browser.request(t, http.MethodPost, "/api/workshop/import/preview", saved, "")
		preview := decodeWorkshopResponse[filePreview](t, w, http.StatusOK)
		if preview.Summary == nil || preview.Summary.Components != 1 || preview.Summary.Projects != 1 || preview.Confirmation == "" ||
			preview.Workshop.Scope() != browser.scope {
			t.Fatalf("unexpected import preview: %+v", preview.Summary)
		}
		return preview
	}
	apply := func(body []byte, confirmation string) *httptest.ResponseRecorder {
		return browser.request(t, http.MethodPost, "/api/workshop/import", body, confirmation)
	}
	first := preview()
	assertAPIError(t, apply(saved, ""), http.StatusConflict, "workshop_changed")
	changedFile := bytes.ReplaceAll(saved, []byte("Bench resistor"), []byte("Bench capacitor"))
	assertAPIError(t, apply(changedFile, first.Confirmation), http.StatusConflict, "workshop_changed")
	invalidStock := bytes.Replace(saved, []byte(`"quantity":7`), []byte(`"quantity":6`), 1)
	if bytes.Equal(invalidStock, saved) {
		t.Fatal("could not change the available stock total in the export")
	}
	assertAPIError(t, browser.request(t, http.MethodPost, "/api/workshop/import/preview", invalidStock, ""),
		http.StatusUnprocessableEntity, "invalid_workshop_file")

	dummy := browser.request(t, http.MethodPost, "/api/components", []byte(`{"name":"Created after preview","category":"sensor"}`), "")
	_ = decodeWorkshopResponse[inventory.Component](t, dummy, http.StatusCreated)
	assertAPIError(t, apply(saved, first.Confirmation), http.StatusConflict, "workshop_changed")
	second := preview()

	beforeFailure := browser.export(t)
	if _, err := pool.Exec(ctx, `alter table projects add constraint test_reject_restored_project check (title <> 'Bench project') not valid`); err != nil {
		t.Fatal(err)
	}
	assertAPIError(t, apply(saved, second.Confirmation), http.StatusServiceUnavailable, "workshop_operation_unavailable")
	afterFailure := browser.export(t)
	type payload struct {
		Workshop json.RawMessage
	}
	before := decodeWorkshopResponse[payload](t, beforeFailure, http.StatusOK)
	after := decodeWorkshopResponse[payload](t, afterFailure, http.StatusOK)
	if !bytes.Equal(before.Workshop, after.Workshop) || beforeFailure.Header().Get("X-Tinkerbin-Revision") != afterFailure.Header().Get("X-Tinkerbin-Revision") {
		t.Fatal("failed replacement changed content or revision")
	}
	if _, err := pool.Exec(ctx, "alter table projects drop constraint test_reject_restored_project"); err != nil {
		t.Fatal(err)
	}

	result := decodeWorkshopResponse[workshop.Metadata](t, apply(saved, second.Confirmation), http.StatusOK)
	if result.ID != original.ID || result.Generation != original.Generation+1 || result.Revision != second.Workshop.Revision+1 {
		t.Fatalf("unexpected replacement metadata: %+v", result)
	}
	oldScope := browser
	assertAPIError(t, oldScope.request(t, http.MethodGet, "/api/components", nil, ""), http.StatusConflict, "workshop_changed")
	browser.scope = result.Scope()
	assertAPIError(t, apply(saved, second.Confirmation), http.StatusConflict, "workshop_changed")
	var projectID, componentID uuid.UUID
	var componentCount int
	err = pool.QueryRow(ctx, "select project_id, component_id, (select count(*) from components) from project_parts").Scan(&projectID, &componentID, &componentCount)
	if err != nil || componentCount != 1 || projectID == originalProject || componentID == originalComponent {
		t.Fatalf("restored project=%s component=%s component count=%d, %v", projectID, componentID, componentCount, err)
	}
	projectPath := "/api/projects/" + projectID.String()
	project := decodeWorkshopResponse[projects.Project](t, browser.request(t, http.MethodGet, projectPath, nil, ""), http.StatusOK)
	if len(project.Files) != 1 || project.Files[0].Path != "src/resistor.h" || project.Files[0].Content != "// bench" {
		t.Fatalf("restored files: %+v", project.Files)
	}
	if len(project.Parts) != 1 {
		t.Fatalf("restored project parts: %+v", project.Parts)
	}
	part := project.Parts[0]
	takenFrom := []projects.TakenFrom{{Location: "Drawer A", Quantity: 2}, {Location: "Drawer B", Quantity: 1}}
	if part.ID == originalPart || part.ComponentID == nil || *part.ComponentID != componentID ||
		part.QuantityTaken != 3 || !slices.Equal(part.TakenFrom, takenFrom) {
		t.Fatalf("restored held stock: %+v", part)
	}
	componentPath := "/api/components/" + componentID.String()
	component := decodeWorkshopResponse[inventory.Component](t, browser.request(t, http.MethodGet, componentPath, nil, ""), http.StatusOK)
	available := []inventory.StockLine{{Location: "Drawer B", Quantity: 4}, {Location: "Drawer A", Quantity: 3}}
	if component.Quantity != 7 || !slices.Equal(component.Stock, available) {
		t.Fatalf("restored available stock = %d, %+v", component.Quantity, component.Stock)
	}
	returnParts := browser.request(t, http.MethodPost, projectPath+"/return-parts", fmt.Appendf(nil, `{"version":%d}`, project.Version), "")
	project = decodeWorkshopResponse[projects.Project](t, returnParts, http.StatusOK)
	component = decodeWorkshopResponse[inventory.Component](t, browser.request(t, http.MethodGet, componentPath, nil, ""), http.StatusOK)
	returned := []inventory.StockLine{{Location: "Drawer A", Quantity: 5}, {Location: "Drawer B", Quantity: 5}}
	if project.Parts[0].QuantityTaken != 0 || component.Quantity != 10 || !slices.Equal(component.Stock, returned) {
		t.Fatalf("return after restore: %d still held, %d available at %+v", project.Parts[0].QuantityTaken, component.Quantity, component.Stock)
	}
	var key string
	if err := pool.QueryRow(ctx, "select api_key from ai_providers where is_selected").Scan(&key); err != nil || key != "placeholder-fixture-key" {
		t.Fatalf("restore changed destination AI settings: %v", err)
	}
}
