package database

import (
	"context"
	"embed"
	"fmt"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
)

//go:embed migrations/*.sql
var migrationFiles embed.FS

func Open(ctx context.Context, databaseURL string) (*pgxpool.Pool, error) {
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse database connection: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping database: %w", err)
	}
	return pool, nil
}

func Migrate(ctx context.Context, pool *pgxpool.Pool) error {
	return migrate(ctx, pool, false)
}

func MigrateHosted(ctx context.Context, pool *pgxpool.Pool) error {
	return migrate(ctx, pool, true)
}

func migrate(ctx context.Context, pool *pgxpool.Pool, hosted bool) error {
	var migrated, existingInstall, provisioned bool
	err := pool.QueryRow(ctx, `select to_regclass('public.workshop_installation') is not null,
        to_regclass('public.components') is not null, to_regclass('public.hosted_provision') is not null`).Scan(&migrated, &existingInstall, &provisioned)
	if err != nil {
		return fmt.Errorf("check installation before migrations: %w", err)
	}
	if migrated {
		mode, err := InstallationMode(ctx, pool)
		if err != nil || (mode == "hosted") != hosted {
			return fmt.Errorf("database installation mode does not match")
		}
	} else if hosted && !provisioned {
		return fmt.Errorf("hosted migration requires a fresh, provisioned database")
	} else if !hosted && provisioned {
		return fmt.Errorf("database was provisioned for hosted mode")
	} else if !hosted && existingInstall {
		// Migration 9 shipped without copying empty sketches with custom names.
		// Keep those names across the upgrade without changing that migration.
		_, err := pool.Exec(ctx, `
            do $$
            begin
                if exists (select from information_schema.columns where table_schema = 'public'
                            and table_name = 'projects' and column_name = 'code_filename') then
                    create table if not exists public.tinkerbin_legacy_empty_code (project_id uuid primary key, path text not null);
                    insert into public.tinkerbin_legacy_empty_code
                        select id, code_filename from public.projects where code = '' and code_filename <> 'sketch.ino'
                        on conflict (project_id) do update set path = excluded.path;
                end if;
            end
            $$`)
		if err != nil {
			return fmt.Errorf("preserve legacy sketch names: %w", err)
		}
	}
	gooseDB := stdlib.OpenDBFromPool(pool)
	defer func() { _ = gooseDB.Close() }()
	if err := goose.SetDialect("postgres"); err != nil {
		return fmt.Errorf("configure goose dialect: %w", err)
	}
	goose.SetBaseFS(migrationFiles)
	if err := goose.UpContext(ctx, gooseDB, "migrations"); err != nil {
		return fmt.Errorf("apply database migrations: %w", err)
	}
	return nil
}
