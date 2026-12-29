-- +goose Up
-- A project's code is a folder of text files. Folders are not stored: a file's path names them.
create table project_files (
    id          uuid primary key default gen_random_uuid(),
    project_id  uuid not null references projects (id) on delete cascade,
    path        text not null
        constraint project_files_path_is_safe check (path ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(/[A-Za-z0-9][A-Za-z0-9._-]{0,63}){0,3}$'),
    content     text not null default ''
        constraint project_files_content_size check (octet_length(content) <= 204800),
    is_main     boolean not null default false
        constraint project_files_main_is_at_the_top_level check (not is_main or position('/' in path) = 0)
);

-- Without regard to case, because the folder is unpacked on file systems that ignore it.
create unique index project_files_path_once_per_project on project_files (project_id, lower(path));
create unique index project_files_one_main_per_project on project_files (project_id) where is_main;

insert into project_files (project_id, path, content, is_main)
select id, code_filename, code, true from projects where code <> '';

alter table projects
    drop column code,
    drop column code_filename;

-- +goose Down
-- Only each project's main file goes back. Its other files are lost.
alter table projects
    add column code text not null default ''
        constraint projects_code_size check (octet_length(code) <= 204800),
    add column code_filename text not null default 'sketch.ino'
        constraint projects_code_filename_is_safe check (code_filename ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$');

update projects
set code = project_files.content, code_filename = project_files.path
from project_files
where project_files.project_id = projects.id and project_files.is_main;

drop table project_files;
