package database_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
	"github.com/joshua-figueroa/tinkerbin/internal/database/databasetest"
)

var databaseTestPool *pgxpool.Pool

func TestMain(m *testing.M) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	pool, cleanup, err := databasetest.StartShared(ctx)
	cancel()
	if err != nil {
		fmt.Fprintf(os.Stderr, "start database test container: %v\n", err)
		os.Exit(1)
	}
	databaseTestPool = pool
	exitCode := m.Run()
	if err := cleanup(); err != nil {
		fmt.Fprintf(os.Stderr, "clean up database test container: %v\n", err)
		exitCode = 1
	}
	os.Exit(exitCode)
}

func TestMigrate_CreatesComponentsTable(t *testing.T) {
	databasetest.Truncate(t, databaseTestPool)
	if err := database.Migrate(context.Background(), databaseTestPool); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}
	var tableName string
	if err := databaseTestPool.QueryRow(context.Background(), "select to_regclass('public.components')::text").Scan(&tableName); err != nil {
		t.Fatalf("check components table: %v", err)
	}
	if tableName != "components" {
		t.Fatalf("components table = %q, want components", tableName)
	}
}

func TestMigrate_RejectsNegativeQuantity(t *testing.T) {
	databasetest.Truncate(t, databaseTestPool)
	_, err := databaseTestPool.Exec(context.Background(), `
		insert into components (name, category, quantity)
		values ('Invalid quantity', 'sensor', -1)
	`)
	var postgresError *pgconn.PgError
	if err == nil || !errors.As(err, &postgresError) || postgresError.Code != "23514" {
		t.Fatalf("insert with negative quantity error = %v, want check violation 23514", err)
	}
}

func TestMigrate_ProjectsApplyToADatabaseThatAlreadyHasComponents(t *testing.T) {
	ctx := context.Background()
	databasetest.Truncate(t, databaseTestPool)
	if err := database.MigrateDownTo(ctx, databaseTestPool, 1); err != nil {
		t.Fatalf("roll back to the components-only schema: %v", err)
	}
	t.Cleanup(func() {
		// Leave the full schema in place for the other tests whatever happens here.
		if err := database.Migrate(ctx, databaseTestPool); err != nil {
			t.Errorf("restore schema: %v", err)
		}
	})
	var componentID string
	err := databaseTestPool.QueryRow(ctx, `
		insert into components (name, category, quantity, location, specs, notes)
		values ('Arduino Uno', 'microcontroller', 3, 'Drawer 2', '{"voltage":"5V"}', 'tested')
		returning id::text
	`).Scan(&componentID)
	if err != nil {
		t.Fatalf("insert component before the projects migration: %v", err)
	}

	if err := database.Migrate(ctx, databaseTestPool); err != nil {
		t.Fatalf("Migrate() over existing components error = %v", err)
	}

	var name, location, notes string
	var quantity int
	err = databaseTestPool.QueryRow(ctx, "select name, quantity, location, notes from components where id = $1", componentID).
		Scan(&name, &quantity, &location, &notes)
	if err != nil || name != "Arduino Uno" || quantity != 3 || location != "Drawer 2" || notes != "tested" {
		t.Fatalf("component after migration = %q %d %q %q, %v", name, quantity, location, notes, err)
	}
	var projectID, partID string
	if err := databaseTestPool.QueryRow(ctx, "insert into projects (title) values ('Blink') returning id::text").Scan(&projectID); err != nil {
		t.Fatalf("insert project: %v", err)
	}
	err = databaseTestPool.QueryRow(ctx, `
		insert into project_parts (project_id, component_id, name, quantity_needed, quantity_taken)
		values ($1, $2, 'Arduino Uno', 2, 1) returning id::text
	`, projectID, componentID).Scan(&partID)
	if err != nil {
		t.Fatalf("insert project part for the existing component: %v", err)
	}

	const checkViolation, uniqueViolation = "23514", "23505"
	for _, testCase := range []struct {
		name      string
		statement string
		arguments []any
		wantCode  string
	}{
		{"status outside the list", "update projects set status = 'done' where id = $1", []any{projectID}, checkViolation},
		{"difficulty outside the list", "update projects set difficulty = 'expert' where id = $1", []any{projectID}, checkViolation},
		{"empty title", "update projects set title = '' where id = $1", []any{projectID}, checkViolation},
		{"version below one", "update projects set version = 0 where id = $1", []any{projectID}, checkViolation},
		{"holding more than needed", "update project_parts set quantity_taken = 3 where id = $1", []any{partID}, checkViolation},
		{"holding a negative amount", "update project_parts set quantity_taken = -1 where id = $1", []any{partID}, checkViolation},
		{"needing zero", "update project_parts set quantity_taken = 0, quantity_needed = 0 where id = $1", []any{partID}, checkViolation},
		{"a part to buy holding stock", "insert into project_parts (project_id, name, quantity_needed, quantity_taken) values ($1, 'Buzzer', 1, 1)", []any{projectID}, checkViolation},
		{"the same component twice", "insert into project_parts (project_id, component_id, name, quantity_needed) values ($1, $2, 'Again', 1)", []any{projectID, componentID}, uniqueViolation},
		{"deleting a component a project holds", "delete from components where id = $1", []any{componentID}, checkViolation},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			_, err := databaseTestPool.Exec(ctx, testCase.statement, testCase.arguments...)
			var postgresError *pgconn.PgError
			if !errors.As(err, &postgresError) || postgresError.Code != testCase.wantCode {
				t.Fatalf("error = %v, want code %s", err, testCase.wantCode)
			}
		})
	}
}

