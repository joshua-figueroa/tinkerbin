package databasetest

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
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
//
// Each instance is a throwaway cluster in a temporary directory, so tests never
// reach the development database or leave roles behind in it.
func StartShared(ctx context.Context) (*pgxpool.Pool, func() error, error) {
	directory, stopPostgres, err := startPostgres(ctx)
	if err != nil {
		return nil, nil, err
	}
	pool, err := database.Open(ctx, fmt.Sprintf("host='%s' user=tinkerbin dbname=postgres sslmode=disable", directory))
	if err != nil {
		return nil, nil, errors.Join(err, stopPostgres())
	}
	if err := database.Migrate(ctx, pool); err != nil {
		pool.Close()
		return nil, nil, errors.Join(err, stopPostgres())
	}
	cleanup := func() error {
		pool.Close()
		return stopPostgres()
	}
	return pool, cleanup, nil
}

func startPostgres(ctx context.Context) (string, func() error, error) {
	for _, program := range []string{"initdb", "pg_ctl"} {
		if _, err := exec.LookPath(program); err != nil {
			return "", nil, fmt.Errorf("install PostgreSQL 18 and add its bin directory to PATH: %w", err)
		}
	}
	directory, err := os.MkdirTemp("", "tinkerbin-")
	if err != nil {
		return "", nil, fmt.Errorf("create postgres test directory: %w", err)
	}
	data := filepath.Join(directory, "data")

	err = run(ctx, "initdb", "--pgdata", data, "--username", "tinkerbin", "--auth", "trust", "--no-sync",
		"--encoding", "UTF8", "--locale", "C", "--locale-provider", "builtin", "--builtin-locale", "C.UTF-8")
	if err != nil {
		return "", nil, errors.Join(err, os.RemoveAll(directory))
	}
	// Listening only on a socket in the test directory lets packages run in parallel without port clashes.
	options := fmt.Sprintf("-F -c listen_addresses='' -k '%s'", directory)
	err = run(ctx, "pg_ctl", "start", "--wait", "--pgdata", data, "--log", filepath.Join(directory, "log"), "--options", options)
	if err != nil {
		log, _ := os.ReadFile(filepath.Join(directory, "log"))
		return "", nil, errors.Join(fmt.Errorf("%w\n%s", err, log), os.RemoveAll(directory))
	}
	stop := func() error {
		err := run(context.Background(), "pg_ctl", "stop", "--wait", "--mode", "immediate", "--pgdata", data)
		return errors.Join(err, os.RemoveAll(directory))
	}
	return directory, stop, nil
}

func run(ctx context.Context, program string, args ...string) error {
	command := exec.CommandContext(ctx, program, args...)
	// Without a locale, Postgres on macOS refuses to start ("postmaster became multithreaded").
	command.Env = append(os.Environ(), "LC_ALL=C")
	if output, err := command.CombinedOutput(); err != nil {
		return fmt.Errorf("run %s: %w\n%s", program, err, output)
	}
	return nil
}

func Truncate(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), "TRUNCATE TABLE projects, components, ai_providers RESTART IDENTITY CASCADE"); err != nil {
		t.Fatalf("truncate test database: %v", err)
	}
}
