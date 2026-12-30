package ideas

import (
	"context"
	"encoding/json"
	"errors"
	"slices"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
	"github.com/joshua-figueroa/tinkerbin/internal/database/sqlcgen"
)

type PostgresRepository struct {
	queries *sqlcgen.Queries
}

func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{queries: sqlcgen.New(database.ScopedPool{Pool: pool})}
}

func (r *PostgresRepository) SaveGeneration(ctx context.Context, result Result) error {
	if len(result.Ideas) == 0 {
		return errors.New("cannot save an empty idea generation")
	}
	stored := slices.Clone(result.Ideas)
	for i := range stored {
		stored[i].ID = uuid.NewString()
	}
	data, err := json.Marshal(stored)
	if err != nil {
		return err
	}
	return r.queries.InsertIdeaGeneration(ctx, sqlcgen.InsertIdeaGenerationParams{
		Ideas:            data,
		InventoryLimited: result.InventoryLimited,
	})
}

func (r *PostgresRepository) DeleteIdea(ctx context.Context, generationID, ideaID uuid.UUID) error {
	return r.queries.DeleteIdea(ctx, sqlcgen.DeleteIdeaParams{GenerationID: generationID, IdeaID: ideaID})
}

func (r *PostgresRepository) ListGenerations(ctx context.Context, before *uuid.UUID) (HistoryPage, error) {
	var rows []sqlcgen.IdeaGeneration
	var err error
	if before == nil {
		rows, err = r.queries.ListIdeaGenerations(ctx)
	} else {
		rows, err = r.queries.ListOlderIdeaGenerations(ctx, *before)
	}
	if err != nil {
		return HistoryPage{}, err
	}

	// Both queries fetch one extra row to detect an older page.
	const pageSize = 20
	var page HistoryPage
	if len(rows) > pageSize {
		rows = rows[:pageSize]
		page.NextCursor = &rows[pageSize-1].ID
	}
	page.Generations = make([]Generation, len(rows))
	for i, row := range rows {
		g := &page.Generations[i]
		g.ID = row.ID
		g.CreatedAt = row.CreatedAt.Time
		g.InventoryLimited = row.InventoryLimited
		if err := json.Unmarshal(row.Ideas, &g.Ideas); err != nil {
			return HistoryPage{}, err
		}
	}
	return page, nil
}
