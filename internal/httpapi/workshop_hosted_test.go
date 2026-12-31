package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
	"github.com/joshua-figueroa/tinkerbin/internal/database/databasetest"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
	"github.com/joshua-figueroa/tinkerbin/internal/workshop"
)

func hostedWorkshopDatabases(t *testing.T) (admin, runtime, cleanup *pgxpool.Pool) {
	t.Helper()
	ctx := t.Context()
	cluster := databasetest.Start(t)
	conn := cluster.Config().ConnConfig
	const name = "hosted_workshop_http_test"
	if _, err := cluster.Exec(ctx, "create database "+name); err != nil {
		t.Fatalf("create hosted database in the isolated test cluster: %v", err)
	}
	command := exec.CommandContext(ctx, "sh", "../../deploy/hosted/init-postgres.sh")
	for _, entry := range os.Environ() {
		if !strings.HasPrefix(entry, "PG") {
			command.Env = append(command.Env, entry)
		}
	}
	command.Env = append(command.Env,
		"PGPASSWORD="+conn.Password,
		"PGHOST="+conn.Host, "PGPORT="+strconv.Itoa(int(conn.Port)), "POSTGRES_USER="+conn.User, "POSTGRES_DB="+name,
		"TINKERBIN_MIGRATOR_PASSWORD=fixture-migrator", "TINKERBIN_RUNTIME_PASSWORD=fixture-runtime",
		"TINKERBIN_CLEANUP_PASSWORD=fixture-cleanup",
	)
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("provision isolated hosted database: %v\n%s", err, output)
	}

	databaseURL := func(user string) string {
		options := url.Values{"host": {conn.Host}, "port": {strconv.Itoa(int(conn.Port))}, "sslmode": {"disable"}}
		password := conn.Password
		if user != conn.User {
			password = "fixture-" + strings.TrimPrefix(user, "tinkerbin_host_")
		}
		return (&url.URL{Scheme: "postgres", User: url.UserPassword(user, password), Path: "/" + name, RawQuery: options.Encode()}).String()
	}
	admin, err := database.Open(ctx, databaseURL(conn.User))
	if err != nil {
		t.Fatalf("open isolated hosted database as fixture administrator: %v", err)
	}
	t.Cleanup(admin.Close)
	migrator, err := database.OpenHosted(ctx, databaseURL("tinkerbin_host_migrator"), "migrate")
	if err != nil {
		t.Fatalf("open hosted migrator: %v", err)
	}
	defer migrator.Close()
	if err := database.MigrateHosted(ctx, migrator); err != nil {
		t.Fatalf("migrate isolated hosted database: %v", err)
	}

	openRestricted := func(role, purpose string, expiry bool) *pgxpool.Pool {
		pool, err := database.OpenHosted(ctx, databaseURL(role), purpose)
		if err != nil {
			t.Fatalf("open hosted %s role: %v", purpose, err)
		}
		t.Cleanup(pool.Close)
		if err := database.VerifyHosted(ctx, pool, expiry); err != nil {
			t.Fatalf("verify hosted %s role: %v", purpose, err)
		}
		return pool
	}
	return admin, openRestricted("tinkerbin_host_runtime", "serve", false),
		openRestricted("tinkerbin_host_cleanup", "cleanup", true)
}

