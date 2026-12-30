package projects

import (
	"context"
	"errors"
	"fmt"
	"os"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database/databasetest"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
)

var testPool *pgxpool.Pool

func TestMain(m *testing.M) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	pool, cleanup, err := databasetest.StartShared(ctx)
	cancel()
	if err != nil {
		fmt.Fprintf(os.Stderr, "start projects test database: %v\n", err)
		os.Exit(1)
	}
	testPool = pool
	exitCode := m.Run()
	if err := cleanup(); err != nil {
		fmt.Fprintf(os.Stderr, "clean up projects test database: %v\n", err)
		exitCode = 1
	}
	os.Exit(exitCode)
}

type fixture struct {
	t          *testing.T
	projects   *PostgresRepository
	components *inventory.PostgresRepository
}

func newFixture(t *testing.T) fixture {
	t.Helper()
	databasetest.Truncate(t, testPool)
	return fixture{t: t, projects: NewPostgresRepository(testPool), components: inventory.NewPostgresRepository(testPool)}
}

func (f fixture) component(name string, quantity int32) inventory.Component {
	f.t.Helper()
	component, err := f.components.Create(context.Background(), inventory.ComponentInput{Name: name, Category: inventory.CategorySensor, Stock: []inventory.StockLine{{Quantity: quantity}}})
	if err != nil {
		f.t.Fatalf("create component %q: %v", name, err)
	}
	return component
}

// project creates a project needing the given quantity of each component.
func (f fixture) project(title string, needs map[uuid.UUID]int32) Project {
	f.t.Helper()
	input := CreateInput{Title: title}
	for componentID, quantity := range needs {
		input.Parts = append(input.Parts, OwnedPartInput{ComponentID: componentID, Quantity: quantity})
	}
	project, err := f.projects.Create(context.Background(), input)
	if err != nil {
		f.t.Fatalf("create project %q: %v", title, err)
	}
	return project
}

func (f fixture) stock(componentID uuid.UUID) int32 {
	f.t.Helper()
	component, err := f.components.Get(context.Background(), componentID)
	if err != nil {
		f.t.Fatalf("get component: %v", err)
	}
	return component.Quantity
}

func (f fixture) reload(projectID uuid.UUID) Project {
	f.t.Helper()
	project, err := f.projects.Get(context.Background(), projectID)
	if err != nil {
		f.t.Fatalf("get project: %v", err)
	}
	return project
}

func partFor(t *testing.T, project Project, componentID uuid.UUID) Part {
	t.Helper()
	for _, part := range project.Parts {
		if part.ComponentID != nil && *part.ComponentID == componentID {
			return part
		}
	}
	t.Fatalf("project has no part for component %s", componentID)
	return Part{}
}

// failStockChangesFor makes every stock change to one component fail, to
// simulate a failure partway through a transaction.
func failStockChangesFor(t *testing.T, componentID uuid.UUID) {
	t.Helper()
	ctx := context.Background()
	_, err := testPool.Exec(ctx, fmt.Sprintf(`
		create or replace function fail_stock_change() returns trigger language plpgsql as $$
		begin
			if new.id = '%s' and new.quantity <> old.quantity then
				raise exception 'synthetic stock failure';
			end if;
			return new;
		end $$;
		create trigger fail_stock_change before update on components for each row execute function fail_stock_change();
	`, componentID))
	if err != nil {
		t.Fatalf("install failing trigger: %v", err)
	}
	t.Cleanup(func() {
		if _, err := testPool.Exec(ctx, "drop trigger if exists fail_stock_change on components; drop function if exists fail_stock_change()"); err != nil {
			t.Errorf("remove failing trigger: %v", err)
		}
	})
}

// twoComponentsInLockOrder returns two components with the first one locked
// and changed first by a stock transaction.
func (f fixture) twoComponentsInLockOrder(firstQuantity, secondQuantity int32) (inventory.Component, inventory.Component) {
	a, b := f.component("Part A", firstQuantity), f.component("Part B", secondQuantity)
	if a.ID.String() > b.ID.String() {
		// Swap the stock so "first" still has firstQuantity.
		ctx := context.Background()
		if _, err := testPool.Exec(ctx, "update components set quantity = $1 where id = $2", firstQuantity, b.ID); err != nil {
			f.t.Fatal(err)
		}
		if _, err := testPool.Exec(ctx, "update components set quantity = $1 where id = $2", secondQuantity, a.ID); err != nil {
			f.t.Fatal(err)
		}
		a, b = b, a
		a.Quantity, b.Quantity = firstQuantity, secondQuantity
	}
	return a, b
}

func TestCreate_FromIdeaCopiesPartsAndLeavesStockAlone(t *testing.T) {
	f := newFixture(t)
	sensor := f.component("Soil sensor", 1)
	project, err := f.projects.Create(context.Background(), CreateInput{
		Title: " Plant alarm ", Description: " Beeps when dry ", Difficulty: "beginner",
		// The idea asked for more than is in stock now. Saving must still work.
		Parts:     []OwnedPartInput{{ComponentID: sensor.ID, Quantity: 3}},
		Purchases: []PurchaseInput{{Name: " Buzzer ", Quantity: 1}},
	})
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	if project.Title != "Plant alarm" || project.Description != "Beeps when dry" || project.Status != StatusPlanned || project.Version != 1 {
		t.Errorf("project = %+v", project)
	}
	if len(project.Parts) != 2 {
		t.Fatalf("parts = %+v, want 2", project.Parts)
	}
	owned := partFor(t, project, sensor.ID)
	if owned.Name != "Soil sensor" || owned.QuantityNeeded != 3 || owned.QuantityTaken != 0 || *owned.InStock != 1 || owned.Short != 2 || *owned.Category != inventory.CategorySensor {
		t.Errorf("owned part = %+v", owned)
	}
	var purchase Part
	for _, part := range project.Parts {
		if part.ComponentID == nil {
			purchase = part
		}
	}
	if purchase.Name != "Buzzer" || purchase.QuantityNeeded != 1 || purchase.InStock != nil || purchase.Short != 0 {
		t.Errorf("purchase = %+v", purchase)
	}
	if got := f.stock(sensor.ID); got != 1 {
		t.Errorf("stock after save = %d, want 1", got)
	}
}

