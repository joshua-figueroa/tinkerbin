-- +goose Up
create table projects (
    id           uuid primary key default gen_random_uuid(),
    title        text not null check (char_length(title) between 1 and 80),
    description  text not null default '' check (char_length(description) <= 2000),
    difficulty   text not null default '' check (difficulty in ('', 'beginner', 'intermediate', 'advanced')),
    status       text not null default 'planned' check (status in ('planned', 'building', 'finished')),
    notes        text not null default '' check (char_length(notes) <= 20000),
    -- Goes up by one on every write to the project or its parts. A write that
    -- carries an older version is refused, so a stale tab never overwrites.
    version      integer not null default 1 check (version >= 1),
    created_at   timestamptz not null default now(),
    updated_at   timestamptz not null default now()
);

-- A line with a component_id is a part from the inventory. A line without one
-- is a part to buy. quantity_taken is how many this project holds from stock.
create table project_parts (
    id               uuid primary key default gen_random_uuid(),
    project_id       uuid not null references projects (id) on delete cascade,
    component_id     uuid references components (id) on delete set null,
    name             text not null check (char_length(name) between 1 and 120),
    quantity_needed  integer not null check (quantity_needed between 1 and 100000),
    quantity_taken   integer not null default 0,
    created_at       timestamptz not null default clock_timestamp(),
    constraint project_parts_taken_within_needed check (quantity_taken between 0 and quantity_needed),
    -- Also stops a component from being deleted while a project holds its parts:
    -- "on delete set null" would leave a held line with no component.
    constraint project_parts_only_inventory_parts_hold_stock check (component_id is not null or quantity_taken = 0),
    constraint project_parts_component_once_per_project unique (project_id, component_id)
);

create index project_parts_component_idx on project_parts (component_id);

-- +goose Down
drop table if exists project_parts;
drop table if exists projects;
