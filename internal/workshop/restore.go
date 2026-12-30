package workshop

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
)

type stageRow struct {
	id       uuid.UUID
	parent   int
	sequence uint32
	data     []byte
}

func (s *Stage) Apply(ctx context.Context, tx pgx.Tx, _ Metadata) error {
	staged, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = staged.Rollback() }()
	for _, kind := range []int{kindComponent, kindDrawing, kindProject, kindPart, kindGeneration} {
		rows, err := staged.QueryContext(ctx, "select new_id,parent_index,sequence,data from records where kind=? order by sequence", kind)
		if err != nil {
			return err
		}
		for rows.Next() {
			var row stageRow
			if err = rows.Scan(&row.id, &row.parent, &row.sequence, &row.data); err != nil {
				break
			}
			switch kind {
			case kindComponent:
				err = applyComponent(ctx, tx, staged, row)
			case kindDrawing:
				err = applyDrawing(ctx, tx, staged, row)
			case kindProject:
				err = applyProject(ctx, tx, staged, row)
			case kindPart:
				err = applyPart(ctx, tx, staged, row)
			case kindGeneration:
				err = applyGeneration(ctx, tx, staged, row)
			}
			if err != nil {
				break
			}
		}
		if err == nil {
			err = rows.Err()
		}
		_ = rows.Close()
		if err != nil {
			return fmt.Errorf("apply saved workshop record: %w", err)
		}
	}
	return nil
}

func lookup(ctx context.Context, staged *sql.Tx, kind int, old uuid.UUID) (uuid.UUID, error) {
	var current uuid.UUID
	err := staged.QueryRowContext(ctx, "select new_id from records where kind=? and old_id=?", kind, old.String()).Scan(&current)
	return current, err
}

func applyComponent(ctx context.Context, tx pgx.Tx, staged *sql.Tx, row stageRow) error {
	var c componentRecord
	if err := json.Unmarshal(row.data, &c); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `insert into public.components (id,name,category,manufacturer,part_number,specs,notes,created_at,updated_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, row.id, c.Name, c.Category, c.Manufacturer, c.PartNumber, c.Specs, c.Notes, c.CreatedAt, c.UpdatedAt)
	if err != nil {
		return err
	}
	err = applyLocations(ctx, tx, staged, row.sequence, func(batch *pgx.Batch, line stockRecord) {
		if line.CreatedAt.IsZero() {
			line.CreatedAt = c.CreatedAt
		}
		batch.Queue("insert into public.component_stock (component_id,location,quantity,created_at) values ($1,$2,$3,$4)",
			row.id, line.Location, line.Quantity, line.CreatedAt)
	})
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, "update public.components set updated_at=$2 where id=$1", row.id, c.UpdatedAt)
	return err
}

func applyDrawing(ctx context.Context, tx pgx.Tx, staged *sql.Tx, row stageRow) error {
	var d drawingRecord
	if err := json.Unmarshal(row.data, &d); err != nil {
		return err
	}
	component, err := lookup(ctx, staged, kindComponent, d.ComponentID)
	if err != nil {
		return err
	}
	pins, err := json.Marshal(d.Pins)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `insert into public.component_drawings (component_id,title,source,source_notes,svg,width,height,pins,created_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, component, d.Title, d.Source, d.SourceNotes, d.SVG, d.Width, d.Height, pins, d.CreatedAt)
	return err
}

