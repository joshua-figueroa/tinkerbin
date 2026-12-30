-- +goose Up
create table public.workshops (
    id uuid primary key default gen_random_uuid(),
    kind text not null check (kind in ('self_hosted', 'trial')),
    started_with_samples boolean not null default false,
    expires_at timestamptz,
    revision bigint not null default 0 check (revision >= 0),
    generation bigint not null default 0 check (generation >= 0),
    encoded_bytes bigint not null default 0 check (encoded_bytes >= 0),
    check ((kind = 'trial') = (expires_at is not null))
);
create unique index workshops_one_permanent on public.workshops (kind) where kind = 'self_hosted';
create index workshops_expiry on public.workshops (expires_at, id) where kind = 'trial';

create table public.workshop_installation (
    singleton boolean primary key default true check (singleton),
    mode text not null check (mode in ('self_hosted', 'hosted')),
    permanent_id uuid references public.workshops (id),
    check ((mode = 'self_hosted') = (permanent_id is not null))
);

create table public.workshop_sessions (
    digest bytea primary key check (octet_length(digest) = 32),
    workshop_id uuid not null unique references public.workshops (id) on delete cascade
);
create table public.workshop_import_nonces (
    nonce uuid primary key,
    expires_at timestamptz not null
);
create index workshop_import_nonces_expiry on public.workshop_import_nonces (expires_at);

-- +goose StatementBegin
do $$
declare
    permanent uuid;
begin
    if current_setting('tinkerbin.installation_mode', true) = 'hosted' then
        if current_user <> 'tinkerbin_host_owner' or to_regrole('tinkerbin_host_metadata') is null
           or exists (select from public.components) or exists (select from public.projects)
           or exists (select from public.idea_generations) or exists (select from public.ai_providers) then
            raise exception 'hosted initialization requires a separately provisioned fresh database';
        end if;
        insert into public.workshop_installation (mode) values ('hosted');
    else
        insert into public.workshops (kind) values ('self_hosted') returning id into permanent;
        insert into public.workshop_installation (mode, permanent_id) values ('self_hosted', permanent);
        if to_regclass('public.tinkerbin_legacy_empty_code') is not null then
            insert into public.project_files (project_id, path, content, is_main)
            select legacy.project_id, legacy.path, '', true
            from public.tinkerbin_legacy_empty_code legacy
            join public.projects on projects.id = legacy.project_id
            where not exists (select from public.project_files where project_id = legacy.project_id);
            drop table public.tinkerbin_legacy_empty_code;
        end if;
    end if;
end
$$;
-- +goose StatementEnd

-- +goose StatementBegin
create function public.tinkerbin_scope() returns uuid
language sql stable security definer set search_path = pg_catalog as $$
    select case
        when nullif(current_setting('tinkerbin.workshop_id', true), '') is null
            then (select permanent_id from public.workshop_installation)
        when pg_input_is_valid(current_setting('tinkerbin.workshop_id', true), 'uuid')
            then current_setting('tinkerbin.workshop_id', true)::uuid
    end
$$;
-- +goose StatementEnd
revoke all on function public.tinkerbin_scope() from public;

alter table public.components add column workshop_id uuid;
update public.components set workshop_id = (select permanent_id from public.workshop_installation);
alter table public.components alter column workshop_id set not null,
    alter column workshop_id set default public.tinkerbin_scope(),
    add foreign key (workshop_id) references public.workshops (id) on delete cascade;
alter table public.projects add column workshop_id uuid;
update public.projects set workshop_id = (select permanent_id from public.workshop_installation);
alter table public.projects alter column workshop_id set not null,
    alter column workshop_id set default public.tinkerbin_scope(),
    add foreign key (workshop_id) references public.workshops (id) on delete cascade;
alter table public.idea_generations add column workshop_id uuid;
update public.idea_generations set workshop_id = (select permanent_id from public.workshop_installation);
alter table public.idea_generations alter column workshop_id set not null,
    alter column workshop_id set default public.tinkerbin_scope(),
    add foreign key (workshop_id) references public.workshops (id) on delete cascade;
alter table public.component_drawings add column workshop_id uuid;
update public.component_drawings set workshop_id = (select permanent_id from public.workshop_installation);
alter table public.component_drawings alter column workshop_id set not null,
    alter column workshop_id set default public.tinkerbin_scope(),
    add foreign key (workshop_id) references public.workshops (id) on delete cascade;
