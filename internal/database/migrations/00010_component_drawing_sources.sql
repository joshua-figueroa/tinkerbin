-- +goose Up
alter table component_drawings
    add column source_notes text not null default '' check (char_length(source_notes) <= 8000);

alter table component_drawings
    drop constraint component_drawings_source_check,
    add constraint component_drawings_source_check check (source in ('library', 'upload', 'generated'));

-- +goose Down
update component_drawings set source = 'upload' where source = 'generated';
alter table component_drawings
    drop constraint component_drawings_source_check,
    add constraint component_drawings_source_check check (source in ('library', 'upload'));

alter table component_drawings drop column source_notes;