func TestCreate_RejectsUnknownComponentAndSavesNothing(t *testing.T) {
	f := newFixture(t)
	sensor := f.component("Soil sensor", 1)
	_, err := f.projects.Create(context.Background(), CreateInput{Title: "t", Parts: []OwnedPartInput{
		{ComponentID: sensor.ID, Quantity: 1}, {ComponentID: uuid.New(), Quantity: 1},
	}})
	var validationError *ValidationError
	if !errors.As(err, &validationError) || validationError.Fields["parts[1].component_id"] == "" {
		t.Fatalf("Create() error = %v, want validation error for parts[1].component_id", err)
	}
	summaries, err := f.projects.List(context.Background())
	if err != nil || len(summaries) != 0 {
		t.Fatalf("List() = %v, %v, want no projects", summaries, err)
	}
}

func TestTakeAndReturn_MoveStockOnce(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	board, led := f.component("Board", 2), f.component("LED", 10)
	project := f.project("Blink", map[uuid.UUID]int32{board.ID: 1, led.ID: 4})

	taken, err := f.projects.TakeParts(ctx, project.ID, project.Version)
	if err != nil {
		t.Fatalf("TakeParts() error = %v", err)
	}
	if f.stock(board.ID) != 1 || f.stock(led.ID) != 6 {
		t.Fatalf("stock after take = %d, %d, want 1, 6", f.stock(board.ID), f.stock(led.ID))
	}
	if part := partFor(t, taken, led.ID); part.QuantityTaken != 4 || *part.InStock != 6 || part.Short != 0 {
		t.Errorf("taken part = %+v", part)
	}
	if taken.Version != project.Version+1 {
		t.Errorf("version after take = %d, want %d", taken.Version, project.Version+1)
	}

	// A retried request carries the old version and is refused.
	if _, err := f.projects.TakeParts(ctx, project.ID, project.Version); !errors.Is(err, ErrProjectChanged) {
		t.Fatalf("retried TakeParts() error = %v, want ErrProjectChanged", err)
	}
	// A second click with the current version finds nothing left to take.
	again, err := f.projects.TakeParts(ctx, project.ID, taken.Version)
	if err != nil || again.Version != taken.Version {
		t.Fatalf("second TakeParts() = version %d, %v, want unchanged version %d", again.Version, err, taken.Version)
	}
	if f.stock(board.ID) != 1 || f.stock(led.ID) != 6 {
		t.Fatalf("stock after repeated take = %d, %d, want 1, 6", f.stock(board.ID), f.stock(led.ID))
	}

	returned, err := f.projects.ReturnParts(ctx, project.ID, taken.Version)
	if err != nil {
		t.Fatalf("ReturnParts() error = %v", err)
	}
	if f.stock(board.ID) != 2 || f.stock(led.ID) != 10 {
		t.Fatalf("stock after return = %d, %d, want 2, 10", f.stock(board.ID), f.stock(led.ID))
	}
	if part := partFor(t, returned, led.ID); part.QuantityTaken != 0 {
		t.Errorf("returned part = %+v", part)
	}
	if _, err := f.projects.ReturnParts(ctx, project.ID, taken.Version); !errors.Is(err, ErrProjectChanged) {
		t.Fatalf("retried ReturnParts() error = %v, want ErrProjectChanged", err)
	}
	if again, err := f.projects.ReturnParts(ctx, project.ID, returned.Version); err != nil || again.Version != returned.Version {
		t.Fatalf("second ReturnParts() = version %d, %v", again.Version, err)
	}
	if f.stock(board.ID) != 2 || f.stock(led.ID) != 10 {
		t.Fatalf("stock after repeated return = %d, %d, want 2, 10", f.stock(board.ID), f.stock(led.ID))
	}
}