alter table public.project_parts add column workshop_id uuid;
update public.project_parts set workshop_id = (select permanent_id from public.workshop_installation);
alter table public.project_parts alter column workshop_id set not null,
    alter column workshop_id set default public.tinkerbin_scope(),
    add foreign key (workshop_id) references public.workshops (id) on delete cascade;
alter table public.project_files add column workshop_id uuid;
update public.project_files set workshop_id = (select permanent_id from public.workshop_installation);
alter table public.project_files alter column workshop_id set not null,
    alter column workshop_id set default public.tinkerbin_scope(),
    add foreign key (workshop_id) references public.workshops (id) on delete cascade;
alter table public.component_stock add column workshop_id uuid;
alter table public.component_stock disable trigger component_stock_sync_component_quantity;
update public.component_stock set workshop_id = (select permanent_id from public.workshop_installation);
alter table public.component_stock enable trigger component_stock_sync_component_quantity;
alter table public.component_stock alter column workshop_id set not null,
    alter column workshop_id set default public.tinkerbin_scope(),
    add foreign key (workshop_id) references public.workshops (id) on delete cascade;
alter table public.project_part_sources add column workshop_id uuid;
update public.project_part_sources set workshop_id = (select permanent_id from public.workshop_installation);
alter table public.project_part_sources alter column workshop_id set not null,
    alter column workshop_id set default public.tinkerbin_scope(),
    add foreign key (workshop_id) references public.workshops (id) on delete cascade;

alter table public.components add unique (workshop_id, id);
alter table public.projects add unique (workshop_id, id);
alter table public.project_parts add unique (workshop_id, id);
drop index public.components_name_unique_idx;
create unique index components_name_unique_idx on public.components (workshop_id, lower(name));
create index components_workshop_category_name on public.components (workshop_id, category, name, id);
create index components_workshop_name on public.components (workshop_id, name, id);
create index projects_workshop_updated on public.projects (workshop_id, updated_at desc, id);
create index ideas_workshop_history on public.idea_generations (workshop_id, created_at desc, id desc);

alter table public.component_drawings drop constraint component_drawings_component_id_fkey,
    add foreign key (workshop_id, component_id) references public.components (workshop_id, id) on delete cascade;
create index drawings_workshop_component on public.component_drawings (workshop_id, component_id);
alter table public.component_stock drop constraint component_stock_component_id_fkey,
    add foreign key (workshop_id, component_id) references public.components (workshop_id, id) on delete cascade;
create index stock_workshop_component on public.component_stock (workshop_id, component_id);
alter table public.project_parts drop constraint project_parts_project_id_fkey,
    drop constraint project_parts_component_id_fkey,
    drop constraint project_parts_component_once_per_project,
    add constraint project_parts_component_once_per_project unique (workshop_id, project_id, component_id),
    add foreign key (workshop_id, project_id) references public.projects (workshop_id, id) on delete cascade,
    add foreign key (workshop_id, component_id) references public.components (workshop_id, id) on delete set null (component_id);
create index parts_workshop_component on public.project_parts (workshop_id, component_id);
create index parts_workshop_project_order on public.project_parts (workshop_id, project_id, created_at, id);
alter table public.project_files drop constraint project_files_project_id_fkey,
    add foreign key (workshop_id, project_id) references public.projects (workshop_id, id) on delete cascade;
create index files_workshop_project on public.project_files (workshop_id, project_id);
alter table public.project_part_sources drop constraint project_part_sources_project_part_id_fkey,
    add foreign key (workshop_id, project_part_id) references public.project_parts (workshop_id, id) on delete cascade;
create index sources_workshop_part on public.project_part_sources (workshop_id, project_part_id);

alter table public.components enable row level security;
alter table public.components force row level security;
create policy workshop_scope on public.components
    using (workshop_id = (select public.tinkerbin_scope()))
    with check (workshop_id = (select public.tinkerbin_scope()));
alter table public.projects enable row level security;
alter table public.projects force row level security;
create policy workshop_scope on public.projects
    using (workshop_id = (select public.tinkerbin_scope()))
    with check (workshop_id = (select public.tinkerbin_scope()));
alter table public.idea_generations enable row level security;
alter table public.idea_generations force row level security;
create policy workshop_scope on public.idea_generations
    using (workshop_id = (select public.tinkerbin_scope()))
    with check (workshop_id = (select public.tinkerbin_scope()));
alter table public.component_drawings enable row level security;
alter table public.component_drawings force row level security;
create policy workshop_scope on public.component_drawings
    using (workshop_id = (select public.tinkerbin_scope()))
    with check (workshop_id = (select public.tinkerbin_scope()));
