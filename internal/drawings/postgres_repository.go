package drawings

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
	"github.com/joshua-figueroa/tinkerbin/internal/database/sqlcgen"
	"github.com/joshua-figueroa/tinkerbin/internal/fritzing"
)

const foreignKeyViolation = "23503"

type PostgresRepository struct {
	queries *sqlcgen.Queries
}

func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{queries: sqlcgen.New(database.ScopedPool{Pool: pool})}
}

func (repository *PostgresRepository) List(ctx context.Context) ([]Drawing, error) {
	rows, err := repository.queries.ListComponentDrawings(ctx)
	if err != nil {
		return nil, fmt.Errorf("list component drawings: %w", err)
	}
	drawings := make([]Drawing, 0, len(rows))
	for _, row := range rows {
		drawing, err := drawingFromRow(row)
		if err != nil {
			return nil, err
		}
		drawings = append(drawings, drawing)
	}
	return drawings, nil
}

func (repository *PostgresRepository) Save(ctx context.Context, componentID uuid.UUID, source Source, drawing fritzing.Drawing) (Drawing, error) {
	return repository.SaveWithNotes(ctx, componentID, source, "", drawing)
}

func (repository *PostgresRepository) SaveWithNotes(ctx context.Context, componentID uuid.UUID, source Source, sourceNotes string, drawing fritzing.Drawing) (Drawing, error) {
	pins, err := json.Marshal(drawing.Pins)
	if err != nil {
		return Drawing{}, fmt.Errorf("encode drawing pins: %w", err)
	}
	row, err := repository.queries.SaveComponentDrawing(ctx, sqlcgen.SaveComponentDrawingParams{
		ComponentID: componentID, Title: drawing.Title, Source: string(source), Svg: drawing.SVG,
		Width: drawing.Width, Height: drawing.Height, Pins: pins, SourceNotes: sourceNotes,
	})
	var databaseError *pgconn.PgError
	if errors.Is(err, pgx.ErrNoRows) || errors.As(err, &databaseError) && databaseError.Code == foreignKeyViolation {
		return Drawing{}, ErrComponentNotFound
	}
	if err != nil {
		return Drawing{}, fmt.Errorf("save component drawing: %w", err)
	}
	return drawingFromRow(sqlcgen.ListComponentDrawingsRow(row))
}

func (repository *PostgresRepository) SVG(ctx context.Context, componentID uuid.UUID) ([]byte, error) {
	svg, err := repository.queries.GetComponentDrawingSVG(ctx, componentID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("get component drawing picture: %w", err)
	}
	return svg, nil
}

func (repository *PostgresRepository) Delete(ctx context.Context, componentID uuid.UUID) error {
	if err := repository.queries.DeleteComponentDrawing(ctx, componentID); err != nil {
		return fmt.Errorf("delete component drawing: %w", err)
	}
	return nil
}

// PinNames returns the pins of every component that has a drawing.
func (repository *PostgresRepository) PinNames(ctx context.Context) (map[uuid.UUID][]string, error) {
	drawings, err := repository.List(ctx)
	if err != nil {
		return nil, err
	}
	names := make(map[uuid.UUID][]string, len(drawings))
	for _, drawing := range drawings {
		for _, pin := range drawing.Pins {
			names[drawing.ComponentID] = append(names[drawing.ComponentID], pin.Name)
		}
	}
	return names, nil
}

func drawingFromRow(row sqlcgen.ListComponentDrawingsRow) (Drawing, error) {
	drawing := Drawing{
		ComponentID: row.ComponentID, Title: row.Title, Source: Source(row.Source),
		SourceNotes: row.SourceNotes, Width: row.Width, Height: row.Height, CreatedAt: row.CreatedAt.Time,
	}
	if err := json.Unmarshal(row.Pins, &drawing.Pins); err != nil {
		return Drawing{}, fmt.Errorf("decode drawing pins: %w", err)
	}
	return drawing, nil
}