func TestHostedWorkshopTransferIsolatesSessionsAndConsumesFreshConfirmation(t *testing.T) {
	ctx := t.Context()
	admin, runtime, cleanup := hostedWorkshopDatabases(t)
	store := workshop.Store{Pool: runtime, Hosted: true}
	anonymous := workshopBrowser{router: workshopTestRouter(t, store)}

	assertAPIError(t, anonymous.request(t, http.MethodGet, "/api/workshop/export", nil, ""), http.StatusUnauthorized, "workshop_unavailable")
	start := anonymous.request(t, http.MethodPost, "/api/workshop/start", nil, "")
	first := decodeWorkshopResponse[workshop.Metadata](t, start, http.StatusOK)
	cookies := start.Result().Cookies()
	if !first.Active || !first.Samples || first.ExpiresAt == nil || len(cookies) != 1 ||
		cookies[0].Name != sessionCookie || !cookies[0].Secure || !cookies[0].HttpOnly || cookies[0].Path != "/" {
		t.Fatal("starting a trial did not return sample metadata and a secure session cookie")
	}
	if !strings.Contains(start.Body.String(), `"ai_providers":[{"id":"anthropic","models":["claude-haiku-5-5",`) {
		t.Fatalf("hosted metadata has no model choices: %s", start.Body.String())
	}
	source := workshopBrowser{router: anonymous.router, scope: first.Scope(), cookie: cookies[0]}
	created := decodeWorkshopResponse[inventory.Component](t,
		source.request(t, http.MethodPost, "/api/components",
			[]byte(`{"name":"Private source part","category":"sensor","stock":[{"location":"Source drawer","quantity":2}]}`), ""),
		http.StatusCreated)
	saved := source.export(t).Body.Bytes()

	w := anonymous.request(t, http.MethodPost, "/api/workshop/import/preview", saved, "")
	preview := decodeWorkshopResponse[filePreview](t, w, http.StatusOK)
	if preview.Workshop.Active || preview.Confirmation == "" || preview.Summary == nil ||
		preview.Summary.Components != 25 || preview.Summary.Projects != 2 || preview.Summary.Drawings == 0 {
		t.Fatalf("unexpected fresh import preview: %+v", preview.Summary)
	}
	differentCookie := workshopBrowser{router: anonymous.router, cookie: &http.Cookie{Name: sessionCookie, Value: "expired-test-cookie"}}
	assertAPIError(t, differentCookie.request(t, http.MethodPost, "/api/workshop/import", saved, preview.Confirmation),
		http.StatusConflict, "workshop_changed")

	imported := anonymous.request(t, http.MethodPost, "/api/workshop/import", saved, preview.Confirmation)
	second := decodeWorkshopResponse[workshop.Metadata](t, imported, http.StatusOK)
	cookies = imported.Result().Cookies()
	if !second.Active || second.ID == first.ID || second.Samples || len(cookies) != 1 {
		t.Fatal("fresh import did not create a separate trial session")
	}
	target := workshopBrowser{router: anonymous.router, scope: second.Scope(), cookie: cookies[0]}
	assertAPIError(t, anonymous.request(t, http.MethodPost, "/api/workshop/import", saved, preview.Confirmation),
		http.StatusConflict, "workshop_changed")
	componentPath := "/api/components/" + created.ID.String()
	assertAPIError(t, target.request(t, http.MethodGet, componentPath, nil, ""), http.StatusNotFound, "not_found")
	assertAPIError(t, target.request(t, http.MethodDelete, componentPath, nil, ""), http.StatusNotFound, "not_found")
	_ = decodeWorkshopResponse[inventory.Component](t, source.request(t, http.MethodGet, componentPath, nil, ""), http.StatusOK)
	var visible int
	if err := runtime.QueryRow(ctx, "select count(*) from components").Scan(&visible); err != nil || visible != 0 {
		t.Fatalf("an unscoped runtime connection sees %d components, %v", visible, err)
	}

	_, err := store.Run(ctx, workshop.PresentedSession(target.cookie.Value), target.scope, true, func(ctx context.Context, tx pgx.Tx, _ workshop.Metadata) error {
		var projectID uuid.UUID
		if err := tx.QueryRow(ctx, "select id from projects where title = 'Blink an LED'").Scan(&projectID); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `insert into project_parts (project_id, component_id, name, quantity_needed)
			values ($1,$2,'Foreign part',1)`, projectID, created.ID)
		return err
	})
	var pgError *pgconn.PgError
	if !errors.As(err, &pgError) || pgError.Code != "23503" {
		t.Fatalf("cross-workshop component reference returned %v, want SQLSTATE 23503", err)
	}

	clearPreview := decodeWorkshopResponse[filePreview](t,
		source.request(t, http.MethodPost, "/api/workshop/clear/preview", nil, ""), http.StatusOK)
	cleared := decodeWorkshopResponse[workshop.Metadata](t,
		source.request(t, http.MethodPost, "/api/workshop/clear", nil, clearPreview.Confirmation), http.StatusOK)
	if cleared.ID != first.ID || cleared.Generation != first.Generation+1 || cleared.Samples {
		t.Fatalf("unexpected cleared workshop metadata: %+v", cleared)
	}
	source.scope = cleared.Scope()
	assertAPIError(t, source.request(t, http.MethodGet, componentPath, nil, ""), http.StatusNotFound, "not_found")
	var exported struct {
		Workshop struct {
			Components []inventory.Component
		}
	}
	if err := json.Unmarshal(target.export(t).Body.Bytes(), &exported); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, entry := range exported.Workshop.Components {
		if entry.Name == created.Name {
			found = entry.ID != created.ID && entry.Quantity == created.Quantity
			break
		}
	}
	if !found {
		t.Fatal("clearing the source affected the separately imported trial")
	}

	// Expire the target with its sample project still present to exercise cascading cleanup.
	if _, err := admin.Exec(ctx, "update workshops set expires_at = now() - interval '1 second' where id = $1", second.ID); err != nil {
		t.Fatal(err)
	}
	assertAPIError(t, target.request(t, http.MethodGet, "/api/workshop/export", nil, ""),
		http.StatusUnauthorized, "workshop_unavailable")
	var purged int
	if err := cleanup.QueryRow(ctx, "select purged from public.tinkerbin_purge()").Scan(&purged); err != nil || purged != 1 {
		t.Fatalf("purge returned %d, %v", purged, err)
	}
	if err := admin.QueryRow(ctx, "select count(*) from project_parts where workshop_id = $1", second.ID).Scan(&visible); err != nil || visible != 0 {
		t.Fatalf("purged trial has %d remaining project parts, %v", visible, err)
	}
	final := decodeWorkshopResponse[workshop.Metadata](t, source.request(t, http.MethodGet, "/api/workshop", nil, ""), http.StatusOK)
	if !final.Active || final.ID != first.ID {
		t.Fatal("purging the expired trial affected the live session")
	}
}
