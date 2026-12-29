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
	err = databaseTestPool.QueryRow(ctx, `
		select name, quantity, (select location from component_stock where component_id = components.id), notes
		from components where id = $1`, componentID).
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

	var notes, status string
	var hasDiagram, wiringFromDraft, codeFromDraft bool
	var partCount, fileCount int
	err = databaseTestPool.QueryRow(ctx, `
		select notes, status, diagram is not null, wiring_from_ai_draft, code_from_ai_draft,
		       (select count(*) from project_parts where project_id = projects.id),
		       (select count(*) from project_files where project_id = projects.id)
		from projects where id = $1`, projectID).
		Scan(&notes, &status, &hasDiagram, &wiringFromDraft, &codeFromDraft, &partCount, &fileCount)
	if err != nil || notes != "keep me" || status != "building" || hasDiagram || wiringFromDraft || codeFromDraft || partCount != 1 || fileCount != 0 {
		t.Fatalf("project after migration = %q %q %v %v %v parts=%d files=%d, %v", notes, status, hasDiagram, wiringFromDraft, codeFromDraft, partCount, fileCount, err)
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

func TestMigrate_ProjectFilesCarryExistingCodeAcross(t *testing.T) {
	ctx := context.Background()
	databasetest.Truncate(t, databaseTestPool)
	if err := database.MigrateDownTo(ctx, databaseTestPool, 8); err != nil {
		t.Fatalf("roll back to the schema with one code file for each project: %v", err)
	}
	t.Cleanup(func() {
		if err := database.Migrate(ctx, databaseTestPool); err != nil {
			t.Errorf("restore schema: %v", err)
		}
	})
	var withCodeID, withoutCodeID string
	err := databaseTestPool.QueryRow(ctx, "insert into projects (title, code, code_filename, code_from_ai_draft) values ('Blink', 'void setup() {}', 'blink.ino', true) returning id::text").Scan(&withCodeID)
	if err != nil {
		t.Fatalf("insert project with code before the migration: %v", err)
	}
	if err := databaseTestPool.QueryRow(ctx, "insert into projects (title, code_filename) values ('Empty', 'later.ino') returning id::text").Scan(&withoutCodeID); err != nil {
		t.Fatalf("insert project without code before the migration: %v", err)
	}

	if err := database.Migrate(ctx, databaseTestPool); err != nil {
		t.Fatalf("Migrate() over existing code error = %v", err)
	}

	var path, content string
	var isMain, fromDraft bool
	var fileCount, emptyProjectFileCount, oldColumnCount int
	err = databaseTestPool.QueryRow(ctx, `
		select min(path), min(content), bool_and(is_main), count(*),
		       (select code_from_ai_draft from projects where id = $1),
		       (select count(*) from project_files where project_id = $2),
		       (select count(*) from information_schema.columns where table_name = 'projects' and column_name in ('code', 'code_filename'))
		from project_files where project_id = $1`, withCodeID, withoutCodeID).
		Scan(&path, &content, &isMain, &fileCount, &fromDraft, &emptyProjectFileCount, &oldColumnCount)
	if err != nil || path != "blink.ino" || content != "void setup() {}" || !isMain || fileCount != 1 || !fromDraft || emptyProjectFileCount != 0 || oldColumnCount != 0 {
		t.Fatalf("after migration: file %q %q main=%v count=%d fromDraft=%v, empty project files=%d, old columns=%d, %v",
			path, content, isMain, fileCount, fromDraft, emptyProjectFileCount, oldColumnCount, err)
	}

	const checkViolation, uniqueViolation = "23514", "23505"
	for _, testCase := range []struct {
		name      string
		statement string
		wantCode  string
	}{
		{"path that climbs out", "insert into project_files (project_id, path) values ($1, '../x')", checkViolation},
		{"empty path", "insert into project_files (project_id, path) values ($1, '')", checkViolation},
		{"five folders deep", "insert into project_files (project_id, path) values ($1, 'a/b/c/d/e.h')", checkViolation},
		{"same path in another case", "insert into project_files (project_id, path) values ($1, 'Blink.INO')", uniqueViolation},
		{"second main file", "insert into project_files (project_id, path, is_main) values ($1, 'other.ino', true)", uniqueViolation},
		{"main file in a folder", "insert into project_files (project_id, path, is_main) values ($1, 'src/a.ino', true)", checkViolation},
		{"oversized content", "insert into project_files (project_id, path, content) values ($1, 'big.h', repeat('x', 204801))", checkViolation},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			_, err := databaseTestPool.Exec(ctx, testCase.statement, withCodeID)
			var postgresError *pgconn.PgError
			if !errors.As(err, &postgresError) || postgresError.Code != testCase.wantCode {
				t.Fatalf("error = %v, want code %s", err, testCase.wantCode)
			}
		})
	}
	if _, err := databaseTestPool.Exec(ctx, "insert into project_files (project_id, path, content) values ($1, 'src/a/b/motor.h', 'x')", withCodeID); err != nil {
		t.Fatalf("valid nested file rejected: %v", err)
	}

	if err := database.MigrateDownTo(ctx, databaseTestPool, 8); err != nil {
		t.Fatalf("roll back over project files: %v", err)
	}
	var code, filename, emptyCode, emptyFilename string
	err = databaseTestPool.QueryRow(ctx, `
		select with_code.code, with_code.code_filename, without_code.code, without_code.code_filename
		from projects with_code, projects without_code
		where with_code.id = $1 and without_code.id = $2`, withCodeID, withoutCodeID).
		Scan(&code, &filename, &emptyCode, &emptyFilename)
	if err != nil || code != "void setup() {}" || filename != "blink.ino" || emptyCode != "" || emptyFilename != "sketch.ino" {
		t.Fatalf("after rolling back: %q %q, empty project %q %q, %v", code, filename, emptyCode, emptyFilename, err)
	}
}