func TestTakeAndReturn_UseTheFullestPlaceFirstAndPutPartsBackWhereTheyWere(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	led, err := f.components.Create(ctx, inventory.ComponentInput{Name: "LED", Category: inventory.CategoryPassive, Stock: []inventory.StockLine{{Location: "Shield Kit", Quantity: 2}}})
	if err != nil {
		t.Fatalf("create component: %v", err)
	}
	if _, err := f.components.AdjustQuantity(ctx, led.ID, "Main Bin", 5); err != nil {
		t.Fatalf("add a second place: %v", err)
	}
	places := func() []inventory.StockLine {
		t.Helper()
		component, err := f.components.Get(ctx, led.ID)
		if err != nil {
			t.Fatalf("get component: %v", err)
		}
		return component.Stock
	}

	project := f.project("Lamp", map[uuid.UUID]int32{led.ID: 6})
	taken, err := f.projects.TakeParts(ctx, project.ID, project.Version)
	if err != nil {
		t.Fatalf("TakeParts() error = %v", err)
	}
	if got, want := partFor(t, taken, led.ID).TakenFrom, []TakenFrom{{"Main Bin", 5}, {"Shield Kit", 1}}; !slices.Equal(got, want) {
		t.Errorf("taken from = %+v, want %+v", got, want)
	}
	if got, want := places(), []inventory.StockLine{{Location: "Shield Kit", Quantity: 1}}; !slices.Equal(got, want) {
		t.Errorf("stock after take = %+v, want %+v", got, want)
	}

	// Stock that moved while the project held its parts doesn't change where they go back to.
	if _, err := f.components.MoveStock(ctx, led.ID, inventory.StockMove{From: "Shield Kit", To: "Desk", Quantity: 1}); err != nil {
		t.Fatalf("MoveStock() error = %v", err)
	}
	returned, err := f.projects.ReturnParts(ctx, project.ID, taken.Version)
	if err != nil {
		t.Fatalf("ReturnParts() error = %v", err)
	}
	if got := partFor(t, returned, led.ID).TakenFrom; len(got) != 0 {
		t.Errorf("taken from after return = %+v, want none", got)
	}
	want := []inventory.StockLine{{Location: "Main Bin", Quantity: 5}, {Location: "Desk", Quantity: 1}, {Location: "Shield Kit", Quantity: 1}}
	if got := places(); !slices.Equal(got, want) {
		t.Errorf("stock after return = %+v, want %+v", got, want)
	}
}

func TestTakeParts_EmptyingEveryPlaceKeepsOneToReturnTo(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	board, err := f.components.Create(ctx, inventory.ComponentInput{Name: "Arduino UNO R3", Category: inventory.CategoryMicrocontroller, Stock: []inventory.StockLine{{Location: "Main Bin", Quantity: 1}}})
	if err != nil {
		t.Fatalf("create component: %v", err)
	}
	if _, err := f.components.AdjustQuantity(ctx, board.ID, "Shield Kit", 1); err != nil {
		t.Fatalf("add a second place: %v", err)
	}
	project := f.project("Robot", map[uuid.UUID]int32{board.ID: 2})
	if _, err := f.projects.TakeParts(ctx, project.ID, project.Version); err != nil {
		t.Fatalf("TakeParts() error = %v", err)
	}
	emptied, err := f.components.Get(ctx, board.ID)
	if err != nil {
		t.Fatalf("get component: %v", err)
	}
	if want := []inventory.StockLine{{Location: "Shield Kit", Quantity: 0}}; emptied.Quantity != 0 || !slices.Equal(emptied.Stock, want) {
		t.Errorf("after taking everything = quantity %d, stock %+v; want 0, %+v", emptied.Quantity, emptied.Stock, want)
	}
}

func TestTakeParts_OneShortPartAmongSeveralChangesNothing(t *testing.T) {
	f := newFixture(t)
	board, led, sensor := f.component("Board", 5), f.component("LED", 1), f.component("Sensor", 5)
	project := f.project("Blink", map[uuid.UUID]int32{board.ID: 1, led.ID: 4, sensor.ID: 2})

	_, err := f.projects.TakeParts(context.Background(), project.ID, project.Version)
	var stockError *InsufficientStockError
	if !errors.As(err, &stockError) {
		t.Fatalf("TakeParts() error = %v, want InsufficientStockError", err)
	}
	if len(stockError.ShortParts) != 1 {
		t.Fatalf("short parts = %+v, want only the LED", stockError.ShortParts)
	}
	short := stockError.ShortParts[0]
	if short.Name != "LED" || short.ComponentID != led.ID || short.Needed != 4 || short.InStock != 1 || short.Short != 3 {
		t.Errorf("short part = %+v", short)
	}
	if f.stock(board.ID) != 5 || f.stock(led.ID) != 1 || f.stock(sensor.ID) != 5 {
		t.Errorf("stock changed after a refused take")
	}
	after := f.reload(project.ID)
	if after.Version != project.Version {
		t.Errorf("version = %d, want unchanged %d", after.Version, project.Version)
	}
	for _, part := range after.Parts {
		if part.QuantityTaken != 0 {
			t.Errorf("part %q holds %d after a refused take", part.Name, part.QuantityTaken)
		}
	}
}

func TestTakeParts_SimultaneousRequestsDeductOnce(t *testing.T) {
	f := newFixture(t)
	led := f.component("LED", 100)
	project := f.project("Blink", map[uuid.UUID]int32{led.ID: 3})

	const requests = 20
	results := make(chan error, requests)
	var start sync.WaitGroup
	start.Add(1)
	for range requests {
		go func() {
			start.Wait()
			_, err := f.projects.TakeParts(context.Background(), project.ID, project.Version)
			results <- err
		}()
	}
	start.Done()
	succeeded := 0
	for range requests {
		err := <-results
		switch {
		case err == nil:
			succeeded++
		case !errors.Is(err, ErrProjectChanged):
			t.Errorf("TakeParts() error = %v, want nil or ErrProjectChanged", err)
		}
	}
	if succeeded != 1 {
		t.Errorf("successful takes = %d, want 1", succeeded)
	}
	if got := f.stock(led.ID); got != 97 {
		t.Errorf("stock = %d, want 97", got)
	}
	if part := partFor(t, f.reload(project.ID), led.ID); part.QuantityTaken != 3 {
		t.Errorf("held = %d, want 3", part.QuantityTaken)
	}
}

