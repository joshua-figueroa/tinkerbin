package httpapi

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"log/slog"
	"maps"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database/databasetest"
	"github.com/joshua-figueroa/tinkerbin/internal/workshop"
)

const purgeWorkshops = "select purged from public.tinkerbin_purge()"

var workshopOwnedTables = []string{"components", "component_stock", "component_drawings", "projects", "project_files",
	"project_parts", "project_part_sources", "idea_generations", "workshop_sessions", "workshop_dirty_roots", "workshop_content_usage"}

type trialFixture struct {
	id     uuid.UUID
	cookie string
}

func (trial trialFixture) session() workshop.Session { return workshop.PresentedSession(trial.cookie) }

// insertTrial writes one row to every table a workshop owns. The pool must bypass row security.
func insertTrial(t *testing.T, admin *pgxpool.Pool, lifetime time.Duration) trialFixture {
	t.Helper()
	var raw [32]byte
	_, _ = rand.Read(raw[:])
	trial := trialFixture{cookie: base64.RawURLEncoding.EncodeToString(raw[:])}
	err := admin.QueryRow(t.Context(), `
		with trial as (
			insert into workshops (kind, expires_at) values ('trial', clock_timestamp() + $1 * interval '1 millisecond') returning id
		), signed_in as (
			insert into workshop_sessions (digest, workshop_id) select sha256(convert_to($2, 'UTF8')), id from trial
		) select id from trial`, lifetime.Milliseconds(), trial.cookie).Scan(&trial.id)
	if err != nil {
		t.Fatalf("insert trial: %v", err)
	}
	insertWorkshopContent(t, admin, trial.id)
	return trial
}

func insertWorkshopContent(t *testing.T, admin *pgxpool.Pool, id uuid.UUID) {
	t.Helper()
	_, err := admin.Exec(t.Context(), `
		with part as (
			insert into components (name, category, workshop_id) values ('Servo', 'actuator', $1) returning id
		), stock as (
			insert into component_stock (component_id, location, quantity, workshop_id) select id, 'Drawer A', 3, $1 from part
		), drawing as (
			insert into component_drawings (component_id, title, source, svg, width, height, pins, workshop_id)
			select id, 'Servo', 'upload', '<svg/>', 10, 10, '[{"name":"GND","x":1,"y":1}]', $1 from part
		), project as (
			insert into projects (title, workshop_id) values ('Robot', $1) returning id
		), file as (
			insert into project_files (project_id, path, content, workshop_id) select id, 'robot.ino', '// robot', $1 from project
		), needed as (
			insert into project_parts (project_id, component_id, name, quantity_needed, quantity_taken, workshop_id)
			select project.id, part.id, 'Servo', 2, 1, $1 from project, part returning id
		), source as (
			insert into project_part_sources (project_part_id, location, quantity, workshop_id) select id, 'Drawer A', 1, $1 from needed
		), idea as (
			insert into idea_generations (ideas, inventory_limited, workshop_id) values ('[]', false, $1)
		), dirty as (
			insert into workshop_dirty_roots (workshop_id, collection, entity_id) select $1, 'components', id from part
		) insert into workshop_content_usage (workshop_id, collection, entity_id, encoded_bytes) select $1, 'components', id, 10 from part`, id)
	if err != nil {
		t.Fatalf("insert workshop content: %v", err)
	}
}

func workshopRows(t *testing.T, admin *pgxpool.Pool, id uuid.UUID) map[string]int {
	t.Helper()
	rows := map[string]int{}
	for _, table := range workshopOwnedTables {
		var count int
		if err := admin.QueryRow(t.Context(), "select count(*) from "+table+" where workshop_id = $1", id).Scan(&count); err != nil {
			t.Fatalf("count %s: %v", table, err)
		}
		if count > 0 {
			rows[table] = count
		}
	}
	return rows
}

func workshopExists(t *testing.T, admin *pgxpool.Pool, id uuid.UUID) bool {
	t.Helper()
	var exists bool
	if err := admin.QueryRow(t.Context(), "select exists (select from workshops where id = $1)", id).Scan(&exists); err != nil {
		t.Fatalf("look up workshop: %v", err)
	}
	return exists
}

func purge(t *testing.T, pool *pgxpool.Pool) int {
	t.Helper()
	var purged int
	if err := pool.QueryRow(t.Context(), purgeWorkshops).Scan(&purged); err != nil {
		t.Fatalf("purge expired workshops: %v", err)
	}
	return purged
}

func eventually(t *testing.T, what string, condition func() bool) {
	t.Helper()
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		if condition() {
			return
		}
	}
	t.Fatalf("timed out waiting for %s", what)
}

