package inventory

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database/sqlcgen"
)

type PostgresRepository struct {
	queries *sqlcgen.Queries
}

func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{queries: sqlcgen.New(pool)}
}

func (repository *PostgresRepository) List(ctx context.Context, filter ListFilter) ([]Component, error) {
	rows, err := repository.queries.ListComponents(ctx, sqlcgen.ListComponentsParams{
		Query:    filter.Query,
		Pattern:  "%" + escapeLikePattern(filter.Query) + "%",
		Category: string(filter.Category),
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
		Quantity:     input.Quantity,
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

func (repository *PostgresRepository) Delete(ctx context.Context, id uuid.UUID) error {
	rowsAffected, err := repository.queries.DeleteComponent(ctx, id)
	if err != nil {
		return fmt.Errorf("delete component: %w", err)
	}
	if rowsAffected == 0 {
		return ErrNotFound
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
