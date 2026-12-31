-- name: ListComponents :many
select * from components
where (@query::text = ''
       or name ilike @pattern::text escape '\'
       or part_number ilike @pattern::text escape '\'
       or (position('%' in @query::text) = 0
           and position('_' in @query::text) = 0
           and word_similarity(@query::text, name) > 0.3))
  and (@category::text = '' or category = @category::text)
  and (not @in_place::bool or exists (
      select 1 from component_stock
      where component_stock.component_id = components.id and component_stock.location = @place::text))
-- The id breaks ties between equal names, so a component never appears on two pages.
order by case when @query::text = '' then 0 else word_similarity(@query::text, name) end desc, name asc, id asc
limit @page_limit::int offset @page_offset::int;

-- name: CountComponentsByCategory :many
-- Counts what a search matches in each category. It must use the same search condition as
-- ListComponents, without the category filter, so the totals agree with the pages.
-- Inside one place, the pieces are the ones kept there, not all the component has.
select category,
       count(*) as kinds,
       coalesce(sum(case when @in_place::bool
                         then (select component_stock.quantity from component_stock
                               where component_stock.component_id = components.id
                                 and component_stock.location = @place::text)
                         else quantity end), 0)::bigint as pieces
from components
where (@query::text = ''
       or name ilike @pattern::text escape '\'
       or part_number ilike @pattern::text escape '\'
       or (position('%' in @query::text) = 0
           and position('_' in @query::text) = 0
           and word_similarity(@query::text, name) > 0.3))
  and (not @in_place::bool or exists (
      select 1 from component_stock
      where component_stock.component_id = components.id and component_stock.location = @place::text))
group by category;

-- name: CountComponentsByPlace :many
-- Lists every place, fullest first, with how many of the components kept there a search and
-- category match, whichever place is being shown. It must use the same search condition as
-- ListComponents. A component kept in two places counts in both.
select component_stock.location,
       (count(*) filter (where
           (@query::text = ''
            or components.name ilike @pattern::text escape '\'
            or components.part_number ilike @pattern::text escape '\'
            or (position('%' in @query::text) = 0
                and position('_' in @query::text) = 0
                and word_similarity(@query::text, components.name) > 0.3))
           and (@category::text = '' or components.category = @category::text)))::bigint as kinds
from component_stock
join components on components.id = component_stock.component_id
group by component_stock.location
order by count(*) desc, component_stock.location;

-- name: GetComponent :one
select * from components where id = @id;

-- name: CreateComponent :one
insert into components (name, category, manufacturer, part_number, specs, notes)
values (@name, @category, @manufacturer, @part_number, @specs, @notes)
returning *;

-- Leaves quantity alone. Stock moves only through component_stock, so a page
-- that was loaded before it moved can't put it back.
-- name: UpdateComponent :one
update components
set name = @name,
    category = @category,
    manufacturer = @manufacturer,
    part_number = @part_number,
    specs = @specs,
    notes = @notes,
    updated_at = now()
where id = @id
returning *;

-- name: DeleteComponent :execrows
delete from components where id = @id;

-- name: GetComponentIDByName :one
select id from components where lower(name) = lower(@name::text);

-- Every change to a component's stock locks the component first, so two never interleave.
-- name: LockComponent :one
select id, quantity from components where id = @id for update;

-- Fullest place first: the order they are shown in, and the order a project takes from.
-- name: ListStockForComponents :many
select * from component_stock
where component_id = any(@component_ids::uuid[])
order by component_id, quantity desc, location;

-- name: AddComponentStock :exec
insert into component_stock (component_id, location, quantity)
values (@component_id, @location, @quantity)
on conflict (component_id, location) do update set quantity = component_stock.quantity + excluded.quantity;

-- name: TakeComponentStock :execrows
update component_stock
set quantity = quantity - @quantity::integer
where component_id = @component_id and location = @location and quantity >= @quantity::integer;

-- name: RenameComponentStockLocation :exec
update component_stock set location = @new_location where component_id = @component_id and location = @location;

-- Run after each change to one place, so there is never more than one empty place to consider.
-- name: PruneEmptyComponentStock :exec
delete from component_stock
where component_stock.component_id = @component_id
  and component_stock.quantity = 0
  and (select count(*) from component_stock other where other.component_id = @component_id) > 1;

-- name: ComponentIsHeldByProject :one
select exists(select 1 from project_parts where component_id = @component_id and quantity_taken > 0);

-- Project lines that use the component become parts to buy and keep its name.
-- name: DetachComponentFromProjects :exec
update project_parts
set name = components.name, component_id = null
from components
where components.id = @component_id and project_parts.component_id = components.id;