func TestTakeAndReturn_SimultaneousRequestsConserveStock(t *testing.T) {
	f := newFixture(t)
	led := f.component("LED", 50)
	project := f.project("Blink", map[uuid.UUID]int32{led.ID: 5})

	// Each worker reads the current version and tries a take or a return, the
	// way two tabs would. Whatever order they land in, stock plus held parts
	// must always add up to 50, and stock must stay between 45 and 50.
	const workers, rounds = 8, 15
	var group sync.WaitGroup
	for worker := range workers {
		group.Add(1)
		go func() {
			defer group.Done()
			for range rounds {
				current, err := f.projects.Get(context.Background(), project.ID)
				if err != nil {
					t.Errorf("Get() error = %v", err)
					return
				}
				if worker%2 == 0 {
					_, err = f.projects.TakeParts(context.Background(), project.ID, current.Version)
				} else {
					_, err = f.projects.ReturnParts(context.Background(), project.ID, current.Version)
				}
				if err != nil && !errors.Is(err, ErrProjectChanged) {
					t.Errorf("stock change error = %v", err)
					return
				}
			}
		}()
	}
	group.Wait()
	held := partFor(t, f.reload(project.ID), led.ID).QuantityTaken
	stock := f.stock(led.ID)
	if held != 0 && held != 5 {
		t.Errorf("held = %d, want 0 or 5", held)
	}
	if stock+held != 50 {
		t.Errorf("stock %d + held %d = %d, want 50", stock, held, stock+held)
	}
}

func TestTakeParts_TwoProjectsRacingForTheLastPart(t *testing.T) {
	f := newFixture(t)
	board, led := f.component("Board", 1), f.component("LED", 10)
	first := f.project("First", map[uuid.UUID]int32{board.ID: 1, led.ID: 2})
	second := f.project("Second", map[uuid.UUID]int32{led.ID: 2, board.ID: 1})

	results := make(chan error, 2)
	for _, project := range []Project{first, second} {
		go func() {
			_, err := f.projects.TakeParts(context.Background(), project.ID, project.Version)
			results <- err
		}()
	}
	succeeded, short := 0, 0
	for range 2 {
		err := <-results
		var stockError *InsufficientStockError
		switch {
		case err == nil:
			succeeded++
		case errors.As(err, &stockError):
			short++
		default:
			t.Errorf("TakeParts() error = %v", err)
		}
	}
	if succeeded != 1 || short != 1 {
		t.Errorf("succeeded = %d, short = %d, want 1 and 1", succeeded, short)
	}
	if f.stock(board.ID) != 0 || f.stock(led.ID) != 8 {
		t.Errorf("stock = %d, %d, want 0, 8", f.stock(board.ID), f.stock(led.ID))
	}
}

func TestTakeParts_FailurePartwayThroughChangesNothing(t *testing.T) {
	f := newFixture(t)
	first, second := f.twoComponentsInLockOrder(5, 5)
	project := f.project("Blink", map[uuid.UUID]int32{first.ID: 2, second.ID: 2})
	failStockChangesFor(t, second.ID)

	if _, err := f.projects.TakeParts(context.Background(), project.ID, project.Version); err == nil {
		t.Fatal("TakeParts() error = nil, want the injected failure")
	}
	if f.stock(first.ID) != 5 || f.stock(second.ID) != 5 {
		t.Errorf("stock = %d, %d, want 5, 5", f.stock(first.ID), f.stock(second.ID))
	}
	after := f.reload(project.ID)
	if after.Version != project.Version {
		t.Errorf("version = %d, want %d", after.Version, project.Version)
	}
	for _, part := range after.Parts {
		if part.QuantityTaken != 0 {
			t.Errorf("part %q holds %d after a failed take", part.Name, part.QuantityTaken)
		}
	}
}

func TestReturnParts_FailurePartwayThroughChangesNothing(t *testing.T) {
	f := newFixture(t)
	first, second := f.twoComponentsInLockOrder(5, 5)
	project := f.project("Blink", map[uuid.UUID]int32{first.ID: 2, second.ID: 2})
	taken, err := f.projects.TakeParts(context.Background(), project.ID, project.Version)
	if err != nil {
		t.Fatalf("TakeParts() error = %v", err)
	}
	failStockChangesFor(t, second.ID)

	if _, err := f.projects.ReturnParts(context.Background(), project.ID, taken.Version); err == nil {
		t.Fatal("ReturnParts() error = nil, want the injected failure")
	}
	if f.stock(first.ID) != 3 || f.stock(second.ID) != 3 {
		t.Errorf("stock = %d, %d, want 3, 3", f.stock(first.ID), f.stock(second.ID))
	}
	for _, part := range f.reload(project.ID).Parts {
		if part.QuantityTaken != 2 {
			t.Errorf("part %q holds %d after a failed return, want 2", part.Name, part.QuantityTaken)
		}
	}
}

func TestReturnParts_RefusedWhenStockWouldPassTheLimit(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	board, led := f.component("Board", 5), f.component("LED", 5)
	project := f.project("Blink", map[uuid.UUID]int32{board.ID: 1, led.ID: 2})
	taken, err := f.projects.TakeParts(ctx, project.ID, project.Version)
	if err != nil {
		t.Fatalf("TakeParts() error = %v", err)
	}
	// Someone restocked the LED drawer to the limit while the parts were out.
	if _, err := testPool.Exec(ctx, "update components set quantity = 99999 where id = $1", led.ID); err != nil {
		t.Fatal(err)
	}
	_, err = f.projects.ReturnParts(ctx, project.ID, taken.Version)
	var limitError *StockLimitError
	if !errors.As(err, &limitError) || len(limitError.ComponentNames) != 1 || limitError.ComponentNames[0] != "LED" {
		t.Fatalf("ReturnParts() error = %v, want StockLimitError naming LED", err)
	}
	if f.stock(board.ID) != 4 || f.stock(led.ID) != 99999 {
		t.Errorf("stock changed after a refused return")
	}
}

