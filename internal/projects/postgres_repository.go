package projects

import (
	"context"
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
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
)

const uniqueViolation = "23505"

type PostgresRepository struct {
	pool    database.Beginner
	queries *sqlcgen.Queries
}

func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{pool: database.ScopedPool{Pool: pool}, queries: sqlcgen.New(database.ScopedPool{Pool: pool})}
}

func (repository *PostgresRepository) List(ctx context.Context) ([]Summary, error) {
	rows, err := repository.queries.ListProjectSummaries(ctx)
	if err != nil {
		return nil, fmt.Errorf("list projects: %w", err)
	}
	summaries := make([]Summary, 0, len(rows))
	for _, row := range rows {
		summaries = append(summaries, Summary{
			ID: row.ID, Title: row.Title, Difficulty: Difficulty(row.Difficulty), Status: Status(row.Status),
			PartCount: row.PartCount, HoldsParts: row.HoldsParts, UpdatedAt: row.UpdatedAt.Time.UTC(),
		})
	}
	return summaries, nil
}

func (repository *PostgresRepository) Get(ctx context.Context, id uuid.UUID) (Project, error) {
	return loadProject(ctx, repository.queries, id)
}

func (repository *PostgresRepository) Create(ctx context.Context, input CreateInput) (Project, error) {
	input = input.Normalized()
	if err := input.Validate(); err != nil {
		return Project{}, err
	}
	var created Project
	err := repository.inTransaction(ctx, func(queries *sqlcgen.Queries) error {
		row, err := queries.CreateProject(ctx, sqlcgen.CreateProjectParams{
			Title: input.Title, Description: input.Description, Difficulty: string(input.Difficulty),
		})
		if err != nil {
			return fmt.Errorf("create project: %w", err)
		}
		unknownComponents := make(map[string]string)
		for index, part := range input.Parts {
			// Stock is not checked: it may have changed since the idea was generated.
			component, err := queries.GetComponent(ctx, part.ComponentID)
			if errors.Is(err, pgx.ErrNoRows) {
				unknownComponents[fmt.Sprintf("parts[%d].component_id", index)] = "is no longer in your inventory"
				continue
			}
			if err != nil {
				return fmt.Errorf("look up component for project part: %w", err)
			}
			if err := queries.CreateProjectPart(ctx, sqlcgen.CreateProjectPartParams{
				ProjectID: row.ID, ComponentID: nullableUUID(&component.ID), Name: component.Name, QuantityNeeded: part.Quantity,
			}); err != nil {
				return fmt.Errorf("create project part: %w", err)
			}
		}
		if len(unknownComponents) > 0 {
			return &ValidationError{Fields: unknownComponents}
		}
		for _, purchase := range input.Purchases {
			if err := queries.CreateProjectPart(ctx, sqlcgen.CreateProjectPartParams{
				ProjectID: row.ID, Name: purchase.Name, QuantityNeeded: purchase.Quantity,
			}); err != nil {
				return fmt.Errorf("create project purchase: %w", err)
			}
		}
		created, err = loadProject(ctx, queries, row.ID)
		return err
	})
	return created, err
}

func (repository *PostgresRepository) UpdateDetails(ctx context.Context, id uuid.UUID, input DetailsInput) (Project, error) {
	input = input.Normalized()
	if err := input.Validate(); err != nil {
		return Project{}, err
	}
	return repository.change(ctx, id, input.Version, func(queries *sqlcgen.Queries) (bool, error) {
		err := queries.UpdateProjectDetails(ctx, sqlcgen.UpdateProjectDetailsParams{
			Title: input.Title, Description: input.Description, Difficulty: string(input.Difficulty),
			Status: string(input.Status), Notes: input.Notes, ID: id,
		})
		if err != nil {
			return false, fmt.Errorf("update project details: %w", err)
		}
		return true, nil
	})
}