alter table public.project_parts enable row level security;
alter table public.project_parts force row level security;
create policy workshop_scope on public.project_parts
    using (workshop_id = (select public.tinkerbin_scope()))
    with check (workshop_id = (select public.tinkerbin_scope()));
alter table public.project_files enable row level security;
alter table public.project_files force row level security;
create policy workshop_scope on public.project_files
    using (workshop_id = (select public.tinkerbin_scope()))
    with check (workshop_id = (select public.tinkerbin_scope()));
alter table public.component_stock enable row level security;
alter table public.component_stock force row level security;
create policy workshop_scope on public.component_stock
    using (workshop_id = (select public.tinkerbin_scope()))
    with check (workshop_id = (select public.tinkerbin_scope()));
alter table public.project_part_sources enable row level security;
alter table public.project_part_sources force row level security;
create policy workshop_scope on public.project_part_sources
    using (workshop_id = (select public.tinkerbin_scope()))
    with check (workshop_id = (select public.tinkerbin_scope()));

-- +goose StatementBegin
create function public.tinkerbin_session(p_digest bytea, p_exclusive boolean)
returns setof public.workshops language plpgsql security definer set search_path = pg_catalog as $$
declare
    result public.workshops;
begin
    if p_digest is null or octet_length(p_digest) <> 32 then return; end if;
    if p_exclusive then
        select w.* into result from public.workshops w join public.workshop_sessions s on s.workshop_id = w.id
        where s.digest = p_digest and w.kind = 'trial' for update of w;
    else
        select w.* into result from public.workshops w join public.workshop_sessions s on s.workshop_id = w.id
        where s.digest = p_digest and w.kind = 'trial' for share of w;
    end if;
    if result.expires_at > clock_timestamp() then return next result; end if;
end
$$;
-- +goose StatementEnd

-- +goose StatementBegin
create function public.tinkerbin_admit(p_presented bytea, p_digest bytea, p_samples boolean,
    p_nonce uuid, p_confirmation_expiry timestamptz)
returns setof public.workshops language plpgsql security definer set search_path = pg_catalog as $$
declare
    result public.workshops;
begin
    perform pg_advisory_xact_lock(700641800231);
    if not exists (select from public.workshop_installation where mode = 'hosted') then return; end if;
    select * into result from public.tinkerbin_session(p_presented, true);
    if found then
        if p_nonce is null then return next result; end if;
        return;
    end if;
    if p_nonce is not null and (p_confirmation_expiry is null or p_confirmation_expiry <= clock_timestamp()
        or exists (select from public.workshop_import_nonces where nonce = p_nonce)) then return; end if;
    if (select count(*) from public.workshops) >= 500 then
        raise exception using errcode = 'P7501', message = 'workshop capacity reached';
    end if;
    insert into public.workshops (kind, started_with_samples, expires_at)
        values ('trial', p_samples, clock_timestamp() + interval '14 days') returning * into result;
    insert into public.workshop_sessions values (p_digest, result.id);
    if p_nonce is not null then
        insert into public.workshop_import_nonces values (p_nonce, p_confirmation_expiry);
    end if;
    return next result;
end
$$;
-- +goose StatementEnd

-- +goose StatementBegin
create function public.tinkerbin_visit(p_digest bytea)
returns setof public.workshops language plpgsql security definer set search_path = pg_catalog as $$
declare
    result public.workshops;
begin
    select * into result from public.tinkerbin_session(p_digest, true);
    if not found then return; end if;
    return query update public.workshops set expires_at = clock_timestamp() + interval '14 days'
        where id = result.id and expires_at > clock_timestamp() returning *;
end
$$;
-- +goose StatementEnd

-- +goose StatementBegin
create function public.tinkerbin_written(p_replacement boolean, p_bytes bigint)
returns setof public.workshops language sql security definer set search_path = pg_catalog as $$
    update public.workshops
    set revision = revision + 1, generation = generation + p_replacement::integer,
        started_with_samples = started_with_samples and not p_replacement,
        encoded_bytes = coalesce(p_bytes, encoded_bytes)
    where id = public.tinkerbin_scope() and (kind = 'self_hosted' or expires_at > clock_timestamp())
    returning *
$$;
-- +goose StatementEnd

-- +goose StatementBegin
create function public.tinkerbin_purge()
returns table (purged bigint, overdue_seconds bigint, remaining_slots bigint)
language plpgsql security definer set search_path = pg_catalog as $$
declare
    deleted bigint := 0;
    target uuid;
