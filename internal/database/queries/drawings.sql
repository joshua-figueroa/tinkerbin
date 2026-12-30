-- name: SaveComponentDrawing :one
insert into component_drawings (component_id, title, source, source_notes, svg, width, height, pins)
select id, @title, @source, @source_notes, @svg, @width, @height, @pins
from components where id = @component_id
on conflict (component_id) do update
set title      = excluded.title,
    source     = excluded.source,
    source_notes = excluded.source_notes,
    svg        = excluded.svg,
    width      = excluded.width,
    height     = excluded.height,
    pins       = excluded.pins,
    created_at = now()
returning component_id, title, source, source_notes, width, height, pins, created_at;

-- name: ListComponentDrawings :many
select component_id, title, source, source_notes, width, height, pins, created_at
from component_drawings
order by component_id;

-- name: GetComponentDrawingSVG :one
select svg from component_drawings where component_id = @component_id;

-- name: DeleteComponentDrawing :exec
delete from component_drawings where component_id = @component_id;
