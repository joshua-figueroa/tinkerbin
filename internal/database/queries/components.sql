-- name: ListComponents :many
select * from components
where (@query::text = ''
       or name ilike @pattern::text escape '\'
       or part_number ilike @pattern::text escape '\'
       or (position('%' in @query::text) = 0
           and position('_' in @query::text) = 0
           and word_similarity(@query::text, name) > 0.3))
  and (@category::text = '' or category = @category::text)
-- The id breaks ties between equal names, so a component never appears on two pages.
order by case when @query::text = '' then 0 else word_similarity(@query::text, name) end desc, name asc, id asc
limit @page_limit::int offset @page_offset::int;

-- name: CountComponentsByCategory :many
-- Counts what a search matches in each category. It must use the same search condition as
-- ListComponents, without the category filter, so the totals agree with the pages.
select category, count(*) as kinds, coalesce(sum(quantity), 0)::bigint as pieces
from components
where (@query::text = ''
       or name ilike @pattern::text escape '\'
       or part_number ilike @pattern::text escape '\'
       or (position('%' in @query::text) = 0
           and position('_' in @query::text) = 0
           and word_similarity(@query::text, name) > 0.3))
group by category;

-- name: GetComponent :one
select * from components where id = @id;

-- name: CreateComponent :one
insert into components (name, category, manufacturer, part_number, quantity, location, specs, notes)
values (@name, @category, @manufacturer, @part_number, @quantity, @location, @specs, @notes)
returning *;

-- Leaves quantity alone. Stock moves only through AdjustComponentQuantity and
-- projects, so a page that was loaded before it moved can't put it back.
-- name: UpdateComponent :one
update components
set name = @name,
    category = @category,
    manufacturer = @manufacturer,
    part_number = @part_number,
    location = @location,
    specs = @specs,
    notes = @notes,
    updated_at = now()
where id = @id
returning *;

-- name: DeleteComponent :execrows
delete from components where id = @id;

-- name: AdjustComponentQuantity :one
update components
set quantity = quantity + @delta::integer, updated_at = now()
where id = @id and quantity + @delta::integer between 0 and 100000
returning *;

-- name: ComponentExists :one
select exists(select 1 from components where id = @id);

-- name: LockComponent :one
select id from components where id = @id for update;

-- name: ComponentIsHeldByProject :one
select exists(select 1 from project_parts where component_id = @component_id and quantity_taken > 0);

-- Project lines that use the component become parts to buy and keep its name.
-- name: DetachComponentFromProjects :exec
update project_parts
set name = components.name, component_id = null
from components
where components.id = @component_id and project_parts.component_id = components.id;