func TestMigrate_WiringAndCodeApplyToADatabaseThatAlreadyHasProjects(t *testing.T) {
	ctx := context.Background()
	databasetest.Truncate(t, databaseTestPool)
	if err := database.MigrateDownTo(ctx, databaseTestPool, 2); err != nil {
		t.Fatalf("roll back to the schema before wiring and code: %v", err)
	}
	t.Cleanup(func() {
		if err := database.Migrate(ctx, databaseTestPool); err != nil {
			t.Errorf("restore schema: %v", err)
		}
	})
	var projectID string
	err := databaseTestPool.QueryRow(ctx, "insert into projects (title, notes, status) values ('Blink', 'keep me', 'building') returning id::text").Scan(&projectID)
	if err != nil {
		t.Fatalf("insert project before the migration: %v", err)
	}
	if _, err := databaseTestPool.Exec(ctx, "insert into project_parts (project_id, name, quantity_needed) values ($1, 'Buzzer', 2)", projectID); err != nil {
		t.Fatalf("insert project part before the migration: %v", err)
	}

	if err := database.Migrate(ctx, databaseTestPool); err != nil {
		t.Fatalf("Migrate() over existing projects error = %v", err)
	}

	var notes, status, code, filename string
	var hasDiagram, wiringFromDraft, codeFromDraft bool
	var partCount int
	err = databaseTestPool.QueryRow(ctx, `
		select notes, status, code, code_filename, diagram is not null, wiring_from_ai_draft, code_from_ai_draft,
		       (select count(*) from project_parts where project_id = projects.id)
		from projects where id = $1`, projectID).
		Scan(&notes, &status, &code, &filename, &hasDiagram, &wiringFromDraft, &codeFromDraft, &partCount)
	if err != nil || notes != "keep me" || status != "building" || code != "" || filename != "sketch.ino" || hasDiagram || wiringFromDraft || codeFromDraft || partCount != 1 {
		t.Fatalf("project after migration = %q %q %q %q %v %v %v parts=%d, %v", notes, status, code, filename, hasDiagram, wiringFromDraft, codeFromDraft, partCount, err)
	}

	const checkViolation = "23514"
	for _, testCase := range []struct {
		name      string
		statement string
		arguments []any
		wantCode  string
	}{
		{"diagram that is a list", "update projects set diagram = '[]' where id = $1", []any{projectID}, checkViolation},
		{"diagram that is not JSON", "update projects set diagram = 'nope' where id = $1", []any{projectID}, "22P02"},
		{"oversized diagram", "update projects set diagram = json_build_object('author', repeat('a', 262144)) where id = $1", []any{projectID}, checkViolation},
		{"oversized code", "update projects set code = repeat('x', 204801) where id = $1", []any{projectID}, checkViolation},
		{"filename with a path", "update projects set code_filename = '../x' where id = $1", []any{projectID}, checkViolation},
		{"empty filename", "update projects set code_filename = '' where id = $1", []any{projectID}, checkViolation},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			_, err := databaseTestPool.Exec(ctx, testCase.statement, testCase.arguments...)
			var postgresError *pgconn.PgError
			if !errors.As(err, &postgresError) || postgresError.Code != testCase.wantCode {
				t.Fatalf("error = %v, want code %s", err, testCase.wantCode)
			}
		})
	}
	if _, err := databaseTestPool.Exec(ctx, `update projects set diagram = '{"version":1,"parts":[],"connections":[]}' where id = $1`, projectID); err != nil {
		t.Fatalf("valid diagram rejected: %v", err)
	}
}