func TestPartsList_ChangesAfterPartsWereTaken(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	led, sensor := f.component("LED", 10), f.component("Sensor", 3)
	project := f.project("Blink", map[uuid.UUID]int32{led.ID: 2})
	project, err := f.projects.TakeParts(ctx, project.ID, project.Version)
	if err != nil {
		t.Fatalf("TakeParts() error = %v", err)
	}
	ledPart := partFor(t, project, led.ID)

	if _, err := f.projects.RemovePart(ctx, project.ID, ledPart.ID, project.Version); !errors.Is(err, ErrPartHeld) {
		t.Fatalf("RemovePart() of a held line error = %v, want ErrPartHeld", err)
	}
	if _, err := f.projects.ChangePart(ctx, project.ID, ledPart.ID, PartChange{Quantity: 1, Version: project.Version}); !errors.Is(err, ErrPartHeld) {
		t.Fatalf("ChangePart() below held error = %v, want ErrPartHeld", err)
	}

	// Raising the quantity and adding a line are allowed, and move no stock.
	project, err = f.projects.ChangePart(ctx, project.ID, ledPart.ID, PartChange{Quantity: 5, Version: project.Version})
	if err != nil {
		t.Fatalf("ChangePart() error = %v", err)
	}
	project, err = f.projects.AddPart(ctx, project.ID, NewPartInput{ComponentID: &sensor.ID, Quantity: 1, Version: project.Version})
	if err != nil {
		t.Fatalf("AddPart() error = %v", err)
	}
	if f.stock(led.ID) != 8 || f.stock(sensor.ID) != 3 {
		t.Fatalf("editing the list moved stock: %d, %d", f.stock(led.ID), f.stock(sensor.ID))
	}
	if part := partFor(t, project, led.ID); part.QuantityNeeded != 5 || part.QuantityTaken != 2 {
		t.Errorf("LED line = %+v, want needed 5 holding 2", part)
	}

	// Take remaining moves only the difference.
	project, err = f.projects.TakeParts(ctx, project.ID, project.Version)
	if err != nil {
		t.Fatalf("take remaining error = %v", err)
	}
	if f.stock(led.ID) != 5 || f.stock(sensor.ID) != 2 {
		t.Fatalf("stock after take remaining = %d, %d, want 5, 2", f.stock(led.ID), f.stock(sensor.ID))
	}

	// Return gives back exactly what is held.
	if _, err = f.projects.ReturnParts(ctx, project.ID, project.Version); err != nil {
		t.Fatalf("ReturnParts() error = %v", err)
	}
	if f.stock(led.ID) != 10 || f.stock(sensor.ID) != 3 {
		t.Fatalf("stock after return = %d, %d, want 10, 3", f.stock(led.ID), f.stock(sensor.ID))
	}
}

func TestPartsList_AddChangeRemoveAndVersionChecks(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	led := f.component("LED", 10)
	project := f.project("Blink", nil)

	withLED, err := f.projects.AddPart(ctx, project.ID, NewPartInput{ComponentID: &led.ID, Quantity: 2, Version: project.Version})
	if err != nil {
		t.Fatalf("AddPart() error = %v", err)
	}
	// A second tab still on the old version is refused.
	if _, err := f.projects.AddPart(ctx, project.ID, NewPartInput{Name: "Buzzer", Quantity: 1, Version: project.Version}); !errors.Is(err, ErrProjectChanged) {
		t.Fatalf("stale AddPart() error = %v, want ErrProjectChanged", err)
	}
	var validationError *ValidationError
	if _, err := f.projects.AddPart(ctx, project.ID, NewPartInput{ComponentID: &led.ID, Quantity: 1, Version: withLED.Version}); !errors.As(err, &validationError) || validationError.Fields["component_id"] == "" {
		t.Fatalf("duplicate AddPart() error = %v, want validation error", err)
	}
	unknown := uuid.New()
	if _, err := f.projects.AddPart(ctx, project.ID, NewPartInput{ComponentID: &unknown, Quantity: 1, Version: withLED.Version}); !errors.As(err, &validationError) || validationError.Fields["component_id"] == "" {
		t.Fatalf("unknown component AddPart() error = %v, want validation error", err)
	}
	withBuzzer, err := f.projects.AddPart(ctx, project.ID, NewPartInput{Name: " Buzzer ", Quantity: 1, Version: withLED.Version})
	if err != nil {
		t.Fatalf("AddPart() purchase error = %v", err)
	}
	var buzzer Part
	for _, part := range withBuzzer.Parts {
		if part.ComponentID == nil {
			buzzer = part
		}
	}
	renamed, err := f.projects.ChangePart(ctx, project.ID, buzzer.ID, PartChange{Name: "Piezo buzzer", Quantity: 2, Version: withBuzzer.Version})
	if err != nil {
		t.Fatalf("ChangePart() error = %v", err)
	}
	if _, err := f.projects.ChangePart(ctx, project.ID, uuid.New(), PartChange{Quantity: 2, Version: renamed.Version}); !errors.Is(err, ErrPartNotFound) {
		t.Fatalf("ChangePart() on a missing line error = %v, want ErrPartNotFound", err)
	}
	removed, err := f.projects.RemovePart(ctx, project.ID, partFor(t, renamed, led.ID).ID, renamed.Version)
	if err != nil {
		t.Fatalf("RemovePart() error = %v", err)
	}
	if len(removed.Parts) != 1 || removed.Parts[0].Name != "Piezo buzzer" || removed.Parts[0].QuantityNeeded != 2 {
		t.Errorf("parts = %+v", removed.Parts)
	}
	if f.stock(led.ID) != 10 {
		t.Errorf("stock = %d, want 10", f.stock(led.ID))
	}
}