func (repository *PostgresRepository) Delete(ctx context.Context, id uuid.UUID, returnParts *bool) error {
	return repository.inTransaction(ctx, func(queries *sqlcgen.Queries) error {
		if _, err := lockProject(ctx, queries, id); err != nil {
			return err
		}
		stock, err := queries.LockProjectStock(ctx, id)
		if err != nil {
			return fmt.Errorf("lock project stock: %w", err)
		}
		holdsParts := false
		for _, line := range stock {
			holdsParts = holdsParts || line.QuantityTaken > 0
		}
		if holdsParts && returnParts == nil {
			return ErrHoldsParts
		}
		if holdsParts && *returnParts {
			if err := returnStock(ctx, queries, id, stock); err != nil {
				return err
			}
		}
		if err := queries.DeleteProject(ctx, id); err != nil {
			return fmt.Errorf("delete project: %w", err)
		}
		return nil
	})
}

func (repository *PostgresRepository) AddPart(ctx context.Context, id uuid.UUID, input NewPartInput) (Project, error) {
	input.Name = strings.TrimSpace(input.Name)
	if err := input.Validate(); err != nil {
		return Project{}, err
	}
	return repository.change(ctx, id, input.Version, func(queries *sqlcgen.Queries) (bool, error) {
		count, err := queries.CountProjectParts(ctx, id)
		if err != nil {
			return false, fmt.Errorf("count project parts: %w", err)
		}
		if count >= maxPartsPerProject {
			return false, &ValidationError{Fields: map[string]string{"parts": fmt.Sprintf("must have at most %d lines", maxPartsPerProject)}}
		}
		name := input.Name
		if input.ComponentID != nil {
			component, err := queries.GetComponent(ctx, *input.ComponentID)
			if errors.Is(err, pgx.ErrNoRows) {
				return false, &ValidationError{Fields: map[string]string{"component_id": "is not in your inventory"}}
			}
			if err != nil {
				return false, fmt.Errorf("look up component for project part: %w", err)
			}
			name = component.Name
		}
		err = queries.CreateProjectPart(ctx, sqlcgen.CreateProjectPartParams{
			ProjectID: id, ComponentID: nullableUUID(input.ComponentID), Name: name, QuantityNeeded: input.Quantity,
		})
		if isUniqueViolation(err) {
			return false, &ValidationError{Fields: map[string]string{"component_id": "is already in this project"}}
		}
		if err != nil {
			return false, fmt.Errorf("create project part: %w", err)
		}
		return true, nil
	})
}

func (repository *PostgresRepository) ChangePart(ctx context.Context, id, partID uuid.UUID, change PartChange) (Project, error) {
	change.Name = strings.TrimSpace(change.Name)
	return repository.change(ctx, id, change.Version, func(queries *sqlcgen.Queries) (bool, error) {
		part, err := lockPart(ctx, queries, id, partID)
		if err != nil {
			return false, err
		}
		fields := make(map[string]string)
		validateQuantity(fields, "quantity", change.Quantity)
		name := part.Name
		if !part.ComponentID.Valid {
			// Only a part to buy has a name of its own. Leaving it out keeps the name.
			if change.Name != "" {
				name = change.Name
			}
			validatePartName(fields, "name", name)
		} else if change.Name != "" {
			fields["name"] = "is taken from the component and can't be changed here"
		}
		if err := validationResult(fields); err != nil {
			return false, err
		}
		if change.Quantity < part.QuantityTaken {
			return false, ErrPartHeld
		}
		if err := queries.UpdateProjectPart(ctx, sqlcgen.UpdateProjectPartParams{Name: name, QuantityNeeded: change.Quantity, ID: partID}); err != nil {
			return false, fmt.Errorf("update project part: %w", err)
		}
		return true, nil
	})
}

func (repository *PostgresRepository) RemovePart(ctx context.Context, id, partID uuid.UUID, version int32) (Project, error) {
	return repository.change(ctx, id, version, func(queries *sqlcgen.Queries) (bool, error) {
		part, err := lockPart(ctx, queries, id, partID)
		if err != nil {
			return false, err
		}
		if part.QuantityTaken > 0 {
			return false, ErrPartHeld
		}
		if err := queries.DeleteProjectPart(ctx, partID); err != nil {
			return false, fmt.Errorf("delete project part: %w", err)
		}
		return true, nil
	})
}

