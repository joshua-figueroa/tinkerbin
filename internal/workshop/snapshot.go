package workshop

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const (
	Format   = "tinkerbin-workshop"
	MIMEType = "application/vnd.tinkerbin.workshop+json"
)

type collection struct {
	name       string
	key        string
	order      string
	selectRows string
	batch      int
}

var collections = []collection{
	{"components", "c.id", "c.created_at, c.id", `
        select c.id, json_build_object('id', c.id, 'name', c.name, 'category', c.category, 'manufacturer', c.manufacturer,
            'part_number', c.part_number, 'quantity', c.quantity, 'specs', c.specs, 'notes', c.notes,
            'created_at', c.created_at, 'updated_at', c.updated_at)
        from public.components c`, 32},
	{"drawings", "component_id", "component_id", `
        select component_id, json_build_object('component_id', component_id, 'title', title, 'source', source,
            'source_notes', source_notes, 'svg', replace(encode(svg, 'base64'), chr(10), ''),
            'width', width, 'height', height, 'pins', pins, 'created_at', created_at)
        from public.component_drawings`, 1},
	{"projects", "p.id", "p.updated_at desc, p.id", `
        select p.id, json_build_object('id', p.id, 'title', p.title, 'description', p.description, 'difficulty', p.difficulty,
            'status', p.status, 'notes', p.notes, 'created_at', p.created_at, 'updated_at', p.updated_at,
            'diagram', p.diagram::text, 'wiring_from_ai_draft', p.wiring_from_ai_draft, 'code_from_ai_draft', p.code_from_ai_draft)
        from public.projects p`, 8},
	{"idea_generations", "id", "created_at desc, id desc", `
        select id, json_build_object('id', id, 'created_at', created_at, 'inventory_limited', inventory_limited, 'ideas', ideas)
        from public.idea_generations`, 8},
}

type boundedWriter struct {
	io.Writer
	bytes int64
	limit int64
}

func (w *boundedWriter) Write(p []byte) (int, error) {
	if int64(len(p)) > w.limit-w.bytes {
		return 0, ErrTooLarge
	}
	n, err := w.Writer.Write(p)
	w.bytes += int64(n)
	if err == nil && n != len(p) {
		return n, io.ErrShortWrite
	}
	return n, err
}

func envelopePrefix(stamp time.Time) string {
	return fmt.Sprintf(`{"format":"%s","version":1,"exported_at":"%s","workshop":{`, Format, stamp.UTC().Format(time.RFC3339Nano))
}

func collectionPrefix(index int, name string) string {
	separator := ""
	if index > 0 {
		separator = ","
	}
	return separator + `"` + name + `":[`
}

const envelopeEnd = "}}\n"

func WriteSnapshot(ctx context.Context, tx pgx.Tx, dest io.Writer, stamp time.Time, maxBytes int64) (int64, error) {
	w := &boundedWriter{Writer: dest, limit: maxBytes}
	if _, err := io.WriteString(w, envelopePrefix(stamp)); err != nil {
		return 0, err
	}
	for index, collection := range collections {
		if _, err := io.WriteString(w, collectionPrefix(index, collection.name)); err != nil {
			return 0, err
		}
		if err := writeCollection(ctx, tx, w, collection); err != nil {
			return 0, fmt.Errorf("export %s: %w", collection.name, err)
		}
		if _, err := io.WriteString(w, "]"); err != nil {
			return 0, err
		}
	}
	_, err := io.WriteString(w, envelopeEnd)
	return w.bytes, err
}

type snapshotRow struct {
	id   uuid.UUID
	data []byte
}

func writeCollection(ctx context.Context, tx pgx.Tx, w io.Writer, c collection) error {
	if _, err := tx.Exec(ctx, "declare tinkerbin_snapshot no scroll cursor for "+c.selectRows+" order by "+c.order); err != nil {
		return err
	}
	first := true
	for {
		rows, err := tx.Query(ctx, fmt.Sprintf("fetch forward %d from tinkerbin_snapshot", c.batch))
		if err != nil {
			return err
		}
		batch, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (snapshotRow, error) {
			var data snapshotRow
			err := row.Scan(&data.id, &data.data)
			return data, err
		})
		if err != nil {
			return err
		}
		for _, row := range batch {
			if err := writeSeparator(w, &first); err != nil {
				return err
			}
			if _, err := writeRoot(ctx, tx, w, c, row); err != nil {
				return err
			}
		}
		if len(batch) < c.batch {
			break
		}
	}
	_, err := tx.Exec(ctx, "close tinkerbin_snapshot")
	return err
}

func writeRoot(ctx context.Context, tx pgx.Tx, w io.Writer, c collection, row snapshotRow) (int, error) {
	var compact bytes.Buffer
	if err := json.Compact(&compact, row.data); err != nil {
		return 0, err
	}
	if c.name != "components" && c.name != "projects" {
		_, err := compact.WriteTo(w)
		return 0, err
	}
	data := compact.Bytes()
	if _, err := w.Write(data[:len(data)-1]); err != nil {
		return 0, err
	}
	if c.name == "components" {
		if _, err := io.WriteString(w, `,"stock":[`); err != nil {
			return 0, err
		}
		err := writeRows(ctx, tx, w, `select json_build_object('location',location,'quantity',quantity,'created_at',created_at)
            from public.component_stock where component_id=$1 order by location`, row.id)
		if err != nil {
			return 0, err
		}
		_, err = io.WriteString(w, "]}")
		return 0, err
	}
	if _, err := io.WriteString(w, `,"code":[`); err != nil {
		return 0, err
	}
	if err := writeRows(ctx, tx, w, `select json_build_object('path',path,'content',content,'is_main',is_main)
        from public.project_files where project_id=$1 order by path`, row.id); err != nil {
		return 0, err
	}
	if _, err := io.WriteString(w, `],"parts":[`); err != nil {
		return 0, err
	}
	count, err := writeParts(ctx, tx, w, row.id)
	if err != nil {
		return 0, err
	}
	_, err = io.WriteString(w, "]}")
	return count, err
}

