-- +goose Up
create extension if not exists pg_trgm;

create table components (
    id            uuid primary key default gen_random_uuid(),
    name          text not null check (char_length(name) between 1 and 120),
    category      text not null check (category in ('microcontroller','sensor','actuator','display',
                     'communication','power','passive','module','tool','other')),
    manufacturer  text not null default '' check (char_length(manufacturer) <= 120),
    part_number   text not null default '' check (char_length(part_number) <= 120),
    quantity      integer not null default 0 check (quantity between 0 and 100000),
    location      text not null default '' check (char_length(location) <= 120),
    specs         jsonb not null default '{}'::jsonb check (jsonb_typeof(specs) = 'object'),
    notes         text not null default '' check (char_length(notes) <= 2000),
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);

create index components_name_trgm_idx on components using gin (name gin_trgm_ops);
create index components_part_number_trgm_idx on components using gin (part_number gin_trgm_ops);
create index components_category_idx on components (category);

-- +goose Down
drop table if exists components;
drop extension if exists pg_trgm;
