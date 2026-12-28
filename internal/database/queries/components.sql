-- name: ListComponents :many
select * from components
where (@query::text = ''
       or name ilike @pattern::text escape '\'
       or part_number ilike @pattern::text escape '\'
       or (position('%' in @query::text) = 0
           and position('_' in @query::text) = 0
           and word_similarity(@query::text, name) > 0.3))
  and (@category::text = '' or category = @category::text)
order by case when @query::text = '' then 0 else word_similarity(@query::text, name) end desc, name asc
limit 500;

-- name: GetComponent :one
select * from components where id = @id;

-- name: CreateComponent :one
insert into components (name, category, manufacturer, part_number, quantity, location, specs, notes)
values (@name, @category, @manufacturer, @part_number, @quantity, @location, @specs, @notes)
returning *;

-- name: UpdateComponent :one
update components
set name = @name,
    category = @category,
    manufacturer = @manufacturer,
    part_number = @part_number,
    quantity = @quantity,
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
