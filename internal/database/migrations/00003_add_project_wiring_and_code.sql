-- +goose Up
alter table projects
    -- Wokwi diagram.json, kept as the text that was saved so key order and
    -- layout survive a round trip. Null until the project has wiring.
    add column diagram json
        constraint projects_diagram_is_an_object check (diagram is null or json_typeof(diagram) = 'object')
        constraint projects_diagram_size check (diagram is null or octet_length(diagram::text) <= 262144),
    add column code text not null default ''
        constraint projects_code_size check (octet_length(code) <= 204800),
    add column code_filename text not null default 'sketch.ino'
        constraint projects_code_filename_is_safe check (code_filename ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
    add column wiring_from_ai_draft boolean not null default false,
    add column code_from_ai_draft boolean not null default false;

-- +goose Down
alter table projects
    drop column if exists code_from_ai_draft,
    drop column if exists wiring_from_ai_draft,
    drop column if exists code_filename,
    drop column if exists code,
    drop column if exists diagram;