func applyProject(ctx context.Context, tx pgx.Tx, staged *sql.Tx, row stageRow) error {
	var p projectRecord
	if err := json.Unmarshal(row.data, &p); err != nil {
		return err
	}
	var diagram *string
	if p.Diagram != nil {
		mapped, err := mapDiagram(*p.Diagram, func(old uuid.UUID) (uuid.UUID, error) {
			return lookup(ctx, staged, kindComponent, old)
		})
		if err != nil {
			return err
		}
		diagram = &mapped
	}
	_, err := tx.Exec(ctx, `insert into public.projects (id,title,description,difficulty,status,notes,diagram,wiring_from_ai_draft,
        code_from_ai_draft,created_at,updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, row.id, p.Title, p.Description, p.Difficulty,
		p.Status, p.Notes, diagram, p.WiringFromAI, p.CodeFromAI, p.CreatedAt, p.UpdatedAt)
	if err != nil {
		return err
	}
	batch := &pgx.Batch{}
	for _, file := range p.Code {
		batch.Queue("insert into public.project_files (project_id,path,content,is_main) values ($1,$2,$3,$4)", row.id, file.Path, file.Content, file.IsMain)
	}
	if batch.Len() == 0 {
		return nil
	}
	return tx.SendBatch(ctx, batch).Close()
}

func mapDiagram(diagram string, mapID func(uuid.UUID) (uuid.UUID, error)) (string, error) {
	var document map[string]json.RawMessage
	if err := json.Unmarshal([]byte(diagram), &document); err != nil {
		return "", invalid("diagram", "is not a JSON object")
	}
	var parts []map[string]json.RawMessage
	if err := json.Unmarshal(document["parts"], &parts); err != nil {
		return "", invalid("diagram", "contains invalid parts")
	}
	changed := false
	for _, part := range parts {
		if len(part["attrs"]) == 0 {
			continue
		}
		var attrs map[string]json.RawMessage
		if err := json.Unmarshal(part["attrs"], &attrs); err != nil {
			return "", invalid("diagram", "contains invalid part attributes")
		}
		raw, linked := attrs["component"]
		if !linked {
			continue
		}
		var old uuid.UUID
		if json.Unmarshal(raw, &old) != nil || old == uuid.Nil {
			return "", invalid("diagram", "has an invalid component reference")
		}
		if mapID == nil {
			continue
		}
		replacement, err := mapID(old)
		if errors.Is(err, sql.ErrNoRows) {
			delete(attrs, "component")
		} else if err != nil {
			return "", err
		} else {
			attrs["component"], err = json.Marshal(replacement)
			if err != nil {
				return "", err
			}
		}
		encoded, err := encodeDiagram(attrs)
		if err != nil {
			return "", err
		}
		part["attrs"] = encoded
		changed = true
	}
	if !changed {
		return diagram, nil
	}
	var err error
	document["parts"], err = encodeDiagram(parts)
	if err != nil {
		return "", err
	}
	encoded, err := encodeDiagram(document)
	return string(encoded), err
}

func encodeDiagram(value any) ([]byte, error) {
	var body bytes.Buffer
	encoder := json.NewEncoder(&body)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(value); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(body.Bytes(), []byte("\n")), nil
}

func applyPart(ctx context.Context, tx pgx.Tx, staged *sql.Tx, row stageRow) error {
	var p partRecord
	if err := json.Unmarshal(row.data, &p); err != nil {
		return err
	}
	var project uuid.UUID
	err := staged.QueryRowContext(ctx, "select new_id from records where kind=? and parent_index=?", kindProject, row.parent).Scan(&project)
	if err != nil {
		return err
	}
	var component *uuid.UUID
	if p.ComponentID != nil {
		mapped, err := lookup(ctx, staged, kindComponent, *p.ComponentID)
		if err != nil {
			return err
		}
		component = &mapped
	}
	_, err = tx.Exec(ctx, `insert into public.project_parts (id,project_id,component_id,name,quantity_needed,quantity_taken,created_at)
        values ($1,$2,$3,$4,$5,$6,$7)`, row.id, project, component, p.Name, p.QuantityNeeded, p.QuantityTaken, p.CreatedAt)
	if err != nil {
		return err
	}
	return applyLocations(ctx, tx, staged, row.sequence, func(batch *pgx.Batch, line stockRecord) {
		batch.Queue("insert into public.project_part_sources (project_part_id,location,quantity) values ($1,$2,$3)",
			row.id, line.Location, line.Quantity)
	})
}

func applyLocations(ctx context.Context, tx pgx.Tx, staged *sql.Tx, record uint32, queue func(*pgx.Batch, stockRecord)) error {
	rows, err := staged.QueryContext(ctx, "select location,quantity,created_at from stock_locations where record_number=? order by location", record)
	if err != nil {
		return err
	}
	defer func() { _ = rows.Close() }()
	batch := &pgx.Batch{}
	for rows.Next() {
		var line stockRecord
		var timestamp *string
		if err := rows.Scan(&line.Location, &line.Quantity, &timestamp); err != nil {
			return err
		}
		if timestamp != nil {
			line.CreatedAt, err = time.Parse(time.RFC3339Nano, *timestamp)
			if err != nil {
				return err
			}
		}
		queue(batch, line)
		if batch.Len() == 100 {
			if err := tx.SendBatch(ctx, batch).Close(); err != nil {
				return err
			}
			batch = &pgx.Batch{}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if batch.Len() > 0 {
		return tx.SendBatch(ctx, batch).Close()
	}
	return nil
}

func historicalID(ctx context.Context, staged *sql.Tx, old uuid.UUID) (uuid.UUID, error) {
	mapped, err := lookup(ctx, staged, kindComponent, old)
	if !errors.Is(err, sql.ErrNoRows) {
		return mapped, err
	}
	newID, err := uuid.NewRandom()
	if err != nil {
		return uuid.Nil, err
	}
	err = staged.QueryRowContext(ctx, `insert into ghosts values (?,?) on conflict(old_id) do update set old_id=excluded.old_id returning new_id`,
		old.String(), newID.String()).Scan(&mapped)
	return mapped, err
}

func applyGeneration(ctx context.Context, tx pgx.Tx, staged *sql.Tx, row stageRow) error {
	var g ideas.Generation
	if err := json.Unmarshal(row.data, &g); err != nil {
		return err
	}
	for i := range g.Ideas {
		idea := &g.Ideas[i]
		id, err := uuid.Parse(idea.ID)
		if err != nil {
			return err
		}
		mapped, err := lookup(ctx, staged, kindIdea, id)
		if err != nil {
			return err
		}
		idea.ID = mapped.String()
		for j := range idea.OwnedParts {
			part := &idea.OwnedParts[j]
			part.ComponentID, err = historicalID(ctx, staged, part.ComponentID)
			if err != nil {
				return err
			}
		}
	}
	data, err := json.Marshal(g.Ideas)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, "insert into public.idea_generations (id,created_at,inventory_limited,ideas) values ($1,$2,$3,$4)",
		row.id, g.CreatedAt, g.InventoryLimited, data)
	return err
}
