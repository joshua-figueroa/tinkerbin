package inventory

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
	"github.com/joshua-figueroa/tinkerbin/internal/database/sqlcgen"
)

type PostgresRepository struct {
	pool    database.Beginner
	queries *sqlcgen.Queries
}

func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{pool: database.ScopedPool{Pool: pool}, queries: sqlcgen.New(database.ScopedPool{Pool: pool})}
}

func (repository *PostgresRepository) List(ctx context.Context, filter ListFilter) ([]Component, error) {
	rows, err := repository.queries.ListComponents(ctx, sqlcgen.ListComponentsParams{
		Query:      filter.Query,
		Pattern:    "%" + escapeLikePattern(filter.Query) + "%",
		Category:   string(filter.Category),
		InPlace:    filter.Place != nil,
		Place:      placeOrEmpty(filter.Place),
		PageLimit:  listLimit(filter.Limit),
		PageOffset: max(filter.Offset, 0),
	})
	if err != nil {
		return nil, fmt.Errorf("list components: %w", err)
	}
	componentIDs := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		componentIDs = append(componentIDs, row.ID)
	}
	stockRows, err := repository.queries.ListStockForComponents(ctx, componentIDs)
	if err != nil {
		return nil, fmt.Errorf("list component stock: %w", err)
	}
	stockByComponent := make(map[uuid.UUID][]StockLine, len(rows))
	for _, stockRow := range stockRows {
		stockByComponent[stockRow.ComponentID] = append(stockByComponent[stockRow.ComponentID], StockLine{Location: stockRow.Location, Quantity: stockRow.Quantity})
	}
	components := make([]Component, 0, len(rows))
	for _, row := range rows {
		component, err := componentFromRow(row, stockByComponent[row.ID])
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
		InPlace: filter.Place != nil,
		Place:   placeOrEmpty(filter.Place),
	})
	if err != nil {
		return ListTotals{}, fmt.Errorf("count components: %w", err)
	}
	placeRows, err := repository.queries.CountComponentsByPlace(ctx, sqlcgen.CountComponentsByPlaceParams{
		Query:    filter.Query,
		Pattern:  "%" + escapeLikePattern(filter.Query) + "%",
		Category: string(filter.Category),
	})
	if err != nil {
		return ListTotals{}, fmt.Errorf("count components by place: %w", err)
	}
	totals := ListTotals{
		KindsByCategory: make(map[Category]int64, len(rows)),
		KindsByPlace:    make([]PlaceCount, 0, len(placeRows)),
	}
	for _, row := range placeRows {
		totals.KindsByPlace = append(totals.KindsByPlace, PlaceCount{Location: row.Location, Kinds: row.Kinds})
	}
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

func placeOrEmpty(place *string) string {
	if place == nil {
		return ""
	}
	return *place
}

func listLimit(requested int32) int32 {
	if requested <= 0 || requested > MaxListLimit {
		return MaxListLimit
	}
	return requested
}

func (repository *PostgresRepository) Get(ctx context.Context, id uuid.UUID) (Component, error) {
	return loadComponent(ctx, repository.queries, id)
}

func loadComponent(ctx context.Context, queries *sqlcgen.Queries, id uuid.UUID) (Component, error) {
	row, err := queries.GetComponent(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Component{}, ErrNotFound
	}
	if err != nil {
		return Component{}, fmt.Errorf("get component: %w", err)
	}
	stockRows, err := queries.ListStockForComponents(ctx, []uuid.UUID{id})
	if err != nil {
		return Component{}, fmt.Errorf("list component stock: %w", err)
	}
	stock := make([]StockLine, 0, len(stockRows))
	for _, stockRow := range stockRows {
		stock = append(stock, StockLine{Location: stockRow.Location, Quantity: stockRow.Quantity})
	}
	return componentFromRow(row, stock)
}

func (repository *PostgresRepository) Create(ctx context.Context, input ComponentInput) (Component, error) {
	input = input.Normalized()
	specs, err := json.Marshal(input.Specs)
	if err != nil {
		return Component{}, fmt.Errorf("encode component specs: %w", err)
	}
	var created Component
	err = repository.inTransaction(ctx, func(queries *sqlcgen.Queries) error {
		row, err := queries.CreateComponent(ctx, sqlcgen.CreateComponentParams{
			Name:         input.Name,
			Category:     string(input.Category),
			Manufacturer: input.Manufacturer,
			PartNumber:   input.PartNumber,
			Specs:        specs,
			Notes:        input.Notes,
		})
		if err != nil {
			return fmt.Errorf("create component: %w", err)
		}
		for _, line := range input.StartingStock() {
			err = queries.AddComponentStock(ctx, sqlcgen.AddComponentStockParams{ComponentID: row.ID, Location: line.Location, Quantity: line.Quantity})
			if err != nil {
				return fmt.Errorf("create component stock: %w", err)
			}
		}
		created, err = loadComponent(ctx, queries, row.ID)
		return err
	})
	if err != nil {
		return Component{}, repository.nameTakenOr(ctx, input.Name, err)
	}
	return created, nil
}