func (repository *PostgresRepository) AddPartToInventory(ctx context.Context, id, partID uuid.UUID, input AddToInventoryInput) (Project, error) {
	return repository.change(ctx, id, input.Version, func(queries *sqlcgen.Queries) (bool, error) {
		part, err := lockPart(ctx, queries, id, partID)
		if err != nil {
			return false, err
		}
		if part.ComponentID.Valid {
			return false, &ValidationError{Fields: map[string]string{"part": "is already an inventory part"}}
		}
		var component sqlcgen.Component
		if input.ComponentID != nil {
			// Linking a component that already exists leaves its stock alone.
			component, err = queries.GetComponent(ctx, *input.ComponentID)
			if errors.Is(err, pgx.ErrNoRows) {
				return false, &ValidationError{Fields: map[string]string{"component_id": "is not in your inventory"}}
			}
			if err != nil {
				return false, fmt.Errorf("look up component to link: %w", err)
			}
		} else {
			componentInput := inventory.ComponentInput{Name: input.Name, Category: input.Category, Stock: []inventory.StockLine{{Quantity: input.Quantity}}}.Normalized()
			if err := componentInput.Validate(); err != nil {
				var inventoryError *inventory.ValidationError
				if errors.As(err, &inventoryError) {
					// This form has one quantity, not a list of places.
					if message, ok := inventoryError.Fields["stock.0.quantity"]; ok {
						delete(inventoryError.Fields, "stock.0.quantity")
						inventoryError.Fields["quantity"] = message
					}
					return false, &ValidationError{Fields: inventoryError.Fields}
				}
				return false, err
			}
			component, err = queries.CreateComponent(ctx, sqlcgen.CreateComponentParams{
				Name: componentInput.Name, Category: string(componentInput.Category), Specs: []byte("{}"),
			})
			if isUniqueViolation(err) {
				return false, &ValidationError{Fields: map[string]string{"name": "is already in your inventory. Link this part to it instead"}}
			}
			if err != nil {
				return false, fmt.Errorf("create component from project part: %w", err)
			}
			err = queries.AddComponentStock(ctx, sqlcgen.AddComponentStockParams{ComponentID: component.ID, Quantity: input.Quantity})
			if err != nil {
				return false, fmt.Errorf("create stock for component from project part: %w", err)
			}
		}
		err = queries.LinkProjectPartToComponent(ctx, sqlcgen.LinkProjectPartToComponentParams{
			ComponentID: nullableUUID(&component.ID), Name: component.Name, ID: partID,
		})
		if isUniqueViolation(err) {
			return false, &ValidationError{Fields: map[string]string{"component_id": "is already in this project"}}
		}
		if err != nil {
			return false, fmt.Errorf("link project part to component: %w", err)
		}
		return true, nil
	})
}

// TakeParts takes what each inventory line still needs. If any line is short,
// nothing is taken and the error lists the short parts.
func (repository *PostgresRepository) TakeParts(ctx context.Context, id uuid.UUID, version int32) (Project, error) {
	return repository.change(ctx, id, version, func(queries *sqlcgen.Queries) (bool, error) {
		stock, err := queries.LockProjectStock(ctx, id)
		if err != nil {
			return false, fmt.Errorf("lock project stock: %w", err)
		}
		var shortParts []ShortPart
		for _, line := range stock {
			outstanding := line.QuantityNeeded - line.QuantityTaken
			if outstanding > line.InStock {
				shortParts = append(shortParts, ShortPart{
					PartID: line.PartID, ComponentID: line.ComponentID, Name: line.ComponentName,
					Needed: outstanding, InStock: line.InStock, Short: outstanding - line.InStock,
				})
			}
		}
		if len(shortParts) > 0 {
			return false, &InsufficientStockError{ShortParts: shortParts}
		}
		changed := false
		for _, line := range stock {
			outstanding := line.QuantityNeeded - line.QuantityTaken
			if outstanding <= 0 {
				continue
			}
			if err := takeFromFullestPlaces(ctx, queries, line.ComponentID, line.PartID, outstanding); err != nil {
				return false, err
			}
			if err := queries.SetProjectPartTaken(ctx, sqlcgen.SetProjectPartTakenParams{QuantityTaken: line.QuantityNeeded, ID: line.PartID}); err != nil {
				return false, fmt.Errorf("record taken parts: %w", err)
			}
			changed = true
		}
		return changed, nil
	})
}

