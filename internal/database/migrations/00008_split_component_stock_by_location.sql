-- +goose Up
-- components.quantity becomes the total of a component's places, kept in step by a trigger.
create table component_stock (
    id            uuid primary key default gen_random_uuid(),
    component_id  uuid not null references components (id) on delete cascade,
    -- Empty means the pieces have no place written down.
    location      text not null default '' check (char_length(location) <= 120),
    quantity      integer not null check (quantity between 0 and 100000),
    created_at    timestamptz not null default now(),
    constraint component_stock_location_once_per_component unique (component_id, location)
);

-- Where the pieces a project holds were taken from, so returning them puts them back.
create table project_part_sources (
    project_part_id  uuid not null references project_parts (id) on delete cascade,
    location         text not null check (char_length(location) <= 120),
    quantity         integer not null check (quantity > 0),
    primary key (project_part_id, location)
);

-- Components that share a name become one. The oldest is kept.
create temporary table component_merges on commit drop as
select id as merged_id,
       first_value(id) over (partition by lower(name) order by created_at, id) as kept_id
from components;

-- The limit of 100000 moves to each place. Merged totals may be higher.
alter table components drop constraint components_quantity_check;
alter table components add constraint components_quantity_check check (quantity >= 0);

insert into component_stock (component_id, location, quantity)
select merges.kept_id, components.location, least(sum(components.quantity), 100000)
from components
join component_merges merges on merges.merged_id = components.id
group by merges.kept_id, components.location;

-- A project that listed two components which are now one keeps a single line for it.
create temporary table project_part_merges on commit drop as
select project_parts.id as merged_part_id,
       first_value(project_parts.id) over (
           partition by project_parts.project_id, merges.kept_id
           order by project_parts.created_at, project_parts.id
       ) as kept_part_id,
       merges.kept_id as kept_component_id
from project_parts
join component_merges merges on merges.merged_id = project_parts.component_id;

insert into project_part_sources (project_part_id, location, quantity)
select part_merges.kept_part_id, components.location, sum(project_parts.quantity_taken)
from project_parts
join project_part_merges part_merges on part_merges.merged_part_id = project_parts.id
join components on components.id = project_parts.component_id
where project_parts.quantity_taken > 0
group by part_merges.kept_part_id, components.location;

update project_parts
set quantity_needed = least(totals.quantity_needed, 100000),
    quantity_taken = least(totals.quantity_taken, 100000)
from (
    select part_merges.kept_part_id,
           sum(project_parts.quantity_needed) as quantity_needed,
           sum(project_parts.quantity_taken) as quantity_taken
    from project_parts
    join project_part_merges part_merges on part_merges.merged_part_id = project_parts.id
    group by part_merges.kept_part_id
) totals
where project_parts.id = totals.kept_part_id;

delete from project_parts
using project_part_merges part_merges
where project_parts.id = part_merges.merged_part_id
  and part_merges.merged_part_id <> part_merges.kept_part_id;

update project_parts
set component_id = part_merges.kept_component_id
from project_part_merges part_merges
where project_parts.id = part_merges.kept_part_id;

-- The kept component takes what it lacks from the ones merged into it, oldest first.
update components
set manufacturer = coalesce(filled.manufacturer, ''),
    part_number = coalesce(filled.part_number, ''),
    notes = coalesce(filled.notes, '')
from (
    select merges.kept_id,
           (array_agg(components.manufacturer order by components.created_at, components.id)
               filter (where components.manufacturer <> ''))[1] as manufacturer,
           (array_agg(components.part_number order by components.created_at, components.id)
               filter (where components.part_number <> ''))[1] as part_number,
           (array_agg(components.notes order by components.created_at, components.id)
               filter (where components.notes <> ''))[1] as notes
    from components
    join component_merges merges on merges.merged_id = components.id
    group by merges.kept_id
    having count(*) > 1
) filled
where components.id = filled.kept_id;

update components
set specs = merged.specs
from (
    select kept_id, jsonb_object_agg(key, value) as specs
    from (
        select distinct on (merges.kept_id, entries.key) merges.kept_id, entries.key, entries.value
        from components
        join component_merges merges on merges.merged_id = components.id
        cross join lateral jsonb_each(components.specs) entries
        order by merges.kept_id, entries.key, components.created_at, components.id
    ) oldest_values
    group by kept_id
) merged
where components.id = merged.kept_id;

update component_drawings
set component_id = oldest.kept_id
from (
    select distinct on (merges.kept_id) merges.kept_id, component_drawings.component_id
    from component_drawings
    join component_merges merges on merges.merged_id = component_drawings.component_id
    join components on components.id = component_drawings.component_id
    order by merges.kept_id, components.created_at, components.id
) oldest
where component_drawings.component_id = oldest.component_id
  and oldest.component_id <> oldest.kept_id;

delete from components
using component_merges merges
where components.id = merges.merged_id and merges.merged_id <> merges.kept_id;

-- An empty place is kept only when it is the component's only one.
delete from component_stock empty_line
where empty_line.quantity = 0
  and exists (
      select 1 from component_stock other
      where other.component_id = empty_line.component_id
        and (other.quantity > 0 or other.location < empty_line.location)
  );

update components
set quantity = (select sum(quantity) from component_stock where component_stock.component_id = components.id);

alter table components drop column location;

create unique index components_name_unique_idx on components (lower(name));

-- +goose StatementBegin
create function sync_component_quantity() returns trigger language plpgsql as $$
declare
    changed_component_id uuid;
begin
    if tg_op = 'DELETE' then
        changed_component_id := old.component_id;
    else
        changed_component_id := new.component_id;
    end if;
    update components
    set quantity = (select coalesce(sum(quantity), 0) from component_stock where component_id = changed_component_id),
        updated_at = now()
    where id = changed_component_id;
    return null;
end;
$$;
-- +goose StatementEnd

create trigger component_stock_sync_component_quantity
after insert or update or delete on component_stock
for each row execute function sync_component_quantity();

-- +goose Down
-- Merged components stay merged. Each goes back to the place that holds most of it.
drop trigger component_stock_sync_component_quantity on component_stock;
drop function sync_component_quantity();
drop index components_name_unique_idx;

alter table components add column location text not null default '' check (char_length(location) <= 120);

update components
set location = fullest.location
from (
    select distinct on (component_id) component_id, location
    from component_stock
    order by component_id, quantity desc, location
) fullest
where components.id = fullest.component_id;

update components set quantity = least(quantity, 100000);
alter table components drop constraint components_quantity_check;
alter table components add constraint components_quantity_check check (quantity between 0 and 100000);

drop table project_part_sources;
drop table component_stock;