begin
    perform set_config('tinkerbin.track_content', 'off', true);
    for target in
        select id from public.workshops where kind = 'trial' and expires_at <= clock_timestamp()
        order by expires_at, id limit 50 for update skip locked
    loop
        perform set_config('tinkerbin.workshop_id', target::text, true);
        delete from public.projects where workshop_id = target;
        perform set_config('tinkerbin.workshop_id', '', true);
        delete from public.workshops where id = target and kind = 'trial' and expires_at <= clock_timestamp();
        deleted := deleted + 1;
    end loop;
    delete from public.workshop_import_nonces where nonce in (
        select nonce from public.workshop_import_nonces where expires_at <= clock_timestamp()
        order by expires_at limit 100 for update skip locked
    );
    return query select deleted, coalesce(greatest(0, extract(epoch from clock_timestamp() - min(expires_at)))::bigint, 0),
        500 - count(*) from public.workshops where kind = 'trial';
end
$$;
-- +goose StatementEnd

revoke all on function public.tinkerbin_session(bytea, boolean),
    public.tinkerbin_admit(bytea, bytea, boolean, uuid, timestamptz), public.tinkerbin_visit(bytea),
    public.tinkerbin_written(boolean, bigint), public.tinkerbin_purge() from public;

-- +goose StatementBegin
create or replace function public.sync_component_quantity() returns trigger
language plpgsql set search_path = pg_catalog as $$
declare
    changed_component_id uuid;
    changed_workshop_id uuid;
begin
    if tg_op = 'DELETE' then
        changed_component_id := old.component_id;
        changed_workshop_id := old.workshop_id;
    else
        changed_component_id := new.component_id;
        changed_workshop_id := new.workshop_id;
    end if;
    if changed_workshop_id is distinct from public.tinkerbin_scope() then return null; end if;
    update public.components
    set quantity = (select coalesce(sum(quantity), 0) from public.component_stock
        where workshop_id = changed_workshop_id and component_id = changed_component_id),
        updated_at = now()
    where workshop_id = changed_workshop_id and id = changed_component_id;
    return null;
end
$$;
-- +goose StatementEnd

create table public.workshop_dirty_roots (
    workshop_id uuid not null default public.tinkerbin_scope() references public.workshops (id) on delete cascade,
    collection text not null check (collection in ('components','drawings','projects','idea_generations')),
    entity_id uuid not null,
    primary key (workshop_id, collection, entity_id)
);
create table public.workshop_content_usage (
    workshop_id uuid not null default public.tinkerbin_scope() references public.workshops (id) on delete cascade,
    collection text not null check (collection in ('components','drawings','projects','idea_generations')),
    entity_id uuid not null,
    encoded_bytes bigint not null check (encoded_bytes > 0),
    part_count integer not null default 0 check (part_count >= 0),
    primary key (workshop_id, collection, entity_id)
);
alter table public.workshop_dirty_roots enable row level security;
alter table public.workshop_dirty_roots force row level security;
create policy workshop_scope on public.workshop_dirty_roots
    using (workshop_id = (select public.tinkerbin_scope()))
    with check (workshop_id = (select public.tinkerbin_scope()));
alter table public.workshop_content_usage enable row level security;
alter table public.workshop_content_usage force row level security;
create policy workshop_scope on public.workshop_content_usage
    using (workshop_id = (select public.tinkerbin_scope()))
    with check (workshop_id = (select public.tinkerbin_scope()));

-- +goose StatementBegin
create function public.tinkerbin_mark_content() returns trigger language plpgsql set search_path = pg_catalog as $$
declare
    collection_name text := tg_argv[0];
    id uuid;
begin
    if current_setting('tinkerbin.track_content', true) is distinct from 'on' then return null; end if;
    if tg_table_name = 'project_part_sources' then
        select project_id into id from public.project_parts
        where project_parts.id = case when tg_op = 'DELETE' then old.project_part_id else new.project_part_id end;
    elsif tg_argv[1] = 'component_id' then
        id := case when tg_op = 'DELETE' then old.component_id else new.component_id end;
    elsif tg_argv[1] = 'project_id' then
        id := case when tg_op = 'DELETE' then old.project_id else new.project_id end;
    else
        id := case when tg_op = 'DELETE' then old.id else new.id end;
    end if;
    if id is not null then
        insert into public.workshop_dirty_roots (collection, entity_id) values (collection_name, id)
        on conflict do nothing;
    end if;
    return null;
end
$$;
-- +goose StatementEnd
revoke all on function public.tinkerbin_mark_content() from public;

