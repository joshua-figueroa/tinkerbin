-- name: ListProjectSummaries :many
select projects.id, projects.title, projects.difficulty, projects.status, projects.updated_at,
       count(project_parts.id)::integer as part_count,
       coalesce(bool_or(project_parts.quantity_taken > 0), false)::boolean as holds_parts
from projects
left join project_parts on project_parts.project_id = projects.id
group by projects.id
order by projects.updated_at desc, projects.id
limit 500;

-- name: GetProject :one
select * from projects where id = @id;

-- name: LockProject :one
select * from projects where id = @id for update;

-- name: CreateProject :one
insert into projects (title, description, difficulty)
values (@title, @description, @difficulty)
returning *;

-- name: UpdateProjectDetails :exec
update projects
set title = @title,
    description = @description,
    difficulty = @difficulty,
    status = @status,
    notes = @notes
where id = @id;

-- name: BumpProjectVersion :exec
update projects set version = version + 1, updated_at = now() where id = @id;

-- name: DeleteProject :exec
delete from projects where id = @id;

-- name: ListProjectParts :many
select project_parts.id, project_parts.component_id, project_parts.name,
       project_parts.quantity_needed, project_parts.quantity_taken,
       components.name as component_name, components.category as component_category,
       components.quantity as component_quantity, components.part_number as component_part_number
from project_parts
left join components on components.id = project_parts.component_id
where project_parts.project_id = @project_id
order by project_parts.created_at, project_parts.id;

-- name: CountProjectParts :one
select count(*) from project_parts where project_id = @project_id;

-- name: LockProjectPart :one
select * from project_parts where id = @id and project_id = @project_id for update;

-- name: CreateProjectPart :exec
insert into project_parts (project_id, component_id, name, quantity_needed)
values (@project_id, @component_id, @name, @quantity_needed);

-- name: UpdateProjectPart :exec
update project_parts set name = @name, quantity_needed = @quantity_needed where id = @id;

-- name: DeleteProjectPart :exec
delete from project_parts where id = @id;

-- name: LinkProjectPartToComponent :exec
update project_parts set component_id = @component_id, name = @name where id = @id;

-- Locks the component rows in ID order, so two stock changes never deadlock.
-- name: LockProjectStock :many
select project_parts.id as part_id, project_parts.quantity_needed, project_parts.quantity_taken,
       components.id as component_id, components.name as component_name, components.quantity as in_stock
from project_parts
join components on components.id = project_parts.component_id
where project_parts.project_id = @project_id
order by components.id
for update of components;

-- name: ListProjectPartSources :many
select project_part_sources.*
from project_part_sources
join project_parts on project_parts.id = project_part_sources.project_part_id
where project_parts.project_id = @project_id
order by project_part_sources.quantity desc, project_part_sources.location;

-- name: AddProjectPartSource :exec
insert into project_part_sources (project_part_id, location, quantity)
values (@project_part_id, @location, @quantity)
on conflict (project_part_id, location) do update set quantity = project_part_sources.quantity + excluded.quantity;

-- name: DeleteProjectPartSources :exec
delete from project_part_sources where project_part_id = @project_part_id;

-- name: SetProjectPartTaken :exec
update project_parts set quantity_taken = @quantity_taken where id = @id;

-- name: ListProjectsUsingComponent :many
select projects.id, projects.title, (project_parts.quantity_taken > 0)::boolean as holds_parts
from project_parts
join projects on projects.id = project_parts.project_id
where project_parts.component_id = @component_id
order by projects.title, projects.id;

-- name: UpdateProjectDiagram :exec
update projects set diagram = @diagram, wiring_from_ai_draft = @wiring_from_ai_draft where id = @id;

-- name: UpdateProjectCode :exec
update projects set code_from_ai_draft = @code_from_ai_draft where id = @id;

-- name: ListProjectFiles :many
select path, content, is_main from project_files where project_id = @project_id order by path;

-- name: DeleteProjectFiles :exec
delete from project_files where project_id = @project_id;

-- name: InsertProjectFile :exec
insert into project_files (project_id, path, content, is_main)
values (@project_id, @path, @content, @is_main);
