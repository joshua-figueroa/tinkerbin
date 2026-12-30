package database

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
)

// MigrateDownTo rolls the schema back to a version, so a test can check that
// later migrations apply to a database that already holds data.
func MigrateDownTo(ctx context.Context, pool *pgxpool.Pool, version int64) error {
	gooseDB := stdlib.OpenDBFromPool(pool)
	defer func() { _ = gooseDB.Close() }()
	if err := goose.SetDialect("postgres"); err != nil {
		return err
	}
	goose.SetBaseFS(migrationFiles)
	return goose.DownToContext(ctx, gooseDB, "migrations", version)
}

func MigrateUpTo(ctx context.Context, pool *pgxpool.Pool, version int64) error {
	gooseDB := stdlib.OpenDBFromPool(pool)
	defer func() { _ = gooseDB.Close() }()
	if err := goose.SetDialect("postgres"); err != nil {
		return err
	}
	goose.SetBaseFS(migrationFiles)
	return goose.UpToContext(ctx, gooseDB, "migrations", version)
}
