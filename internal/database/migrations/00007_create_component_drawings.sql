-- +goose Up
-- How a component looks on wiring diagrams: a picture and its named pins, taken from a Fritzing
-- part. Copied in whole, so a diagram never depends on the file it came from.
create table component_drawings (
    component_id  uuid primary key references components (id) on delete cascade,
    title         text not null check (char_length(title) <= 120),
    source        text not null check (source in ('library', 'upload')),
    svg           bytea not null constraint component_drawings_svg_size check (octet_length(svg) between 1 and 4194304),
    -- In diagram pixels, 96 to the inch.
    width         double precision not null check (width > 0 and width <= 8000),
    height        double precision not null check (height > 0 and height <= 8000),
    -- [{"name": "GND.1", "x": 12.5, "y": 4}], measured from the picture's top left corner.
    pins          jsonb not null check (jsonb_typeof(pins) = 'array' and jsonb_array_length(pins) between 1 and 1000),
    created_at    timestamptz not null default now()
);

-- +goose Down
drop table if exists component_drawings;