func startExpirer(t *testing.T, pool *pgxpool.Pool, interval time.Duration) (stop func()) {
	t.Helper()
	ctx, cancel := context.WithCancel(t.Context())
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		workshop.Expirer{Pool: pool, Interval: interval}.Run(ctx)
	}()
	stop = func() {
		cancel()
		select {
		case <-stopped:
		case <-time.After(5 * time.Second):
			t.Error("the expiry worker did not stop when it was cancelled")
		}
	}
	t.Cleanup(stop)
	return stop
}

func assertPermissionDenied(t *testing.T, pool *pgxpool.Pool, query string) {
	t.Helper()
	_, err := pool.Exec(t.Context(), query)
	var pgError *pgconn.PgError
	if !errors.As(err, &pgError) || pgError.Code != "42501" {
		t.Errorf("%s returned %v, want SQLSTATE 42501", query, err)
	}
}

type lockedBuffer struct {
	mutex  sync.Mutex
	buffer bytes.Buffer
}

func (b *lockedBuffer) Write(line []byte) (int, error) {
	b.mutex.Lock()
	defer b.mutex.Unlock()
	return b.buffer.Write(line)
}

func (b *lockedBuffer) String() string {
	b.mutex.Lock()
	defer b.mutex.Unlock()
	return b.buffer.String()
}