func TestAddPartToInventory(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	existing := f.component("Piezo", 4)
	project, err := f.projects.Create(ctx, CreateInput{Title: "Alarm", Purchases: []PurchaseInput{{Name: "Buzzer", Quantity: 2}, {Name: "Piezo disc", Quantity: 1}}})
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	buzzer, piezo := project.Parts[0], project.Parts[1]

	var validationError *ValidationError
	_, err = f.projects.AddPartToInventory(ctx, project.ID, buzzer.ID, AddToInventoryInput{Name: "Buzzer", Category: "gadget", Quantity: -2, Version: project.Version})
	if !errors.As(err, &validationError) || validationError.Fields["category"] == "" || validationError.Fields["quantity"] == "" {
		t.Fatalf("bad category error = %v, want validation error", err)
	}

	project, err = f.projects.AddPartToInventory(ctx, project.ID, buzzer.ID, AddToInventoryInput{Name: "Active buzzer", Category: inventory.CategoryActuator, Quantity: 3, Version: project.Version})
	if err != nil {
		t.Fatalf("AddPartToInventory() error = %v", err)
	}
	converted := project.Parts[0]
	if converted.ComponentID == nil || converted.Name != "Active buzzer" || converted.QuantityNeeded != 2 || converted.QuantityTaken != 0 || *converted.InStock != 3 {
		t.Fatalf("converted line = %+v", converted)
	}
	created, err := f.components.Get(ctx, *converted.ComponentID)
	if err != nil || created.Quantity != 3 || created.Category != inventory.CategoryActuator {
		t.Fatalf("created component = %+v, %v", created, err)
	}

	_, err = f.projects.AddPartToInventory(ctx, project.ID, piezo.ID, AddToInventoryInput{Name: "piezo", Category: inventory.CategoryActuator, Quantity: 1, Version: project.Version})
	if !errors.As(err, &validationError) || validationError.Fields["name"] == "" {
		t.Fatalf("adding a part whose name is taken error = %v, want a name validation error", err)
	}

	// Linking an existing component leaves its stock alone.
	project, err = f.projects.AddPartToInventory(ctx, project.ID, piezo.ID, AddToInventoryInput{ComponentID: &existing.ID, Version: project.Version})
	if err != nil {
		t.Fatalf("link existing error = %v", err)
	}
	if linked := partFor(t, project, existing.ID); linked.Name != "Piezo" || *linked.InStock != 4 {
		t.Errorf("linked line = %+v", linked)
	}
	// An inventory line can't be converted again.
	if _, err := f.projects.AddPartToInventory(ctx, project.ID, piezo.ID, AddToInventoryInput{ComponentID: &existing.ID, Version: project.Version}); !errors.As(err, &validationError) {
		t.Fatalf("second conversion error = %v, want validation error", err)
	}
}

func TestUpdateDetails(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	project := f.project("Blink", nil)
	updated, err := f.projects.UpdateDetails(ctx, project.ID, DetailsInput{Title: " Blink 2 ", Status: StatusBuilding, Difficulty: "advanced", Notes: "line one\nline two\n", Version: project.Version})
	if err != nil {
		t.Fatalf("UpdateDetails() error = %v", err)
	}
	if updated.Title != "Blink 2" || updated.Status != StatusBuilding || updated.Notes != "line one\nline two\n" || updated.Version != 2 {
		t.Errorf("updated = %+v", updated)
	}
	if _, err := f.projects.UpdateDetails(ctx, project.ID, DetailsInput{Title: "Stale", Status: StatusPlanned, Version: project.Version}); !errors.Is(err, ErrProjectChanged) {
		t.Fatalf("stale UpdateDetails() error = %v, want ErrProjectChanged", err)
	}
	if got := f.reload(project.ID); got.Title != "Blink 2" {
		t.Errorf("stale write changed the title to %q", got.Title)
	}
	if _, err := f.projects.UpdateDetails(ctx, uuid.New(), DetailsInput{Title: "x", Status: StatusPlanned, Version: 1}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("UpdateDetails() on a missing project error = %v, want ErrNotFound", err)
	}
}

