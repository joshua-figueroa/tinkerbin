package database

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database/sqlcgen"
)

type Beginner interface {
	Begin(context.Context) (pgx.Tx, error)
}

type transactionKey struct{}

func WithTransaction(ctx context.Context, tx pgx.Tx) context.Context {
	return context.WithValue(ctx, transactionKey{}, tx)
}

// ScopedPool joins the request transaction. Nested repository transactions
// use pgx savepoints, leaving the outer commit to the workshop runner.
type ScopedPool struct {
	Pool *pgxpool.Pool
}

func (pool ScopedPool) connection(ctx context.Context) interface {
	Beginner
	sqlcgen.DBTX
} {
	if tx, ok := ctx.Value(transactionKey{}).(pgx.Tx); ok {
		return tx
	}
	return pool.Pool
}

func (pool ScopedPool) Begin(ctx context.Context) (pgx.Tx, error) {
	return pool.connection(ctx).Begin(ctx)
}

func (pool ScopedPool) Exec(ctx context.Context, query string, args ...any) (pgconn.CommandTag, error) {
	return pool.connection(ctx).Exec(ctx, query, args...)
}

func (pool ScopedPool) Query(ctx context.Context, query string, args ...any) (pgx.Rows, error) {
	return pool.connection(ctx).Query(ctx, query, args...)
}

func (pool ScopedPool) QueryRow(ctx context.Context, query string, args ...any) pgx.Row {
	return pool.connection(ctx).QueryRow(ctx, query, args...)
}
