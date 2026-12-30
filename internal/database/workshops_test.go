package database_test

import (
	"strings"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/database"
)

func TestMigrate_WorkshopsPreserveExistingOwnershipAndData(t *testing.T) {
	ctx := t.Context()
	pool := startDatabaseAt(t, 10)
	_, err := pool.Exec(ctx, `
		insert into components (id, name, category) values ('00000000-0000-4000-8000-000000000001', 'Servo', 'actuator');
		insert into component_stock (component_id, location, quantity)
		select id, 'Drawer A', 3 from components union all select id, 'Drawer B', 4 from components;
		update components set updated_at = '2026-01-02T03:04:05Z';
		insert into component_drawings (component_id, title, source, svg, width, height, pins)
		select id, 'Servo drawing', 'upload', '<svg/>', 10, 10, '[{"name":"GND","x":1,"y":1}]' from components;
		insert into projects (id, title) values ('00000000-0000-4000-8000-000000000002', 'Robot');
		insert into project_parts (id, project_id, component_id, name, quantity_needed, quantity_taken)
		select '00000000-0000-4000-8000-000000000003', projects.id, components.id, 'Servo', 3, 2
		from projects cross join components;
		insert into project_part_sources (project_part_id, location, quantity) select id, 'Drawer A', 2 from project_parts;
		insert into project_files (project_id, path, content) select id, 'src/servo.h', '// robot' from projects;
		insert into idea_generations (id, ideas, inventory_limited)
		values ('00000000-0000-4000-8000-000000000004', '[{}]', false);
		insert into ai_providers (provider, api_key, model, is_selected)
		values ('openai', 'test-fixture-key', 'test-fixture-model', true);`)
	if err != nil {
		t.Fatalf("seed version 10: %v", err)
	}

	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatalf("upgrade version 10: %v", err)
	}
	if err := database.VerifySelfHosted(ctx, pool); err != nil {
		t.Fatalf("verify migrated installation: %v", err)
	}
	if err := database.MigrateHosted(ctx, pool); err == nil || !strings.Contains(err.Error(), "installation mode does not match") {
		t.Fatalf("hosted migration over the self-hosted installation returned %v", err)
	}
	if err := database.MigrateDownTo(ctx, pool, 10); err == nil || !strings.Contains(err.Error(), "restore a pre-upgrade") {
		t.Fatalf("Goose down from version 11 returned %v", err)
	}

	var available, held, sourceQuantity int
	var locations, sourceLocation, code, apiKey, aiModel, drawing string
	var ownershipPreserved, updatedAtPreserved, aiSelected bool
	err = pool.QueryRow(ctx, `
		select c.quantity, part.quantity_taken, source.quantity,
		       (select string_agg(s.location || '=' || s.quantity, ',' order by s.location)
		        from component_stock s where s.component_id = c.id),
		       source.location, file.content, ai.api_key, ai.model, drawing.title,
		       ws.kind = 'self_hosted' and c.workshop_id = ws.id and p.workshop_id = ws.id
		           and part.workshop_id = ws.id and source.workshop_id = ws.id and file.workshop_id = ws.id
		           and drawing.workshop_id = ws.id
		           and (select count(*) from component_stock where component_id = c.id and workshop_id = ws.id) = 2
		           and (select workshop_id from idea_generations where id = '00000000-0000-4000-8000-000000000004') = ws.id,
		       c.updated_at = '2026-01-02T03:04:05Z', ai.is_selected
		from components c
		join project_parts part on part.component_id = c.id
		join projects p on p.id = part.project_id
		join project_part_sources source on source.project_part_id = part.id
		join project_files file on file.project_id = p.id and file.path = 'src/servo.h'
		join component_drawings drawing on drawing.component_id = c.id
		join workshop_installation installation on installation.mode = 'self_hosted'
		join workshops ws on ws.id = installation.permanent_id
		join ai_providers ai on ai.provider = 'openai'
		where c.id = '00000000-0000-4000-8000-000000000001'
		  and p.id = '00000000-0000-4000-8000-000000000002'
		  and part.id = '00000000-0000-4000-8000-000000000003'`).
		Scan(&available, &held, &sourceQuantity, &locations, &sourceLocation, &code, &apiKey, &aiModel, &drawing,
			&ownershipPreserved, &updatedAtPreserved, &aiSelected)
	if err != nil {
		t.Fatalf("read migrated workshop: %v", err)
	}
	if !ownershipPreserved || !updatedAtPreserved {
		t.Errorf("workshop ownership preserved = %v, stock timestamp preserved = %v", ownershipPreserved, updatedAtPreserved)
	}
	if available != 7 || held != 2 || sourceQuantity != 2 || locations != "Drawer A=3,Drawer B=4" || sourceLocation != "Drawer A" {
		t.Errorf("stock after migration = %d available at %q, %d held with %d from %q", available, locations, held, sourceQuantity, sourceLocation)
	}
	if code != "// robot" || drawing != "Servo drawing" || apiKey != "test-fixture-key" || aiModel != "test-fixture-model" || !aiSelected {
		t.Error("code, drawing, or AI settings changed during migration")
	}
}

func TestMigrate_WorkshopsPreserveNamedEmptyLegacySketch(t *testing.T) {
	ctx := t.Context()
	pool := startDatabaseAt(t, 8)
	_, err := pool.Exec(ctx, `
		insert into projects (title, code, code_filename)
		values ('Named empty sketch', '', 'later.ino'), ('Default empty sketch', '', 'sketch.ino');`)
	if err != nil {
		t.Fatalf("seed legacy sketches: %v", err)
	}
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatalf("migrate legacy sketches: %v", err)
	}
	var path, content string
	var main bool
	var defaultFiles int
	err = pool.QueryRow(ctx, `
		select f.path, f.content, f.is_main,
		       (select count(*) from project_files join projects on projects.id = project_id where title = 'Default empty sketch')
		from project_files f join projects p on p.id = f.project_id where p.title = 'Named empty sketch'`).
		Scan(&path, &content, &main, &defaultFiles)
	if err != nil || path != "later.ino" || content != "" || !main || defaultFiles != 0 {
		t.Fatalf("migrated sketches = %q (%q, main=%v), %d files for default sketch, %v", path, content, main, defaultFiles, err)
	}
}