func TestDelete_AsksAboutHeldParts(t *testing.T) {
	yes, no := true, false
	for _, testCase := range []struct {
		name        string
		returnParts *bool
		wantStock   int32
	}{
		{"return parts", &yes, 10},
		{"keep parts out", &no, 7},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			f := newFixture(t)
			ctx := context.Background()
			led := f.component("LED", 10)
			project := f.project("Blink", map[uuid.UUID]int32{led.ID: 3})
			if _, err := f.projects.TakeParts(ctx, project.ID, project.Version); err != nil {
				t.Fatalf("TakeParts() error = %v", err)
			}
			if err := f.projects.Delete(ctx, project.ID, nil); !errors.Is(err, ErrHoldsParts) {
				t.Fatalf("Delete() without a choice error = %v, want ErrHoldsParts", err)
			}
			if err := f.projects.Delete(ctx, project.ID, testCase.returnParts); err != nil {
				t.Fatalf("Delete() error = %v", err)
			}
			if _, err := f.projects.Get(ctx, project.ID); !errors.Is(err, ErrNotFound) {
				t.Fatalf("Get() after delete error = %v, want ErrNotFound", err)
			}
			if got := f.stock(led.ID); got != testCase.wantStock {
				t.Errorf("stock = %d, want %d", got, testCase.wantStock)
			}
		})
	}
	t.Run("nothing held needs no choice", func(t *testing.T) {
		f := newFixture(t)
		project := f.project("Blink", nil)
		if err := f.projects.Delete(context.Background(), project.ID, nil); err != nil {
			t.Fatalf("Delete() error = %v", err)
		}
		if err := f.projects.Delete(context.Background(), project.ID, nil); !errors.Is(err, ErrNotFound) {
			t.Fatalf("second Delete() error = %v, want ErrNotFound", err)
		}
	})
}

func TestDeletingAComponentAProjectUses(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	led, sensor := f.component("LED", 10), f.component("Sensor", 3)
	holding := f.project("Holding", map[uuid.UUID]int32{led.ID: 2})
	listing := f.project("Listing", map[uuid.UUID]int32{led.ID: 1, sensor.ID: 1})
	if _, err := f.projects.TakeParts(ctx, holding.ID, holding.Version); err != nil {
		t.Fatalf("TakeParts() error = %v", err)
	}

	uses, err := f.projects.ListComponentUses(ctx, led.ID)
	if err != nil || len(uses) != 2 || uses[0].Title != "Holding" || !uses[0].HoldsParts || uses[1].HoldsParts {
		t.Fatalf("ListComponentUses() = %+v, %v", uses, err)
	}

	// Refused while a project holds parts from it.
	if err := f.components.Delete(ctx, led.ID); !errors.Is(err, inventory.ErrInUse) {
		t.Fatalf("Delete() of a held component error = %v, want ErrInUse", err)
	}
	if f.stock(led.ID) != 8 {
		t.Fatalf("refused delete changed the component")
	}

	// Not held: the line becomes a part to buy and keeps the component's name.
	if err := f.components.Delete(ctx, sensor.ID); err != nil {
		t.Fatalf("Delete() error = %v", err)
	}
	after := f.reload(listing.ID)
	if len(after.Parts) != 2 {
		t.Fatalf("parts = %+v, want 2", after.Parts)
	}
	var purchase Part
	for _, part := range after.Parts {
		if part.ComponentID == nil {
			purchase = part
		}
	}
	if purchase.Name != "Sensor" || purchase.QuantityNeeded != 1 || purchase.InStock != nil {
		t.Errorf("detached line = %+v", purchase)
	}
}

func TestList_SummarisesProjects(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	led := f.component("LED", 10)
	empty := f.project("Empty", nil)
	holding := f.project("Holding", map[uuid.UUID]int32{led.ID: 2})
	if _, err := f.projects.TakeParts(ctx, holding.ID, holding.Version); err != nil {
		t.Fatalf("TakeParts() error = %v", err)
	}
	summaries, err := f.projects.List(ctx)
	if err != nil || len(summaries) != 2 {
		t.Fatalf("List() = %+v, %v", summaries, err)
	}
	byID := map[uuid.UUID]Summary{summaries[0].ID: summaries[0], summaries[1].ID: summaries[1]}
	if got := byID[empty.ID]; got.PartCount != 0 || got.HoldsParts || got.Status != StatusPlanned {
		t.Errorf("empty summary = %+v", got)
	}
	if got := byID[holding.ID]; got.PartCount != 1 || !got.HoldsParts {
		t.Errorf("holding summary = %+v", got)
	}
}

func TestSaveDiagram(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	project := f.project("Blink", nil)
	if project.Diagram != nil || project.Files == nil || len(project.Files) != 0 {
		t.Fatalf("new project wiring and code = %v %#v", project.Diagram, project.Files)
	}

	// Odd spacing and key order must come back exactly as saved.
	text := "{\n  \"version\": 1,\n  \"author\": \"me\",\n  \"parts\":   [ { \"type\": \"wokwi-led\", \"id\": \"led1\" } ],\n  \"connections\": []\n}"
	saved, err := f.projects.SaveDiagram(ctx, project.ID, DiagramInput{Diagram: &text, Version: project.Version})
	if err != nil {
		t.Fatalf("SaveDiagram() error = %v", err)
	}
	if saved.Diagram == nil || *saved.Diagram != text || saved.Version != project.Version+1 || saved.WiringFromAIDraft {
		t.Fatalf("saved diagram = %v, version %d", saved.Diagram, saved.Version)
	}

	invalid := `{"version":1,"parts":[],"connections":[["a:1","b:2","red"]]}`
	_, err = f.projects.SaveDiagram(ctx, project.ID, DiagramInput{Diagram: &invalid, Version: saved.Version})
	var diagramError *DiagramError
	if !errors.As(err, &diagramError) || len(diagramError.Problems) != 2 {
		t.Fatalf("invalid SaveDiagram() error = %v, want DiagramError with 2 problems", err)
	}

	// The other tab's older version is refused and nothing is overwritten.
	other := `{"version":1,"parts":[],"connections":[]}`
	if _, err := f.projects.SaveDiagram(ctx, project.ID, DiagramInput{Diagram: &other, Version: project.Version}); !errors.Is(err, ErrProjectChanged) {
		t.Fatalf("stale SaveDiagram() error = %v, want ErrProjectChanged", err)
	}
	if got := f.reload(project.ID); got.Diagram == nil || *got.Diagram != text || got.Version != saved.Version {
		t.Fatalf("after refused saves: diagram = %v, version %d", got.Diagram, got.Version)
	}

	fromDraft, err := f.projects.SaveDiagram(ctx, project.ID, DiagramInput{Diagram: &other, FromAIDraft: true, Version: saved.Version})
	if err != nil || !fromDraft.WiringFromAIDraft {
		t.Fatalf("draft SaveDiagram() = %+v, %v", fromDraft.WiringFromAIDraft, err)
	}
	cleared, err := f.projects.SaveDiagram(ctx, project.ID, DiagramInput{FromAIDraft: true, Version: fromDraft.Version})
	if err != nil || cleared.Diagram != nil || cleared.WiringFromAIDraft {
		t.Fatalf("cleared diagram = %v, from draft %v, %v", cleared.Diagram, cleared.WiringFromAIDraft, err)
	}
}

