package inventory

import (
	"context"
	"fmt"

	"github.com/google/uuid"
)

type IdeasComponent struct {
	ID         uuid.UUID
	Name       string
	Category   Category
	PartNumber string
	Quantity   int32
}

func (repository *PostgresRepository) HasIdeasStock(ctx context.Context) (bool, error) {
	stocked, err := repository.queries.HasIdeasStock(ctx)
	if err != nil {
		return false, fmt.Errorf("check stock for ideas: %w", err)
	}
	return stocked, nil
}

func (repository *PostgresRepository) ListIdeasStock(ctx context.Context) ([]IdeasComponent, error) {
	rows, err := repository.queries.ListIdeasStock(ctx)
	if err != nil {
		return nil, fmt.Errorf("list stock for ideas: %w", err)
	}
	components := make([]IdeasComponent, 0, len(rows))
	for _, row := range rows {
		components = append(components, IdeasComponent{
			ID: row.ID, Name: row.Name, Category: Category(row.Category), PartNumber: row.PartNumber, Quantity: row.Quantity,
		})
	}
	return components, nil
}