// ReturnParts puts back exactly what each line holds.
func (repository *PostgresRepository) ReturnParts(ctx context.Context, id uuid.UUID, version int32) (Project, error) {
	return repository.change(ctx, id, version, func(queries *sqlcgen.Queries) (bool, error) {
		stock, err := queries.LockProjectStock(ctx, id)
		if err != nil {
			return false, fmt.Errorf("lock project stock: %w", err)
		}
		holdsParts := false
		for _, line := range stock {
			holdsParts = holdsParts || line.QuantityTaken > 0
		}
		if !holdsParts {
			return false, nil
		}
		return true, returnStock(ctx, queries, id, stock)
	})
}

func (repository *PostgresRepository) ListComponentUses(ctx context.Context, componentID uuid.UUID) ([]ComponentUse, error) {
	rows, err := repository.queries.ListProjectsUsingComponent(ctx, nullableUUID(&componentID))
	if err != nil {
		return nil, fmt.Errorf("list projects using component: %w", err)
	}
	uses := make([]ComponentUse, 0, len(rows))
	for _, row := range rows {
		uses = append(uses, ComponentUse{ProjectID: row.ID, Title: row.Title, HoldsParts: row.HoldsParts})
	}
	return uses, nil
}

// SaveDiagram replaces the wiring diagram after checking it is valid Wokwi
// diagram.json. The text is stored as given, so its layout survives.
func (repository *PostgresRepository) SaveDiagram(ctx context.Context, id uuid.UUID, input DiagramInput) (Project, error) {
	var diagram []byte
	if input.Diagram != nil {
		diagram = []byte(*input.Diagram)
		if problems := ValidateDiagram(diagram); len(problems) > 0 {
			return Project{}, &DiagramError{Problems: problems}
		}
	}
	return repository.change(ctx, id, input.Version, func(queries *sqlcgen.Queries) (bool, error) {
		err := queries.UpdateProjectDiagram(ctx, sqlcgen.UpdateProjectDiagramParams{
			Diagram: diagram,
			// Wiring that was removed did not come from anywhere.
			WiringFromAiDraft: input.FromAIDraft && diagram != nil,
			ID:                id,
		})
		if err != nil {
			return false, fmt.Errorf("save project diagram: %w", err)
		}
		return true, nil
	})
}

func (repository *PostgresRepository) SaveCode(ctx context.Context, id uuid.UUID, input CodeInput) (Project, error) {
	if err := input.Validate(); err != nil {
		return Project{}, err
	}
	return repository.change(ctx, id, input.Version, func(queries *sqlcgen.Queries) (bool, error) {
		if err := queries.DeleteProjectFiles(ctx, id); err != nil {
			return false, fmt.Errorf("remove project files: %w", err)
		}
		for _, file := range input.Files {
			err := queries.InsertProjectFile(ctx, sqlcgen.InsertProjectFileParams{
				ProjectID: id, Path: file.Path, Content: file.Content, IsMain: file.Path == input.MainPath,
			})
			if err != nil {
				return false, fmt.Errorf("save project file: %w", err)
			}
		}
		err := queries.UpdateProjectCode(ctx, sqlcgen.UpdateProjectCodeParams{
			CodeFromAiDraft: input.FromAIDraft && len(input.Files) > 0, ID: id,
		})
		if err != nil {
			return false, fmt.Errorf("save project code: %w", err)
		}
		return true, nil
	})
}

// change runs one write to a project in a transaction. It locks the project
// row, refuses a stale version, and bumps the version when apply reports a
// change. Any error rolls everything back.
func (repository *PostgresRepository) change(ctx context.Context, id uuid.UUID, version int32, apply func(*sqlcgen.Queries) (changed bool, err error)) (Project, error) {
	var project Project
	err := repository.inTransaction(ctx, func(queries *sqlcgen.Queries) error {
		locked, err := lockProject(ctx, queries, id)
		if err != nil {
			return err
		}
		if locked.Version != version {
			return ErrProjectChanged
		}
		changed, err := apply(queries)
		if err != nil {
			return err
		}
		if changed {
			if err := queries.BumpProjectVersion(ctx, id); err != nil {
				return fmt.Errorf("bump project version: %w", err)
			}
		}
		project, err = loadProject(ctx, queries, id)
		return err
	})
	return project, err
}