func (repository *PostgresRepository) Update(ctx context.Context, id uuid.UUID, input ComponentInput) (Component, error) {
	input = input.Normalized()
	specs, err := json.Marshal(input.Specs)
	if err != nil {
		return Component{}, fmt.Errorf("encode component specs: %w", err)
	}
	var updated Component
	err = repository.inTransaction(ctx, func(queries *sqlcgen.Queries) error {
		_, err := queries.UpdateComponent(ctx, sqlcgen.UpdateComponentParams{
			Name: input.Name, Category: string(input.Category), Manufacturer: input.Manufacturer,
			PartNumber: input.PartNumber, Specs: specs, Notes: input.Notes, ID: id,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("update component: %w", err)
		}
		updated, err = loadComponent(ctx, queries, id)
		return err
	})
	if err != nil {
		return Component{}, repository.nameTakenOr(ctx, input.Name, err)
	}
	return updated, nil
}

func (repository *PostgresRepository) nameTakenOr(ctx context.Context, name string, err error) error {
	var postgresError *pgconn.PgError
	if !errors.As(err, &postgresError) || postgresError.ConstraintName != "components_name_unique_idx" {
		return err
	}
	existingID, lookupErr := repository.queries.GetComponentIDByName(ctx, name)
	if lookupErr != nil {
		return fmt.Errorf("find component with the same name: %w", lookupErr)
	}
	return &NameTakenError{ExistingID: existingID}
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

func (repository *PostgresRepository) AdjustQuantity(ctx context.Context, id uuid.UUID, location string, delta int32) (Component, error) {
	location = strings.TrimSpace(location)
	return repository.changeStock(ctx, id, func(queries *sqlcgen.Queries, total int32) error {
		if delta > 0 {
			if total+delta > MaxQuantity {
				return ErrInsufficientQuantity
			}
			err := queries.AddComponentStock(ctx, sqlcgen.AddComponentStockParams{ComponentID: id, Location: location, Quantity: delta})
			if err != nil {
				return fmt.Errorf("add component stock: %w", err)
			}
			return nil
		}
		return takeStock(ctx, queries, id, location, -delta)
	})
}

func (repository *PostgresRepository) MoveStock(ctx context.Context, id uuid.UUID, move StockMove) (Component, error) {
	move = move.Normalized()
	return repository.changeStock(ctx, id, func(queries *sqlcgen.Queries, _ int32) error {
		stockRows, err := queries.ListStockForComponents(ctx, []uuid.UUID{id})
		if err != nil {
			return fmt.Errorf("list component stock: %w", err)
		}
		for _, stockRow := range stockRows {
			if stockRow.Location != move.From {
				continue
			}
			if stockRow.Quantity == 0 {
				err := queries.RenameComponentStockLocation(ctx, sqlcgen.RenameComponentStockLocationParams{
					NewLocation: move.To, ComponentID: id, Location: move.From,
				})
				if err != nil {
					return fmt.Errorf("rename component stock location: %w", err)
				}
				return nil
			}
			if move.Quantity < 1 {
				return &ValidationError{Fields: map[string]string{"quantity": "must be at least 1"}}
			}
			if err := takeStock(ctx, queries, id, move.From, move.Quantity); err != nil {
				return err
			}
			err := queries.AddComponentStock(ctx, sqlcgen.AddComponentStockParams{ComponentID: id, Location: move.To, Quantity: move.Quantity})
			if err != nil {
				return fmt.Errorf("add moved component stock: %w", err)
			}
			return nil
		}
		return &ValidationError{Fields: map[string]string{"from": "is not a place this component is in"}}
	})
}

func takeStock(ctx context.Context, queries *sqlcgen.Queries, id uuid.UUID, location string, quantity int32) error {
	taken, err := queries.TakeComponentStock(ctx, sqlcgen.TakeComponentStockParams{Quantity: quantity, ComponentID: id, Location: location})
	if err != nil {
		return fmt.Errorf("take component stock: %w", err)
	}
	if taken == 0 {
		return ErrInsufficientQuantity
	}
	return nil
}

// change runs with the component locked and is given the total in stock.
func (repository *PostgresRepository) changeStock(ctx context.Context, id uuid.UUID, change func(queries *sqlcgen.Queries, total int32) error) (Component, error) {
	var component Component
	err := repository.inTransaction(ctx, func(queries *sqlcgen.Queries) error {
		locked, err := queries.LockComponent(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("lock component: %w", err)
		}
		if err := change(queries, locked.Quantity); err != nil {
			return err
		}
		if err := queries.PruneEmptyComponentStock(ctx, id); err != nil {
			return fmt.Errorf("prune empty component stock: %w", err)
		}
		component, err = loadComponent(ctx, queries, id)
		return err
	})
	return component, err
}

func (repository *PostgresRepository) inTransaction(ctx context.Context, work func(*sqlcgen.Queries) error) error {
	transaction, err := repository.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin component transaction: %w", err)
	}
	// Rollback after a successful commit is a no-op.
	defer func() { _ = transaction.Rollback(context.WithoutCancel(ctx)) }()
	if err := work(repository.queries.WithTx(transaction)); err != nil {
		return err
	}
	if err := transaction.Commit(ctx); err != nil {
		return fmt.Errorf("commit component transaction: %w", err)
	}
	return nil
}

func componentFromRow(row sqlcgen.Component, stock []StockLine) (Component, error) {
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
		Stock:        stock,
		Specs:        specs,
		Notes:        row.Notes,
		CreatedAt:    row.CreatedAt.Time.UTC(),
		UpdatedAt:    row.UpdatedAt.Time.UTC(),
	}, nil
}

var _ Repository = (*PostgresRepository)(nil)
