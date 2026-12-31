package workshop

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
)

const sweepTimeout = 75 * time.Second

// Expirer removes expired hosted workshops through the restricted cleanup login. It connects afresh
// for each sweep, so a suspended or restarted database costs one sweep at most.
type Expirer struct {
	DatabaseURL string
	Interval    time.Duration
}

// Check reports whether the cleanup login can connect and holds only the grants it should.
func (expirer Expirer) Check(ctx context.Context) error {
	pool, err := expirer.open(ctx)
	if err != nil {
		return err
	}
	pool.Close()
	return nil
}

// Run sweeps straight away and then on every interval until the context ends. A failed sweep is
// logged and left for the next one.
func (expirer Expirer) Run(ctx context.Context) {
	tick := time.NewTicker(expirer.Interval)
	defer tick.Stop()
	for {
		if err := expirer.sweep(ctx); err != nil && ctx.Err() == nil {
			slog.Warn("hosted workshop expiry sweep failed", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func (expirer Expirer) open(ctx context.Context) (*pgxpool.Pool, error) {
	pool, err := database.OpenHosted(ctx, expirer.DatabaseURL, "expire")
	if err != nil {
		return nil, err
	}
	if err := database.VerifyHosted(ctx, pool, true); err != nil {
		pool.Close()
		return nil, err
	}
	return pool, nil
}

func (expirer Expirer) sweep(ctx context.Context) (err error) {
	// Unlike a request handler, a panic in this goroutine would take the web server down with it.
	defer func() {
		if recovered := recover(); recovered != nil {
			err = fmt.Errorf("purge expired workshops: panic of type %T", recovered)
		}
	}()
	ctx, cancel := context.WithTimeout(ctx, sweepTimeout)
	defer cancel()
	pool, err := expirer.open(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()
	var purged, overdueSeconds, remainingSlots int64
	err = pool.QueryRow(ctx, "select purged, overdue_seconds, remaining_slots from public.tinkerbin_purge()").
		Scan(&purged, &overdueSeconds, &remainingSlots)
	if err != nil {
		return purgeError(err)
	}
	slog.Info("hosted workshop expiry sweep completed", "purged", purged,
		"oldest_overdue_seconds", overdueSeconds, "remaining_slots", remainingSlots)
	return nil
}

// purgeError keeps connection details and row contents, which driver errors can carry, out of the logs.
func purgeError(err error) error {
	var pgError *pgconn.PgError
	switch {
	case errors.As(err, &pgError):
		return fmt.Errorf("purge expired workshops: SQLSTATE %s", pgError.Code)
	case errors.Is(err, context.DeadlineExceeded):
		return errors.New("purge expired workshops: timed out")
	default:
		return errors.New("purge expired workshops: database connection failed")
	}
}
