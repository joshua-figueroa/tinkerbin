package database_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
	"github.com/joshua-figueroa/tinkerbin/internal/database/databasetest"
)

var databaseTestPool *pgxpool.Pool

func TestMain(m *testing.M) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	pool, cleanup, err := databasetest.StartShared(ctx)
	cancel()
	if err != nil {
		fmt.Fprintf(os.Stderr, "start database test container: %v\n", err)
		os.Exit(1)
	}
	databaseTestPool = pool
	exitCode := m.Run()
	if err := cleanup(); err != nil {
		fmt.Fprintf(os.Stderr, "clean up database test container: %v\n", err)
		exitCode = 1
	}
	os.Exit(exitCode)
}

func TestMigrate_CreatesComponentsTable(t *testing.T) {
	databasetest.Truncate(t, databaseTestPool)
	if err := database.Migrate(context.Background(), databaseTestPool); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}
	var tableName string
	if err := databaseTestPool.QueryRow(context.Background(), "select to_regclass('public.components')::text").Scan(&tableName); err != nil {
		t.Fatalf("check components table: %v", err)
	}
	if tableName != "components" {
		t.Fatalf("components table = %q, want components", tableName)
	}
}

func TestMigrate_RejectsNegativeQuantity(t *testing.T) {
	databasetest.Truncate(t, databaseTestPool)
	_, err := databaseTestPool.Exec(context.Background(), `
		insert into components (name, category, quantity)
		values ('Invalid quantity', 'sensor', -1)
	`)
	var postgresError *pgconn.PgError
	if err == nil || !errors.As(err, &postgresError) || postgresError.Code != "23514" {
		t.Fatalf("insert with negative quantity error = %v, want check violation 23514", err)
	}
}
