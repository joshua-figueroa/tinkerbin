#!/bin/sh
set -eu

: "${TINKERBIN_MIGRATOR_PASSWORD:?migration password required}"
: "${TINKERBIN_RUNTIME_PASSWORD:?runtime password required}"
: "${TINKERBIN_CLEANUP_PASSWORD:?cleanup password required}"

psql --no-psqlrc --set ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv migrator_password TINKERBIN_MIGRATOR_PASSWORD
\getenv runtime_password TINKERBIN_RUNTIME_PASSWORD
\getenv cleanup_password TINKERBIN_CLEANUP_PASSWORD
\getenv database_name POSTGRES_DB

begin;
create role tinkerbin_host_owner nologin nosuperuser nocreatedb nocreaterole nobypassrls noreplication;
create role tinkerbin_host_metadata nologin nosuperuser nocreatedb nocreaterole nobypassrls noreplication;
create role tinkerbin_host_expiry nologin nosuperuser nocreatedb nocreaterole nobypassrls noreplication;
create role tinkerbin_host_migrator login noinherit nosuperuser nocreatedb nocreaterole nobypassrls noreplication password :'migrator_password';
create role tinkerbin_host_runtime login noinherit nosuperuser nocreatedb nocreaterole nobypassrls noreplication password :'runtime_password';
create role tinkerbin_host_cleanup login noinherit nosuperuser nocreatedb nocreaterole nobypassrls noreplication password :'cleanup_password';

grant tinkerbin_host_owner to tinkerbin_host_migrator with set true;
grant tinkerbin_host_metadata, tinkerbin_host_expiry to tinkerbin_host_owner;
alter database :"database_name" owner to tinkerbin_host_owner;
revoke connect, temporary, create on database :"database_name" from public;
grant connect on database :"database_name" to tinkerbin_host_migrator, tinkerbin_host_runtime, tinkerbin_host_cleanup;
alter schema public owner to tinkerbin_host_owner;
revoke all on schema public from public;
grant usage on schema public to tinkerbin_host_runtime, tinkerbin_host_cleanup, tinkerbin_host_metadata, tinkerbin_host_expiry;
create extension if not exists pg_trgm with schema public;
set local role tinkerbin_host_owner;
create table public.hosted_provision (singleton boolean primary key default true check (singleton));
insert into public.hosted_provision values (true);
commit;
SQL
