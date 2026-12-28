package inventory

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database/sqlcgen"
)

type PostgresRepository struct {
	pool    *pgxpool.Pool
	queries *sqlcgen.Queries
}

func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{pool: pool, queries: sqlcgen.New(pool)}
}

func (repository *PostgresRepository) List(ctx context.Context, filter ListFilter) ([]Component, error) {
	rows, err := repository.queries.ListComponents(ctx, sqlcgen.ListComponentsParams{
		Query:      filter.Query,
		Pattern:    "%" + escapeLikePattern(filter.Query) + "%",
		Category:   string(filter.Category),
		PageLimit:  listLimit(filter.Limit),
		PageOffset: max(filter.Offset, 0),
	})
	if err != nil {
		return nil, fmt.Errorf("list components: %w", err)
	}
	components := make([]Component, 0, len(rows))
	for _, row := range rows {
		component, err := componentFromRow(row)
		if err != nil {
			return nil, err
		}
		components = append(components, component)
	}
	return components, nil
}

func (repository *PostgresRepository) Totals(ctx context.Context, filter ListFilter) (ListTotals, error) {
	rows, err := repository.queries.CountComponentsByCategory(ctx, sqlcgen.CountComponentsByCategoryParams{
		Query:   filter.Query,
		Pattern: "%" + escapeLikePattern(filter.Query) + "%",
	})
	if err != nil {
		return ListTotals{}, fmt.Errorf("count components: %w", err)
	}
	totals := ListTotals{KindsByCategory: make(map[Category]int64, len(rows))}
	for _, row := range rows {
		category := Category(row.Category)
		totals.KindsByCategory[category] = row.Kinds
		if filter.Category == "" || filter.Category == category {
			totals.Kinds += row.Kinds
			totals.Pieces += row.Pieces
		}
	}
	return totals, nil
}

func listLimit(requested int32) int32 {
	if requested <= 0 || requested > MaxListLimit {
		return MaxListLimit
	}
	return requested
}

func (repository *PostgresRepository) Get(ctx context.Context, id uuid.UUID) (Component, error) {
	row, err := repository.queries.GetComponent(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Component{}, ErrNotFound
	}
	if err != nil {
		return Component{}, fmt.Errorf("get component: %w", err)
	}
	return componentFromRow(row)
}

func (repository *PostgresRepository) Create(ctx context.Context, input ComponentInput) (Component, error) {
	input = input.Normalized()
	specs, err := json.Marshal(input.Specs)
	if err != nil {
		return Component{}, fmt.Errorf("encode component specs: %w", err)
	}
	row, err := repository.queries.CreateComponent(ctx, sqlcgen.CreateComponentParams{
		Name:         input.Name,
		Category:     string(input.Category),
		Manufacturer: input.Manufacturer,
		PartNumber:   input.PartNumber,
		Quantity:     input.Quantity,
		Location:     input.Location,
		Specs:        specs,
		Notes:        input.Notes,
	})
	if err != nil {
		return Component{}, fmt.Errorf("create component: %w", err)
	}
	return componentFromRow(row)
}

func (repository *PostgresRepository) Update(ctx context.Context, id uuid.UUID, input ComponentInput) (Component, error) {
	input = input.Normalized()
	specs, err := json.Marshal(input.Specs)
	if err != nil {
		return Component{}, fmt.Errorf("encode component specs: %w", err)
	}
	row, err := repository.queries.UpdateComponent(ctx, sqlcgen.UpdateComponentParams{
		Name:         input.Name,
		Category:     string(input.Category),
		Manufacturer: input.Manufacturer,
		PartNumber:   input.PartNumber,
		Location:     input.Location,
		Specs:        specs,
		Notes:        input.Notes,
		ID:           id,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return Component{}, ErrNotFound
	}
	if err != nil {
		return Component{}, fmt.Errorf("update component: %w", err)
	}
	return componentFromRow(row)
}

// Delete refuses with ErrInUse while a project holds parts taken from the
// component. Otherwise project lines that list it become parts to buy.
func (repository *PostgresRepository) Delete(ctx context.Context, id uuid.UUID) error {
	transaction, err := repository.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin component delete: %w", err)
	}
	// Rollback after a successful commit is a no-op.
	defer func() { _ = transaction.Rollback(context.WithoutCancel(ctx)) }()
	queries := repository.queries.WithTx(transaction)

	// Lock the component first, the same order a project stock change uses.
	if _, err := queries.LockComponent(ctx, id); errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	} else if err != nil {
		return fmt.Errorf("lock component for delete: %w", err)
	}
	componentID := pgtype.UUID{Bytes: id, Valid: true}
	held, err := queries.ComponentIsHeldByProject(ctx, componentID)
	if err != nil {
		return fmt.Errorf("check projects holding component: %w", err)
	}
	if held {
		return ErrInUse
	}
	if err := queries.DetachComponentFromProjects(ctx, id); err != nil {
		return fmt.Errorf("detach component from projects: %w", err)
	}
	if _, err := queries.DeleteComponent(ctx, id); err != nil {
		return fmt.Errorf("delete component: %w", err)
	}
	if err := transaction.Commit(ctx); err != nil {
		return fmt.Errorf("commit component delete: %w", err)
	}
	return nil
}

func (repository *PostgresRepository) AdjustQuantity(ctx context.Context, id uuid.UUID, delta int32) (Component, error) {
	row, err := repository.queries.AdjustComponentQuantity(ctx, sqlcgen.AdjustComponentQuantityParams{Delta: delta, ID: id})
	if errors.Is(err, pgx.ErrNoRows) {
		exists, existsErr := repository.queries.ComponentExists(ctx, id)
		if existsErr != nil {
			return Component{}, fmt.Errorf("check component after quantity adjustment: %w", existsErr)
		}
		if !exists {
			return Component{}, ErrNotFound
		}
		return Component{}, ErrInsufficientQuantity
	}
	if err != nil {
		return Component{}, fmt.Errorf("adjust component quantity: %w", err)
	}
	return componentFromRow(row)
}

func componentFromRow(row sqlcgen.Component) (Component, error) {
	var specs map[string]any
	if err := json.Unmarshal(row.Specs, &specs); err != nil {
		return Component{}, fmt.Errorf("decode component specs: %w", err)
	}
	if specs == nil {
		specs = map[string]any{}
	}
	return Component{
		ID:           row.ID,
		Name:         row.Name,
		Category:     Category(row.Category),
		Manufacturer: row.Manufacturer,
		PartNumber:   row.PartNumber,
		Quantity:     row.Quantity,
		Location:     row.Location,
		Specs:        specs,
		Notes:        row.Notes,
		CreatedAt:    row.CreatedAt.Time.UTC(),
		UpdatedAt:    row.UpdatedAt.Time.UTC(),
	}, nil
}

var _ Repository = (*PostgresRepository)(nil)