func TestMigrate_ComponentsThatShareANameBecomeOneWithStockInEachPlace(t *testing.T) {
	ctx := context.Background()
	databasetest.Truncate(t, databaseTestPool)
	if err := database.MigrateDownTo(ctx, databaseTestPool, 7); err != nil {
		t.Fatalf("roll back to the schema with one location for each component: %v", err)
	}
	t.Cleanup(func() {
		if err := database.Migrate(ctx, databaseTestPool); err != nil {
			t.Errorf("restore schema: %v", err)
		}
	})
	var mainBinID, shieldKitID, buzzerID, emptyDrawerID, firstPartID string
	err := databaseTestPool.QueryRow(ctx, `
		with inserted as (
			insert into components (name, category, part_number, quantity, location, specs, notes, created_at)
			values ('Arduino UNO R3', 'microcontroller', '', 1, 'Main Bin', '{"voltage":"5V"}', '', now() - interval '3 days'),
			       ('arduino uno r3', 'module', 'A000066', 2, 'Shield Kit', '{"voltage":"7V","pins":14}', 'clone', now() - interval '2 days'),
			       ('Arduino UNO R3', 'microcontroller', 'OTHER', 4, 'Main Bin', '{}', 'newest', now() - interval '1 day'),
			       ('Buzzer', 'actuator', '', 3, '', '{}', '', now()),
			       ('Servo', 'actuator', '', 0, 'Drawer', '{}', '', now() - interval '1 day'),
			       ('servo', 'actuator', '', 0, 'Shelf', '{}', '', now())
			returning id::text, name, location, quantity
		)
		select (select id from inserted where name = 'Arduino UNO R3' and quantity = 1),
		       (select id from inserted where location = 'Shield Kit'),
		       (select id from inserted where name = 'Buzzer'),
		       (select id from inserted where location = 'Drawer')
	`).Scan(&mainBinID, &shieldKitID, &buzzerID, &emptyDrawerID)
	if err != nil {
		t.Fatalf("insert components before the migration: %v", err)
	}
	_, err = databaseTestPool.Exec(ctx, `
		insert into component_drawings (component_id, title, source, svg, width, height, pins)
		values ($1, 'Clone drawing', 'upload', '<svg/>', 10, 10, '[{"name":"GND","x":1,"y":1}]')`, shieldKitID)
	if err != nil {
		t.Fatalf("insert drawing before the migration: %v", err)
	}
	var projectID, otherProjectID string
	if err := databaseTestPool.QueryRow(ctx, "insert into projects (title) values ('Robot') returning id::text").Scan(&projectID); err != nil {
		t.Fatalf("insert project: %v", err)
	}
	if err := databaseTestPool.QueryRow(ctx, "insert into projects (title) values ('Clock') returning id::text").Scan(&otherProjectID); err != nil {
		t.Fatalf("insert second project: %v", err)
	}
	err = databaseTestPool.QueryRow(ctx, `
		with inserted as (
			insert into project_parts (project_id, component_id, name, quantity_needed, quantity_taken, created_at)
			values ($1, $3, 'Arduino UNO R3', 2, 1, now() - interval '1 hour'),
			       ($1, $4, 'arduino uno r3', 3, 2, now()),
			       ($1, $5, 'Buzzer', 1, 0, now()),
			       ($2, $4, 'arduino uno r3', 1, 0, now())
			returning id::text, project_id, component_id
		)
		select id from inserted where project_id = $1::uuid and component_id = $3::uuid
	`, projectID, otherProjectID, mainBinID, shieldKitID, buzzerID).Scan(&firstPartID)
	if err != nil {
		t.Fatalf("insert project parts before the migration: %v", err)
	}

	if err := database.Migrate(ctx, databaseTestPool); err != nil {
		t.Fatalf("Migrate() over components that share a name error = %v", err)
	}

	var names, stock, drawingTitle, specs, category, partNumber, notes string
	var quantity int
	err = databaseTestPool.QueryRow(ctx, `
		select (select string_agg(name, ', ' order by name) from components),
		       (select string_agg(location || '=' || quantity, ', ' order by location) from component_stock where component_id = components.id),
		       (select title from component_drawings where component_id = components.id),
		       specs::text, category, part_number, notes, quantity
		from components where id = $1`, mainBinID).
		Scan(&names, &stock, &drawingTitle, &specs, &category, &partNumber, &notes, &quantity)
	if err != nil {
		t.Fatalf("read the kept component: %v", err)
	}
	if names != "Arduino UNO R3, Buzzer, Servo" {
		t.Errorf("components after migration = %q, want one of each name", names)
	}
	if stock != "Main Bin=5, Shield Kit=2" || quantity != 7 {
		t.Errorf("kept component stock = %q, quantity %d; want Main Bin=5, Shield Kit=2 and 7", stock, quantity)
	}
	if category != "microcontroller" || partNumber != "A000066" || notes != "clone" || drawingTitle != "Clone drawing" {
		t.Errorf("kept component = %q %q %q drawing %q; want the oldest's own fields, filled from the next oldest", category, partNumber, notes, drawingTitle)
	}
	if specs != `{"pins": 14, "voltage": "5V"}` {
		t.Errorf("kept component specs = %s, want the oldest's voltage and the clone's pins", specs)
	}

	var emptyStock string
	err = databaseTestPool.QueryRow(ctx, "select string_agg(location || '=' || quantity, ', ') from component_stock where component_id = $1", emptyDrawerID).Scan(&emptyStock)
	if err != nil || emptyStock != "Drawer=0" {
		t.Errorf("stock of merged components with nothing in stock = %q, %v; want one empty place", emptyStock, err)
	}

	var partLines, sources string
	err = databaseTestPool.QueryRow(ctx, `
		select (select string_agg(coalesce(component_id::text, 'none') || ' needs ' || quantity_needed || ' holds ' || quantity_taken, ', ' order by quantity_needed desc)
		        from project_parts where project_id = $1),
		       (select string_agg(location || '=' || quantity, ', ' order by location) from project_part_sources where project_part_id = $2)`,
		projectID, firstPartID).Scan(&partLines, &sources)
	if err != nil {
		t.Fatalf("read project parts after the migration: %v", err)
	}
	if want := mainBinID + " needs 5 holds 3, " + buzzerID + " needs 1 holds 0"; partLines != want {
		t.Errorf("project lines = %q, want %q", partLines, want)
	}
	if sources != "Main Bin=1, Shield Kit=2" {
		t.Errorf("where held parts came from = %q, want Main Bin=1, Shield Kit=2", sources)
	}
	var otherProjectComponentID string
	if err := databaseTestPool.QueryRow(ctx, "select component_id::text from project_parts where project_id = $1", otherProjectID).Scan(&otherProjectComponentID); err != nil || otherProjectComponentID != mainBinID {
		t.Errorf("second project's component = %q, %v; want the kept component %s", otherProjectComponentID, err, mainBinID)
	}

	const checkViolation, uniqueViolation = "23514", "23505"
	for _, testCase := range []struct {
		name      string
		statement string
		arguments []any
		wantCode  string
	}{
		{"a name that differs only in case", "insert into components (name, category) values ('BUZZER', 'actuator')", nil, uniqueViolation},
		{"the same place twice", "insert into component_stock (component_id, location, quantity) values ($1, 'Main Bin', 1)", []any{mainBinID}, uniqueViolation},
		{"a negative count in a place", "update component_stock set quantity = -1 where component_id = $1", []any{buzzerID}, checkViolation},
		{"a source with nothing taken", "insert into project_part_sources (project_part_id, location, quantity) values ($1, 'Desk', 0)", []any{firstPartID}, checkViolation},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			_, err := databaseTestPool.Exec(ctx, testCase.statement, testCase.arguments...)
			var postgresError *pgconn.PgError
			if !errors.As(err, &postgresError) || postgresError.Code != testCase.wantCode {
				t.Fatalf("error = %v, want code %s", err, testCase.wantCode)
			}
		})
	}

	if _, err := databaseTestPool.Exec(ctx, "update component_stock set quantity = 9 where component_id = $1", buzzerID); err != nil {
		t.Fatalf("change a place's count: %v", err)
	}
	if err := databaseTestPool.QueryRow(ctx, "select quantity from components where id = $1", buzzerID).Scan(&quantity); err != nil || quantity != 9 {
		t.Errorf("component quantity after its place changed = %d, %v; want 9", quantity, err)
	}
}