func (repository *PostgresRepository) inTransaction(ctx context.Context, work func(*sqlcgen.Queries) error) error {
	transaction, err := repository.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin project transaction: %w", err)
	}
	// Rollback after a successful commit is a no-op.
	defer func() { _ = transaction.Rollback(context.WithoutCancel(ctx)) }()
	if err := work(repository.queries.WithTx(transaction)); err != nil {
		return err
	}
	if err := transaction.Commit(ctx); err != nil {
		return fmt.Errorf("commit project transaction: %w", err)
	}
	return nil
}

func takeFromFullestPlaces(ctx context.Context, queries *sqlcgen.Queries, componentID, partID uuid.UUID, quantity int32) error {
	places, err := queries.ListStockForComponents(ctx, []uuid.UUID{componentID})
	if err != nil {
		return fmt.Errorf("list component stock: %w", err)
	}
	for _, place := range places {
		taking := min(quantity, place.Quantity)
		if taking == 0 {
			continue
		}
		_, err := queries.TakeComponentStock(ctx, sqlcgen.TakeComponentStockParams{Quantity: taking, ComponentID: componentID, Location: place.Location})
		if err != nil {
			return fmt.Errorf("take component stock: %w", err)
		}
		if err := queries.AddProjectPartSource(ctx, sqlcgen.AddProjectPartSourceParams{ProjectPartID: partID, Location: place.Location, Quantity: taking}); err != nil {
			return fmt.Errorf("record where parts were taken from: %w", err)
		}
		if err := queries.PruneEmptyComponentStock(ctx, componentID); err != nil {
			return fmt.Errorf("prune empty component stock: %w", err)
		}
		quantity -= taking
	}
	if quantity > 0 {
		return fmt.Errorf("component %s has %d fewer in its places than its total", componentID, quantity)
	}
	return nil
}

func returnStock(ctx context.Context, queries *sqlcgen.Queries, projectID uuid.UUID, stock []sqlcgen.LockProjectStockRow) error {
	var overLimit []string
	for _, line := range stock {
		if line.InStock+line.QuantityTaken > maxComponentStock {
			overLimit = append(overLimit, line.ComponentName)
		}
	}
	if len(overLimit) > 0 {
		return &StockLimitError{ComponentNames: overLimit}
	}
	sources, err := queries.ListProjectPartSources(ctx, projectID)
	if err != nil {
		return fmt.Errorf("list where parts were taken from: %w", err)
	}
	for _, line := range stock {
		if line.QuantityTaken == 0 {
			continue
		}
		// Anything with no recorded place goes back as stock with no place.
		unplaced := line.QuantityTaken
		for _, source := range sources {
			if source.ProjectPartID != line.PartID {
				continue
			}
			if err := returnToPlace(ctx, queries, line.ComponentID, source.Location, source.Quantity); err != nil {
				return err
			}
			unplaced -= source.Quantity
		}
		if unplaced > 0 {
			if err := returnToPlace(ctx, queries, line.ComponentID, "", unplaced); err != nil {
				return err
			}
		}
		if err := queries.DeleteProjectPartSources(ctx, line.PartID); err != nil {
			return fmt.Errorf("forget where parts were taken from: %w", err)
		}
		if err := queries.SetProjectPartTaken(ctx, sqlcgen.SetProjectPartTakenParams{QuantityTaken: 0, ID: line.PartID}); err != nil {
			return fmt.Errorf("record returned parts: %w", err)
		}
	}
	return nil
}

func returnToPlace(ctx context.Context, queries *sqlcgen.Queries, componentID uuid.UUID, location string, quantity int32) error {
	if err := queries.AddComponentStock(ctx, sqlcgen.AddComponentStockParams{ComponentID: componentID, Location: location, Quantity: quantity}); err != nil {
		return fmt.Errorf("return component stock: %w", err)
	}
	if err := queries.PruneEmptyComponentStock(ctx, componentID); err != nil {
		return fmt.Errorf("prune empty component stock: %w", err)
	}
	return nil
}