func writeParts(ctx context.Context, tx pgx.Tx, w io.Writer, project uuid.UUID) (int, error) {
	var lastTime *time.Time
	var lastID uuid.UUID
	count := 0
	first := true
	for {
		rows, err := tx.Query(ctx, `select id, created_at, json_build_object('id',id,'component_id',component_id,'name',name,
            'quantity_needed',quantity_needed,'quantity_taken',quantity_taken,'created_at',created_at)
            from public.project_parts where project_id=$1 and ($2::timestamptz is null or (created_at,id)>($2,$3))
            order by created_at,id limit 32`, project, lastTime, lastID)
		if err != nil {
			return 0, err
		}
		type partRow struct {
			snapshotRow
			created time.Time
		}
		batch, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (partRow, error) {
			var item partRow
			err := row.Scan(&item.id, &item.created, &item.data)
			return item, err
		})
		if err != nil {
			return 0, err
		}
		for _, part := range batch {
			if err := writeSeparator(w, &first); err != nil {
				return 0, err
			}
			var compact bytes.Buffer
			if err := json.Compact(&compact, part.data); err != nil {
				return 0, err
			}
			data := compact.Bytes()
			if _, err := w.Write(data[:len(data)-1]); err != nil {
				return 0, err
			}
			if _, err := io.WriteString(w, `,"sources":[`); err != nil {
				return 0, err
			}
			if err := writeRows(ctx, tx, w, `select json_build_object('location',location,'quantity',quantity)
                from public.project_part_sources where project_part_id=$1 order by location`, part.id); err != nil {
				return 0, err
			}
			if _, err := io.WriteString(w, "]}"); err != nil {
				return 0, err
			}
			lastTime, lastID = &part.created, part.id
			count++
		}
		if len(batch) < 32 {
			return count, nil
		}
	}
}

func writeSeparator(w io.Writer, first *bool) error {
	if *first {
		*first = false
		return nil
	}
	_, err := io.WriteString(w, ",")
	return err
}

func writeRows(ctx context.Context, tx pgx.Tx, w io.Writer, query string, args ...any) error {
	rows, err := tx.Query(ctx, query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	first := true
	var compact bytes.Buffer
	for rows.Next() {
		var data []byte
		if err := rows.Scan(&data); err != nil {
			return err
		}
		if err := writeSeparator(w, &first); err != nil {
			return err
		}
		compact.Reset()
		if err := json.Compact(&compact, data); err != nil {
			return err
		}
		if _, err := compact.WriteTo(w); err != nil {
			return err
		}
	}
	return rows.Err()
}

func measure(ctx context.Context, tx pgx.Tx) (int64, bool, error) {
	type dirtyRoot struct {
		kind string
		id   uuid.UUID
	}
	rows, err := tx.Query(ctx, `delete from public.workshop_dirty_roots returning collection, entity_id`)
	if err != nil {
		return 0, false, err
	}
	dirty, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (dirtyRoot, error) {
		var root dirtyRoot
		err := row.Scan(&root.kind, &root.id)
		return root, err
	})
	if err != nil {
		return 0, false, err
	}
	for _, root := range dirty {
		for _, c := range collections {
			if c.name == root.kind {
				if err := accountRoot(ctx, tx, c, root.id); err != nil {
					return 0, false, err
				}
				break
			}
		}
	}
	var components, projects, parts, ideas, drawings int
	var bytes int64
	err = tx.QueryRow(ctx, `select count(*) filter (where collection='components'), count(*) filter (where collection='projects'),
        coalesce(sum(part_count),0), count(*) filter (where collection='idea_generations'), count(*) filter (where collection='drawings'),
        coalesce(sum(encoded_bytes + 1),0) - count(distinct collection) from public.workshop_content_usage`).
		Scan(&components, &projects, &parts, &ideas, &drawings, &bytes)
	if err != nil {
		return 0, false, err
	}
	if components > 500 || projects > 100 || parts > 2000 || ideas > 200 || drawings > 100 {
		return 0, false, ErrQuota
	}
	// Reserve the longest UTC timestamp the envelope can use.
	stamp := time.Date(2026, 1, 1, 0, 0, 0, 123456789, time.UTC)
	bytes += int64(len(envelopePrefix(stamp)) + len(envelopeEnd))
	for i, c := range collections {
		bytes += int64(len(collectionPrefix(i, c.name)) + 1)
	}
	if bytes > HostedFileBytes {
		return 0, false, ErrTooLarge
	}
	return bytes, len(dirty) > 0, nil
}

func accountRoot(ctx context.Context, tx pgx.Tx, c collection, id uuid.UUID) error {
	var row snapshotRow
	err := tx.QueryRow(ctx, c.selectRows+" where "+c.key+"=$1", id).Scan(&row.id, &row.data)
	if errors.Is(err, pgx.ErrNoRows) {
		_, err = tx.Exec(ctx, "delete from public.workshop_content_usage where collection=$1 and entity_id=$2", c.name, id)
		return err
	}
	if err != nil {
		return err
	}
	w := &boundedWriter{Writer: io.Discard, limit: HostedFileBytes}
	parts, err := writeRoot(ctx, tx, w, c, row)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `insert into public.workshop_content_usage (collection,entity_id,encoded_bytes,part_count) values ($1,$2,$3,$4)
        on conflict (workshop_id,collection,entity_id) do update set encoded_bytes=excluded.encoded_bytes,part_count=excluded.part_count`,
		c.name, id, w.bytes, parts)
	return err
}