func TestSaveCode(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	project := f.project("Blink", nil)
	sketch := "void setup() {\n\tpinMode(13, OUTPUT);\n}\n\n"
	saved, err := f.projects.SaveCode(ctx, project.ID, CodeInput{
		Files: []CodeFileInput{
			{Path: "src/motor.h", Content: "// motor é"},
			{Path: "blink.ino", Content: sketch},
			{Path: "config.h", Content: ""},
		},
		MainPath: "blink.ino", FromAIDraft: true, Version: project.Version,
	})
	if err != nil {
		t.Fatalf("SaveCode() error = %v", err)
	}
	wantFiles := []CodeFile{
		{Path: "blink.ino", Content: sketch, IsMain: true},
		{Path: "config.h", Content: ""},
		{Path: "src/motor.h", Content: "// motor é"},
	}
	if !slices.Equal(saved.Files, wantFiles) || saved.Version != project.Version+1 || !saved.CodeFromAIDraft {
		t.Fatalf("saved = %+v version %d from draft %v", saved.Files, saved.Version, saved.CodeFromAIDraft)
	}

	stale := CodeInput{Files: []CodeFileInput{{Path: "stale.ino", Content: "stale"}}, MainPath: "stale.ino", Version: project.Version}
	if _, err := f.projects.SaveCode(ctx, project.ID, stale); !errors.Is(err, ErrProjectChanged) {
		t.Fatalf("stale SaveCode() error = %v, want ErrProjectChanged", err)
	}
	var validationError *ValidationError
	invalid := CodeInput{Files: []CodeFileInput{{Path: "../etc/passwd", Content: "x"}}, Version: saved.Version}
	if _, err := f.projects.SaveCode(ctx, project.ID, invalid); !errors.As(err, &validationError) || validationError.Fields["files[0].path"] == "" {
		t.Fatalf("invalid SaveCode() error = %v, want ValidationError naming files[0].path", err)
	}
	if got := f.reload(project.ID); !slices.Equal(got.Files, wantFiles) || got.Version != saved.Version {
		t.Fatalf("refused saves changed the project: %+v version %d", got.Files, got.Version)
	}

	replaced, err := f.projects.SaveCode(ctx, project.ID, CodeInput{
		Files: []CodeFileInput{{Path: "main.py", Content: "print(1)"}}, MainPath: "main.py", Version: saved.Version,
	})
	if err != nil || !slices.Equal(replaced.Files, []CodeFile{{Path: "main.py", Content: "print(1)", IsMain: true}}) || replaced.CodeFromAIDraft {
		t.Fatalf("replaced = %+v from draft %v, %v", replaced.Files, replaced.CodeFromAIDraft, err)
	}

	nested, err := f.projects.SaveCode(ctx, project.ID, CodeInput{
		Files: []CodeFileInput{{Path: "src/only.h", Content: "x"}}, Version: replaced.Version,
	})
	if err != nil || !slices.Equal(nested.Files, []CodeFile{{Path: "src/only.h", Content: "x"}}) {
		t.Fatalf("folder with no main file = %+v, %v", nested.Files, err)
	}

	cleared, err := f.projects.SaveCode(ctx, project.ID, CodeInput{FromAIDraft: true, Version: nested.Version})
	if err != nil || cleared.Files == nil || len(cleared.Files) != 0 || cleared.CodeFromAIDraft {
		t.Fatalf("cleared = %#v from draft %v, %v", cleared.Files, cleared.CodeFromAIDraft, err)
	}

	refilled, err := f.projects.SaveCode(ctx, project.ID, CodeInput{
		Files: []CodeFileInput{{Path: "a.ino", Content: "x"}}, MainPath: "a.ino", Version: cleared.Version,
	})
	if err != nil {
		t.Fatalf("SaveCode() after clearing error = %v", err)
	}
	if err := f.projects.Delete(ctx, refilled.ID, nil); err != nil {
		t.Fatalf("Delete() error = %v", err)
	}
	var orphanedFiles int
	if err := testPool.QueryRow(ctx, "select count(*) from project_files").Scan(&orphanedFiles); err != nil || orphanedFiles != 0 {
		t.Fatalf("files left after deleting the project = %d, %v", orphanedFiles, err)
	}
}
