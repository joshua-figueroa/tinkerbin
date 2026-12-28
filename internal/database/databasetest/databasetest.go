package databasetest

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
	"github.com/testcontainers/testcontainers-go/modules/postgres"
)

func Start(t *testing.T) *pgxpool.Pool {
	t.Helper()
	ctx := context.Background()
	pool, cleanup, err := StartShared(ctx)
	if err != nil {
		t.Fatalf("start shared postgres test database: %v", err)
	}
	t.Cleanup(func() {
		if err := cleanup(); err != nil {
			t.Errorf("clean up postgres test database: %v", err)
		}
	})
	return pool
}

// StartShared starts one migrated Postgres instance for a test group.
// The caller owns cleanup and should truncate data between test cases.
func StartShared(ctx context.Context) (*pgxpool.Pool, func() error, error) {
	container, err := postgres.Run(
		ctx,
		"postgres:18-alpine",
		postgres.WithDatabase("tinkerbin"),
		postgres.WithUsername("tinkerbin"),
		postgres.WithPassword("tinkerbin"),
		postgres.BasicWaitStrategies(),
	)
	if err != nil {
		return nil, nil, err
	}
	databaseURL, err := container.ConnectionString(ctx, "sslmode=disable")
	if err != nil {
		_ = container.Terminate(ctx)
		return nil, nil, err
	}
	pool, err := database.Open(ctx, databaseURL)
	if err != nil {
		_ = container.Terminate(ctx)
		return nil, nil, err
	}
	if err := database.Migrate(ctx, pool); err != nil {
		pool.Close()
		_ = container.Terminate(ctx)
		return nil, nil, err
	}
	cleanup := func() error {
		pool.Close()
		cleanupContext, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		return container.Terminate(cleanupContext)
	}
	return pool, cleanup, nil
}

func Truncate(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), "TRUNCATE TABLE projects, components, ai_providers RESTART IDENTITY CASCADE"); err != nil {
		t.Fatalf("truncate test database: %v", err)
	}
}