func lockProject(ctx context.Context, queries *sqlcgen.Queries, id uuid.UUID) (sqlcgen.Project, error) {
	project, err := queries.LockProject(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcgen.Project{}, ErrNotFound
	}
	if err != nil {
		return sqlcgen.Project{}, fmt.Errorf("lock project: %w", err)
	}
	return project, nil
}

func lockPart(ctx context.Context, queries *sqlcgen.Queries, projectID, partID uuid.UUID) (sqlcgen.ProjectPart, error) {
	part, err := queries.LockProjectPart(ctx, sqlcgen.LockProjectPartParams{ID: partID, ProjectID: projectID})
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcgen.ProjectPart{}, ErrPartNotFound
	}
	if err != nil {
		return sqlcgen.ProjectPart{}, fmt.Errorf("lock project part: %w", err)
	}
	return part, nil
}

func loadProject(ctx context.Context, queries *sqlcgen.Queries, id uuid.UUID) (Project, error) {
	row, err := queries.GetProject(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Project{}, ErrNotFound
	}
	if err != nil {
		return Project{}, fmt.Errorf("get project: %w", err)
	}
	partRows, err := queries.ListProjectParts(ctx, id)
	if err != nil {
		return Project{}, fmt.Errorf("list project parts: %w", err)
	}
	sourceRows, err := queries.ListProjectPartSources(ctx, id)
	if err != nil {
		return Project{}, fmt.Errorf("list where parts were taken from: %w", err)
	}
	takenFrom := make(map[uuid.UUID][]TakenFrom)
	for _, sourceRow := range sourceRows {
		takenFrom[sourceRow.ProjectPartID] = append(takenFrom[sourceRow.ProjectPartID], TakenFrom{Location: sourceRow.Location, Quantity: sourceRow.Quantity})
	}
	parts := make([]Part, 0, len(partRows))
	for _, partRow := range partRows {
		part := Part{ID: partRow.ID, Name: partRow.Name, QuantityNeeded: partRow.QuantityNeeded, QuantityTaken: partRow.QuantityTaken, TakenFrom: takenFrom[partRow.ID]}
		if part.TakenFrom == nil {
			part.TakenFrom = []TakenFrom{}
		}
		if partRow.ComponentID.Valid {
			componentID := uuid.UUID(partRow.ComponentID.Bytes)
			category := inventory.Category(partRow.ComponentCategory.String)
			inStock := partRow.ComponentQuantity.Int32
			part.ComponentID, part.Category, part.InStock = &componentID, &category, &inStock
			// Show the component's current name, in case it was renamed.
			part.Name = partRow.ComponentName.String
			part.PartNumber = partRow.ComponentPartNumber.String
			part.Short = max(0, part.QuantityNeeded-part.QuantityTaken-inStock)
		}
		parts = append(parts, part)
	}
	fileRows, err := queries.ListProjectFiles(ctx, id)
	if err != nil {
		return Project{}, fmt.Errorf("list project files: %w", err)
	}
	files := make([]CodeFile, 0, len(fileRows))
	for _, fileRow := range fileRows {
		files = append(files, CodeFile{Path: fileRow.Path, Content: fileRow.Content, IsMain: fileRow.IsMain})
	}
	var diagram *string
	if row.Diagram != nil {
		text := string(row.Diagram)
		diagram = &text
	}
	return Project{
		Diagram: diagram, Files: files,
		WiringFromAIDraft: row.WiringFromAiDraft, CodeFromAIDraft: row.CodeFromAiDraft,
		ID: row.ID, Title: row.Title, Description: row.Description, Difficulty: Difficulty(row.Difficulty),
		Status: Status(row.Status), Notes: row.Notes, Version: row.Version, Parts: parts,
		CreatedAt: row.CreatedAt.Time.UTC(), UpdatedAt: row.UpdatedAt.Time.UTC(),
	}, nil
}

func nullableUUID(id *uuid.UUID) pgtype.UUID {
	if id == nil {
		return pgtype.UUID{}
	}
	return pgtype.UUID{Bytes: *id, Valid: true}
}

func isUniqueViolation(err error) bool {
	var postgresError *pgconn.PgError
	return errors.As(err, &postgresError) && postgresError.Code == uniqueViolation
}

var _ Repository = (*PostgresRepository)(nil)
