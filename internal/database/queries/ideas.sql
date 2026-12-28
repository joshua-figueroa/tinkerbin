-- name: HasIdeasStock :one
select exists(select 1 from components where quantity > 0);

-- name: ListIdeasStock :many
select id, name, category, part_number, quantity
from components
where quantity > 0
order by row_number() over (partition by category order by name, id),
         array_position(array['microcontroller', 'sensor', 'actuator', 'display',
                              'communication', 'power', 'passive', 'module', 'tool', 'other'], category),
         id
limit 81;