func TestHostedWorkshopExpiry(t *testing.T) {
	admin, runtime, cleanup := hostedWorkshopDatabases(t)
	store := workshop.Store{Pool: runtime, Hosted: true}

	t.Run("removes everything an expired workshop owns and nothing else", func(t *testing.T) {
		expired, active := insertTrial(t, admin, -time.Second), insertTrial(t, admin, time.Hour)
		before := workshopRows(t, admin, active.id)
		if len(before) != len(workshopOwnedTables) {
			t.Fatalf("fixture filled %d of %d tables", len(before), len(workshopOwnedTables))
		}
		stop := startExpirer(t, runtime, time.Hour)
		eventually(t, "the expired workshop to be removed", func() bool { return !workshopExists(t, admin, expired.id) })
		stop()
		if left := workshopRows(t, admin, expired.id); len(left) != 0 {
			t.Errorf("expired workshop left rows behind: %v", left)
		}
		if after := workshopRows(t, admin, active.id); !workshopExists(t, admin, active.id) || !maps.Equal(before, after) {
			t.Errorf("active workshop changed from %v to %v", before, after)
		}
	})

	t.Run("a renewal in progress beats the purge", func(t *testing.T) {
		trial := insertTrial(t, admin, 500*time.Millisecond)
		renewal, err := runtime.Begin(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = renewal.Rollback(context.WithoutCancel(t.Context())) }()
		var renewed int
		if err := renewal.QueryRow(t.Context(), "select count(*) from public.tinkerbin_visit(sha256(convert_to($1, 'UTF8')))", trial.cookie).
			Scan(&renewed); err != nil || renewed != 1 {
			t.Fatalf("renewed %d workshops, %v", renewed, err)
		}
		eventually(t, "the original deadline to pass", func() bool {
			var overdue bool
			err := admin.QueryRow(t.Context(), "select expires_at <= clock_timestamp() from workshops where id = $1", trial.id).Scan(&overdue)
			return err == nil && overdue
		})
		if purged := purge(t, cleanup); purged != 0 {
			t.Fatalf("purged %d workshops while the renewal held its lock", purged)
		}
		if err := renewal.Commit(t.Context()); err != nil {
			t.Fatal(err)
		}
		if purged := purge(t, cleanup); purged != 0 || len(workshopRows(t, admin, trial.id)) != len(workshopOwnedTables) {
			t.Fatalf("renewed workshop lost data, purged %d", purged)
		}
	})

	t.Run("an expired workshop cannot be renewed", func(t *testing.T) {
		trial := insertTrial(t, admin, -time.Second)
		scope := workshop.Metadata{Active: true, ID: trial.id}.Scope()
		if _, err := store.Visit(t.Context(), trial.session(), scope); !errors.Is(err, workshop.ErrUnavailable) {
			t.Fatalf("renewing an expired workshop returned %v", err)
		}
		if purged := purge(t, runtime); purged != 1 {
			t.Fatalf("purged %d workshops, want 1", purged)
		}
	})

	t.Run("overlapping purges remove each workshop once", func(t *testing.T) {
		const expired = 120
		if _, err := admin.Exec(t.Context(), `insert into workshops (kind, expires_at)
			select 'trial', now() - interval '1 minute' from generate_series(1, $1::int)`, expired); err != nil {
			t.Fatal(err)
		}
		pools := []*pgxpool.Pool{runtime, cleanup, runtime, cleanup}
		removed, failures := make([]int, len(pools)), make([]error, len(pools))
		var running sync.WaitGroup
		for worker, pool := range pools {
			running.Go(func() {
				for range expired {
					var purged int
					if failures[worker] = pool.QueryRow(t.Context(), purgeWorkshops).Scan(&purged); failures[worker] != nil {
						return
					}
					removed[worker] += purged
					if purged == 0 {
						return
					}
				}
			})
		}
		running.Wait()
		if err := errors.Join(failures...); err != nil {
			t.Fatal(err)
		}
		// A worker stops when the others hold every remaining row, so one last pass picks up stragglers.
		total := purge(t, runtime)
		for _, count := range removed {
			total += count
		}
		var left int
		if err := admin.QueryRow(t.Context(), "select count(*) from workshops where expires_at <= now()").Scan(&left); err != nil || left != 0 || total != expired {
			t.Fatalf("removed %d of %d with %d left, %v", total, expired, left, err)
		}
	})

	t.Run("a failing sweep recovers without affecting requests", func(t *testing.T) {
		logs := &lockedBuffer{}
		previous := slog.Default()
		slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
		defer slog.SetDefault(previous)
		trial := insertTrial(t, admin, -time.Second)
		browser := workshopBrowser{router: workshopTestRouter(t, store)}

		if _, err := admin.Exec(t.Context(), "revoke execute on function public.tinkerbin_purge() from tinkerbin_host_runtime"); err != nil {
			t.Fatal(err)
		}
		stop := startExpirer(t, runtime, 20*time.Millisecond)
		eventually(t, "a failed sweep", func() bool { return strings.Contains(logs.String(), "SQLSTATE 42501") })
		if w := browser.request(t, http.MethodGet, "/api/workshop", nil, ""); w.Code != http.StatusOK {
			t.Errorf("request during failing sweeps returned %d", w.Code)
		}
		if _, err := admin.Exec(t.Context(), `grant execute on function public.tinkerbin_purge() to tinkerbin_host_runtime;
			select pg_terminate_backend(pid) from pg_stat_activity where usename = 'tinkerbin_host_runtime'`); err != nil {
			t.Fatal(err)
		}
		eventually(t, "the worker to recover", func() bool { return !workshopExists(t, admin, trial.id) })
		stop()
		for _, private := range []string{"fixture-runtime", trial.id.String(), trial.cookie, "Servo"} {
			if strings.Contains(logs.String(), private) {
				t.Errorf("expiry logs contain %q", private)
			}
		}
	})

	t.Run("restricted logins reach nothing beyond the purge", func(t *testing.T) {
		trial := insertTrial(t, admin, -time.Second)
		for _, table := range append([]string{"workshops", "workshop_installation"}, workshopOwnedTables...) {
			assertPermissionDenied(t, cleanup, "select from public."+table)
			assertPermissionDenied(t, cleanup, "delete from public."+table)
		}
		for _, table := range []string{"workshops", "workshop_sessions"} {
			assertPermissionDenied(t, runtime, "select from public."+table)
			assertPermissionDenied(t, runtime, "delete from public."+table)
		}
		var visible int
		if err := runtime.QueryRow(t.Context(), "select count(*) from components").Scan(&visible); err != nil || visible != 0 {
			t.Errorf("unscoped runtime login sees %d components, %v", visible, err)
		}
		if purge(t, runtime) != 1 || workshopExists(t, admin, trial.id) {
			t.Error("the runtime login did not remove the expired workshop")
		}
	})

	t.Run("a future permanent workshop never expires", func(t *testing.T) {
		tx, err := admin.Begin(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(context.WithoutCancel(t.Context())) }()
		var survives bool
		if _, err := tx.Exec(t.Context(), `alter table workshops drop constraint workshops_kind_check;
			insert into workshops (kind) values ('registered')`); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(t.Context(), purgeWorkshops); err != nil {
			t.Fatal(err)
		}
		if err := tx.QueryRow(t.Context(), "select exists (select from workshops where kind = 'registered')").Scan(&survives); err != nil || !survives {
			t.Fatalf("permanent workshop survives = %v, %v", survives, err)
		}
	})
}

func TestSelfHostedWorkshopNeverExpires(t *testing.T) {
	pool := databasetest.Start(t)
	var id uuid.UUID
	if err := pool.QueryRow(t.Context(), "select permanent_id from workshop_installation").Scan(&id); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(t.Context(), "insert into components (name, category) values ('Servo', 'actuator')"); err != nil {
		t.Fatal(err)
	}
	if purged := purge(t, pool); purged != 0 || !workshopExists(t, pool, id) || workshopRows(t, pool, id)["components"] != 1 {
		t.Fatalf("purge touched the self-hosted workshop, purged %d", purged)
	}
	if _, err := pool.Exec(t.Context(), "update workshops set expires_at = now() - interval '1 day'"); err == nil {
		t.Fatal("a self-hosted workshop accepted an expiry date")
	}
}