create trigger workshop_content_change after insert or update or delete on public.components
for each row execute function public.tinkerbin_mark_content('components', 'id');
create trigger workshop_content_change after insert or update or delete on public.component_stock
for each row execute function public.tinkerbin_mark_content('components', 'component_id');
create trigger workshop_content_change after insert or update or delete on public.component_drawings
for each row execute function public.tinkerbin_mark_content('drawings', 'component_id');
create trigger workshop_content_change after insert or update or delete on public.projects
for each row execute function public.tinkerbin_mark_content('projects', 'id');
create trigger workshop_content_change after insert or update or delete on public.project_files
for each row execute function public.tinkerbin_mark_content('projects', 'project_id');
create trigger workshop_content_change after insert or update or delete on public.project_parts
for each row execute function public.tinkerbin_mark_content('projects', 'project_id');
create trigger workshop_content_change after insert or update or delete on public.project_part_sources
for each row execute function public.tinkerbin_mark_content('projects', 'project_id');
create trigger workshop_content_change after insert or update or delete on public.idea_generations
for each row execute function public.tinkerbin_mark_content('idea_generations', 'id');

-- +goose StatementBegin
do $$
declare
    content_table text;
    writable_columns text;
begin
    if current_setting('tinkerbin.installation_mode', true) is distinct from 'hosted' then return; end if;
    grant select on public.workshop_installation, public.workshops, public.workshop_sessions, public.workshop_import_nonces to tinkerbin_host_metadata;
    grant insert on public.workshops, public.workshop_sessions, public.workshop_import_nonces to tinkerbin_host_metadata;
    grant update (expires_at, revision, generation, started_with_samples, encoded_bytes) on public.workshops to tinkerbin_host_metadata;
    grant select, delete on public.workshops, public.workshop_import_nonces to tinkerbin_host_expiry;
    grant update (expires_at) on public.workshops, public.workshop_import_nonces to tinkerbin_host_expiry;
    grant select (workshop_id), delete on public.projects to tinkerbin_host_expiry;
    grant create on schema public to tinkerbin_host_metadata, tinkerbin_host_expiry;
    grant select (version_id, is_applied, id) on public.goose_db_version to tinkerbin_host_runtime;
    grant select (mode) on public.workshop_installation to tinkerbin_host_runtime;
    grant select, delete on public.workshop_dirty_roots, public.workshop_content_usage to tinkerbin_host_runtime;
    grant insert (collection, entity_id) on public.workshop_dirty_roots to tinkerbin_host_runtime;
    grant insert (collection, entity_id, encoded_bytes, part_count),
        update (encoded_bytes, part_count) on public.workshop_content_usage to tinkerbin_host_runtime;

    alter function public.tinkerbin_scope() owner to tinkerbin_host_metadata;
    alter function public.tinkerbin_session(bytea, boolean) owner to tinkerbin_host_metadata;
    alter function public.tinkerbin_admit(bytea, bytea, boolean, uuid, timestamptz) owner to tinkerbin_host_metadata;
    alter function public.tinkerbin_visit(bytea) owner to tinkerbin_host_metadata;
    alter function public.tinkerbin_written(boolean, bigint) owner to tinkerbin_host_metadata;
    alter function public.tinkerbin_purge() owner to tinkerbin_host_expiry;
    revoke create on schema public from tinkerbin_host_metadata, tinkerbin_host_expiry;
    grant execute on function public.tinkerbin_scope(), public.tinkerbin_session(bytea, boolean),
        public.tinkerbin_admit(bytea, bytea, boolean, uuid, timestamptz), public.tinkerbin_visit(bytea),
        public.tinkerbin_written(boolean, bigint) to tinkerbin_host_runtime;
    grant execute on function public.tinkerbin_scope() to tinkerbin_host_expiry;
    grant execute on function public.tinkerbin_purge() to tinkerbin_host_cleanup;
    revoke execute on function public.sync_component_quantity() from public;

    foreach content_table in array array['components', 'component_stock', 'component_drawings', 'projects',
        'project_parts', 'project_part_sources', 'project_files', 'idea_generations'] loop
        select string_agg(quote_ident(column_name), ',') into writable_columns from information_schema.columns
            where table_schema = 'public' and table_name = content_table and column_name <> 'workshop_id';
        execute format('grant select, delete on public.%I to tinkerbin_host_runtime', content_table);
        execute format('grant insert (%s), update (%s) on public.%I to tinkerbin_host_runtime',
            writable_columns, writable_columns, content_table);
    end loop;
end
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
do $$
begin
    raise exception 'restore a pre-upgrade self-host database backup to roll back workshop ownership';
end
$$;
-- +goose StatementEnd
