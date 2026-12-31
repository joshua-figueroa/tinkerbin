package inventory

import (
	"context"
	"errors"
	"fmt"
	"os"
	"reflect"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database/databasetest"
)

var repositoryTestPool *pgxpool.Pool

func TestMain(m *testing.M) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	pool, cleanup, err := databasetest.StartShared(ctx)
	cancel()
	if err != nil {
		fmt.Fprintf(os.Stderr, "start inventory test database: %v\n", err)
		os.Exit(1)
	}
	repositoryTestPool = pool
	exitCode := m.Run()
	if err := cleanup(); err != nil {
		fmt.Fprintf(os.Stderr, "clean up inventory test database: %v\n", err)
		exitCode = 1
	}
	os.Exit(exitCode)
}

func newTestRepository(t *testing.T) *PostgresRepository {
	t.Helper()
	databasetest.Truncate(t, repositoryTestPool)
	return NewPostgresRepository(repositoryTestPool)
}

func createTestComponent(t *testing.T, repository *PostgresRepository, name string, category Category, quantity int32) Component {
	t.Helper()
	component, err := repository.Create(context.Background(), ComponentInput{
		Name: name, Category: category, Stock: []StockLine{{Quantity: quantity}},
	})
	if err != nil {
		t.Fatalf("Create(%q) error = %v", name, err)
	}
	return component
}

func TestCreateAndGet_RoundTrip(t *testing.T) {
	repository := newTestRepository(t)
	created, err := repository.Create(context.Background(), ComponentInput{
		Name: " Arduino Nano ", Category: CategoryMicrocontroller, Manufacturer: " Acme ",
		PartNumber: " A-1 ", Stock: []StockLine{{Location: " Drawer 2 ", Quantity: 4}},
		Specs: map[string]any{"voltage": "5V", "pins": 4}, Notes: " tested ",
	})
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	if created.Name != "Arduino Nano" || created.Manufacturer != "Acme" || created.PartNumber != "A-1" || !reflect.DeepEqual(created.Stock, []StockLine{{Location: "Drawer 2", Quantity: 4}}) || created.Notes != "tested" {
		t.Errorf("Create() did not normalize text: %+v", created)
	}
	if !created.CreatedAt.Equal(created.UpdatedAt) {
		t.Errorf("created timestamps differ: created=%s updated=%s", created.CreatedAt, created.UpdatedAt)
	}
	if !reflect.DeepEqual(created.Specs, map[string]any{"voltage": "5V", "pins": float64(4)}) {
		t.Errorf("Create().Specs = %#v", created.Specs)
	}

	fetched, err := repository.Get(context.Background(), created.ID)
	if err != nil {
		t.Fatalf("Get() error = %v", err)
	}
	if !reflect.DeepEqual(fetched, created) {
		t.Errorf("Get() = %+v, want %+v", fetched, created)
	}
}

func TestGet_NotFound(t *testing.T) {
	repository := newTestRepository(t)
	if _, err := repository.Get(context.Background(), uuid.New()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Get() error = %v, want ErrNotFound", err)
	}
}

func TestList_FuzzySearch(t *testing.T) {
	repository := newTestRepository(t)
	createTestComponent(t, repository, "HC-SR04 Ultrasonic Sensor", CategorySensor, 2)
	createTestComponent(t, repository, "SG90 Servo", CategoryActuator, 1)
	createTestComponent(t, repository, "Arduino Nano", CategoryMicrocontroller, 5)

	for _, test := range []struct {
		query string
		want  string
	}{
		{query: "ultrasonc", want: "HC-SR04 Ultrasonic Sensor"},
		{query: "nano", want: "Arduino Nano"},
	} {
		components, err := repository.List(context.Background(), ListFilter{Query: test.query})
		if err != nil {
			t.Fatalf("List(query=%q) error = %v", test.query, err)
		}
		if len(components) == 0 || components[0].Name != test.want {
			t.Errorf("List(query=%q) first result = %#v, want %q", test.query, components, test.want)
		}
	}

	components, err := repository.List(context.Background(), ListFilter{})
	if err != nil {
		t.Fatalf("List(empty query) error = %v", err)
	}
	var names []string
	for _, component := range components {
		names = append(names, component.Name)
	}
	if want := []string{"Arduino Nano", "HC-SR04 Ultrasonic Sensor", "SG90 Servo"}; !reflect.DeepEqual(names, want) {
		t.Errorf("empty-query names = %#v, want %#v", names, want)
	}
}

func TestList_SearchTreatsWildcardsLiterally(t *testing.T) {
	repository := newTestRepository(t)
	createTestComponentWithPartNumber(t, repository, "100% Duty Fan", CategoryActuator, "100%", 1)
	createTestComponentWithPartNumber(t, repository, "100x Duty Fan", CategoryActuator, "100x", 1)
	createTestComponentWithPartNumber(t, repository, "Voltage Regulator", CategoryPower, "LM_317", 1)
	createTestComponentWithPartNumber(t, repository, "LMX317 Regulator", CategoryPower, "LMX317", 1)

	for _, test := range []struct {
		query string
		want  string
	}{
		{query: "100%", want: "100% Duty Fan"},
		{query: "LM_317", want: "Voltage Regulator"},
		{query: "%", want: "100% Duty Fan"},
	} {
		components, err := repository.List(context.Background(), ListFilter{Query: test.query})
		if err != nil {
			t.Fatalf("List(query=%q) error = %v", test.query, err)
		}
		if len(components) != 1 || components[0].Name != test.want {
			t.Errorf("List(query=%q) = %#v, want only %q", test.query, components, test.want)
		}
	}
}

func createTestComponentWithPartNumber(t *testing.T, repository *PostgresRepository, name string, category Category, partNumber string, quantity int32) Component {
	t.Helper()
	component, err := repository.Create(context.Background(), ComponentInput{
		Name: name, Category: category, PartNumber: partNumber, Stock: []StockLine{{Quantity: quantity}},
	})
	if err != nil {
		t.Fatalf("Create(%q) error = %v", name, err)
	}
	return component
}

func TestList_FilterByCategory(t *testing.T) {
	repository := newTestRepository(t)
	createTestComponent(t, repository, "Nano", CategoryMicrocontroller, 1)
	createTestComponent(t, repository, "Sensor", CategorySensor, 1)
	components, err := repository.List(context.Background(), ListFilter{Category: CategorySensor})
	if err != nil {
		t.Fatalf("List() error = %v", err)
	}
	if len(components) != 1 || components[0].Name != "Sensor" {
		t.Errorf("List() = %#v, want only Sensor", components)
	}
}

func TestList_PagesDoNotOverlapAndTotalsCoverEveryMatch(t *testing.T) {
	repository := newTestRepository(t)
	createTestComponent(t, repository, "Jumper wire F-F", CategoryOther, 10)
	createTestComponent(t, repository, "Jumper wire M-M", CategoryOther, 20)
	createTestComponent(t, repository, "Arduino Nano", CategoryMicrocontroller, 1)
	createTestComponent(t, repository, "Arduino Uno", CategoryMicrocontroller, 2)
	createTestComponent(t, repository, "SG90 Servo", CategoryActuator, 4)

	seen := map[uuid.UUID]bool{}
	var names []string
	for offset := int32(0); offset < 6; offset += 2 {
		page, err := repository.List(context.Background(), ListFilter{Limit: 2, Offset: offset})
		if err != nil {
			t.Fatalf("List(offset=%d) error = %v", offset, err)
		}
		for _, component := range page {
			if seen[component.ID] {
				t.Errorf("component %q appears on two pages", component.Name)
			}
			seen[component.ID] = true
			names = append(names, component.Name)
		}
	}
	if want := []string{"Arduino Nano", "Arduino Uno", "Jumper wire F-F", "Jumper wire M-M", "SG90 Servo"}; !reflect.DeepEqual(names, want) {
		t.Errorf("paged names = %#v, want %#v", names, want)
	}

	for _, test := range []struct {
		name   string
		filter ListFilter
		want   ListTotals
	}{
		{
			name:   "no filter",
			filter: ListFilter{Limit: 2},
			want: ListTotals{Kinds: 5, Pieces: 37, KindsByCategory: map[Category]int64{
				CategoryOther: 2, CategoryMicrocontroller: 2, CategoryActuator: 1,
			}, KindsByPlace: []PlaceCount{{Location: "", Kinds: 5}}},
		},
		{
			name:   "category narrows the totals but not the per-category counts",
			filter: ListFilter{Category: CategoryOther},
			want: ListTotals{Kinds: 2, Pieces: 30, KindsByCategory: map[Category]int64{
				CategoryOther: 2, CategoryMicrocontroller: 2, CategoryActuator: 1,
			}, KindsByPlace: []PlaceCount{{Location: "", Kinds: 2}}},
		},
		{
			name:   "query narrows both",
			filter: ListFilter{Query: "arduino"},
			want: ListTotals{Kinds: 2, Pieces: 3, KindsByCategory: map[Category]int64{CategoryMicrocontroller: 2},
				KindsByPlace: []PlaceCount{{Location: "", Kinds: 2}}},
		},
		{
			name:   "nothing matches",
			filter: ListFilter{Query: "zzzzzz"},
			want:   ListTotals{KindsByCategory: map[Category]int64{}, KindsByPlace: []PlaceCount{{Location: "", Kinds: 0}}},
		},
	} {
		totals, err := repository.Totals(context.Background(), test.filter)
		if err != nil {
			t.Fatalf("%s: Totals() error = %v", test.name, err)
		}
		if !reflect.DeepEqual(totals, test.want) {
			t.Errorf("%s: Totals() = %+v, want %+v", test.name, totals, test.want)
		}
	}
}

func TestUpdate_ChangesFieldsAndBumpsUpdatedAt(t *testing.T) {
	repository := newTestRepository(t)
	component := createTestComponent(t, repository, "Old name", CategorySensor, 1)
	if _, err := repositoryTestPool.Exec(context.Background(), "update components set updated_at = now() - interval '1 hour' where id = $1", component.ID); err != nil {
		t.Fatalf("set old updated_at: %v", err)
	}
	updated, err := repository.Update(context.Background(), component.ID, ComponentInput{
		Name: "New name", Category: CategoryActuator, Specs: map[string]any{"type": "servo"},
	})
	if err != nil {
		t.Fatalf("Update() error = %v", err)
	}
	if updated.Name != "New name" || updated.Category != CategoryActuator || updated.Specs["type"] != "servo" {
		t.Errorf("Update() = %+v, fields did not change", updated)
	}
	if !updated.UpdatedAt.After(component.UpdatedAt) {
		t.Errorf("updated_at = %s, want later than created_at %s", updated.UpdatedAt, component.UpdatedAt)
	}
}

// A page loaded before stock moved still holds the old count. Saving its details must not put it back.
func TestUpdate_LeavesStockAlone(t *testing.T) {
	repository := newTestRepository(t)
	component := createTestComponent(t, repository, "Uno", CategoryMicrocontroller, 5)
	if _, err := repository.AdjustQuantity(t.Context(), component.ID, "", -3); err != nil {
		t.Fatalf("AdjustQuantity() error = %v", err)
	}
	updated, err := repository.Update(t.Context(), component.ID, ComponentInput{Name: "Uno R3", Category: CategoryMicrocontroller, Stock: []StockLine{{Quantity: 5}}})
	if err != nil {
		t.Fatalf("Update() error = %v", err)
	}
	if updated.Name != "Uno R3" || updated.Quantity != 2 {
		t.Errorf("Update() = %q with quantity %d, want \"Uno R3\" with quantity 2", updated.Name, updated.Quantity)
	}
}

func TestCreate_InSeveralPlaces(t *testing.T) {
	repository := newTestRepository(t)
	created, err := repository.Create(t.Context(), ComponentInput{Name: "LED", Category: CategoryPassive, Stock: []StockLine{
		{Location: "Desk", Quantity: 2}, {Location: "Shelf"}, {Location: "Main Bin", Quantity: 8},
	}})
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	want := []StockLine{{Location: "Main Bin", Quantity: 8}, {Location: "Desk", Quantity: 2}}
	if created.Quantity != 10 || !reflect.DeepEqual(created.Stock, want) {
		t.Errorf("Create() = quantity %d, stock %+v; want 10, %+v", created.Quantity, created.Stock, want)
	}
}

func TestDelete_ThenGetIsNotFound(t *testing.T) {
	repository := newTestRepository(t)
	component := createTestComponent(t, repository, "Sensor", CategorySensor, 1)
	if err := repository.Delete(context.Background(), component.ID); err != nil {
		t.Fatalf("Delete() error = %v", err)
	}
	if _, err := repository.Get(context.Background(), component.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Get() after Delete() error = %v, want ErrNotFound", err)
	}
}

func TestDelete_Missing(t *testing.T) {
	repository := newTestRepository(t)
	if err := repository.Delete(context.Background(), uuid.New()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Delete() error = %v, want ErrNotFound", err)
	}
}

func TestAdjustQuantity(t *testing.T) {
	repository := newTestRepository(t)
	component := createTestComponent(t, repository, "Sensor", CategorySensor, 3)
	updated, err := repository.AdjustQuantity(context.Background(), component.ID, "", -2)
	if err != nil || updated.Quantity != 1 {
		t.Fatalf("AdjustQuantity(-2) = %+v, %v; want quantity 1", updated, err)
	}
	if _, err := repository.AdjustQuantity(context.Background(), component.ID, "", -2); !errors.Is(err, ErrInsufficientQuantity) {
		t.Fatalf("AdjustQuantity() error = %v, want ErrInsufficientQuantity", err)
	}
	unchanged, err := repository.Get(context.Background(), component.ID)
	if err != nil || unchanged.Quantity != 1 {
		t.Fatalf("Get() after rejected adjustment = %+v, %v; want quantity 1", unchanged, err)
	}
	if _, err := repository.AdjustQuantity(context.Background(), uuid.New(), "", -1); !errors.Is(err, ErrNotFound) {
		t.Fatalf("AdjustQuantity(missing) error = %v, want ErrNotFound", err)
	}
}

func TestAdjustQuantity_ConcurrentDecrementsNeverGoNegative(t *testing.T) {
	repository := newTestRepository(t)
	component := createTestComponent(t, repository, "Resistor", CategoryPassive, 5)
	const attempts = 10
	var waitGroup sync.WaitGroup
	var resultMutex sync.Mutex
	successes := 0
	insufficient := 0
	otherErrors := make([]error, 0)
	for range attempts {
		waitGroup.Add(1)
		go func() {
			defer waitGroup.Done()
			_, err := repository.AdjustQuantity(context.Background(), component.ID, "", -1)
			resultMutex.Lock()
			defer resultMutex.Unlock()
			switch {
			case err == nil:
				successes++
			case errors.Is(err, ErrInsufficientQuantity):
				insufficient++
			default:
				otherErrors = append(otherErrors, err)
			}
		}()
	}
	waitGroup.Wait()
	if len(otherErrors) != 0 {
		t.Fatalf("unexpected adjustment errors: %v", otherErrors)
	}
	if successes != 5 || insufficient != 5 {
		t.Errorf("successes=%d insufficient=%d, want 5 and 5", successes, insufficient)
	}
	final, err := repository.Get(context.Background(), component.ID)
	if err != nil {
		t.Fatalf("Get() final component error = %v", err)
	}
	if final.Quantity != 0 {
		t.Errorf("final quantity = %d, want 0", final.Quantity)
	}
}

func stockOf(t *testing.T, repository *PostgresRepository, id uuid.UUID) []StockLine {
	t.Helper()
	component, err := repository.Get(t.Context(), id)
	if err != nil {
		t.Fatalf("Get() error = %v", err)
	}
	total := int32(0)
	for _, line := range component.Stock {
		total += line.Quantity
	}
	if component.Quantity != total {
		t.Errorf("quantity = %d, but the places hold %d", component.Quantity, total)
	}
	return component.Stock
}

func TestCreateAndUpdate_RefuseANameAnotherComponentHas(t *testing.T) {
	repository := newTestRepository(t)
	uno := createTestComponent(t, repository, "Arduino UNO R3", CategoryMicrocontroller, 1)
	nano := createTestComponent(t, repository, "Arduino Nano", CategoryMicrocontroller, 1)

	var nameTaken *NameTakenError
	_, err := repository.Create(t.Context(), ComponentInput{Name: " arduino uno r3 ", Category: CategoryMicrocontroller, Stock: []StockLine{{Location: "Shield Kit", Quantity: 1}}})
	if !errors.As(err, &nameTaken) || nameTaken.ExistingID != uno.ID {
		t.Fatalf("Create() with a taken name error = %v, want NameTakenError for %s", err, uno.ID)
	}
	_, err = repository.Update(t.Context(), nano.ID, ComponentInput{Name: "ARDUINO UNO R3", Category: CategoryMicrocontroller})
	if !errors.As(err, &nameTaken) || nameTaken.ExistingID != uno.ID {
		t.Fatalf("Update() to a taken name error = %v, want NameTakenError for %s", err, uno.ID)
	}
	if _, err := repository.Update(t.Context(), uno.ID, ComponentInput{Name: "Arduino Uno R3", Category: CategoryMicrocontroller}); err != nil {
		t.Fatalf("Update() changing only the case of its own name error = %v", err)
	}
}

func TestAdjustQuantity_CountsEachPlaceSeparately(t *testing.T) {
	repository := newTestRepository(t)
	created, err := repository.Create(t.Context(), ComponentInput{Name: "Arduino UNO R3", Category: CategoryMicrocontroller, Stock: []StockLine{{Location: "Main Bin", Quantity: 1}}})
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	for _, step := range []struct {
		name     string
		location string
		delta    int32
		wantErr  error
		want     []StockLine
	}{
		{"a new place is started by adding to it", " Shield Kit ", 2, nil, []StockLine{{"Shield Kit", 2}, {"Main Bin", 1}}},
		{"a place can't give more than it holds", "Main Bin", -2, ErrInsufficientQuantity, []StockLine{{"Shield Kit", 2}, {"Main Bin", 1}}},
		{"a place the component isn't in has nothing to take", "Desk", -1, ErrInsufficientQuantity, []StockLine{{"Shield Kit", 2}, {"Main Bin", 1}}},
		{"an emptied place is dropped", "Main Bin", -1, nil, []StockLine{{"Shield Kit", 2}}},
		{"the last place stays when it is emptied", "Shield Kit", -2, nil, []StockLine{{"Shield Kit", 0}}},
		{"adding elsewhere drops the empty place", "", 3, nil, []StockLine{{"", 3}}},
		{"the total can't pass the limit", "Desk", MaxQuantity - 2, ErrInsufficientQuantity, []StockLine{{"", 3}}},
	} {
		_, err := repository.AdjustQuantity(t.Context(), created.ID, step.location, step.delta)
		if !errors.Is(err, step.wantErr) {
			t.Fatalf("%s: AdjustQuantity() error = %v, want %v", step.name, err, step.wantErr)
		}
		if got := stockOf(t, repository, created.ID); !reflect.DeepEqual(got, step.want) {
			t.Fatalf("%s: stock = %+v, want %+v", step.name, got, step.want)
		}
	}
}

func TestMoveStock(t *testing.T) {
	repository := newTestRepository(t)
	created, err := repository.Create(t.Context(), ComponentInput{Name: "LED", Category: CategoryPassive, Stock: []StockLine{{Location: "Main Bin", Quantity: 10}}})
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	var validationError *ValidationError
	for _, step := range []struct {
		name          string
		move          StockMove
		wantErr       error
		wantFieldName string
		want          []StockLine
	}{
		{name: "part of a place moves to a new one", move: StockMove{From: "Main Bin", To: "Desk", Quantity: 4}, want: []StockLine{{"Main Bin", 6}, {"Desk", 4}}},
		{name: "moving into a place that exists adds to it", move: StockMove{From: "Main Bin", To: "Desk", Quantity: 6}, want: []StockLine{{"Desk", 10}}},
		{name: "more than the place holds is refused", move: StockMove{From: "Desk", To: "Shelf", Quantity: 11}, wantErr: ErrInsufficientQuantity, want: []StockLine{{"Desk", 10}}},
		{name: "a place the component isn't in is refused", move: StockMove{From: "Attic", To: "Shelf", Quantity: 1}, wantFieldName: "from", want: []StockLine{{"Desk", 10}}},
		{name: "moving nothing is refused", move: StockMove{From: "Desk", To: "Shelf"}, wantFieldName: "quantity", want: []StockLine{{"Desk", 10}}},
	} {
		_, err := repository.MoveStock(t.Context(), created.ID, step.move)
		switch {
		case step.wantFieldName != "":
			if !errors.As(err, &validationError) || validationError.Fields[step.wantFieldName] == "" {
				t.Fatalf("%s: MoveStock() error = %v, want a %s validation error", step.name, err, step.wantFieldName)
			}
		case !errors.Is(err, step.wantErr):
			t.Fatalf("%s: MoveStock() error = %v, want %v", step.name, err, step.wantErr)
		}
		if got := stockOf(t, repository, created.ID); !reflect.DeepEqual(got, step.want) {
			t.Fatalf("%s: stock = %+v, want %+v", step.name, got, step.want)
		}
	}

	if _, err := repository.AdjustQuantity(t.Context(), created.ID, "Desk", -10); err != nil {
		t.Fatalf("empty the last place: %v", err)
	}
	if _, err := repository.MoveStock(t.Context(), created.ID, StockMove{From: "Desk", To: "Shelf"}); err != nil {
		t.Fatalf("MoveStock() from an empty place error = %v", err)
	}
	if got, want := stockOf(t, repository, created.ID), []StockLine{{"Shelf", 0}}; !reflect.DeepEqual(got, want) {
		t.Errorf("stock after renaming the empty place = %+v, want %+v", got, want)
	}
	if _, err := repository.MoveStock(t.Context(), uuid.New(), StockMove{From: "Desk", To: "Shelf", Quantity: 1}); !errors.Is(err, ErrNotFound) {
		t.Errorf("MoveStock(missing) error = %v, want ErrNotFound", err)
	}
}

func TestList_FilterByPlace(t *testing.T) {
	repository := newTestRepository(t)
	create := func(name string, category Category, stock ...StockLine) {
		t.Helper()
		if _, err := repository.Create(t.Context(), ComponentInput{Name: name, Category: category, Stock: stock}); err != nil {
			t.Fatalf("Create(%q) error = %v", name, err)
		}
	}
	create("Arduino Uno", CategoryMicrocontroller, StockLine{"Main Bin", 2}, StockLine{"Shield Kit", 1})
	create("Buzzer", CategoryActuator, StockLine{"Main Bin", 0})
	create("DHT11", CategorySensor, StockLine{"Sensor Kit", 4})
	create("Loose LED", CategoryPassive, StockLine{"", 7})

	mainBin, noPlace := "Main Bin", ""
	everyPlace := []PlaceCount{{"Main Bin", 2}, {"", 1}, {"Sensor Kit", 1}, {"Shield Kit", 1}}
	for _, test := range []struct {
		name      string
		filter    ListFilter
		wantNames []string
		want      ListTotals
	}{
		{
			name:      "one place counts only the pieces kept there",
			filter:    ListFilter{Place: &mainBin},
			wantNames: []string{"Arduino Uno", "Buzzer"},
			want: ListTotals{Kinds: 2, Pieces: 2, KindsByCategory: map[Category]int64{
				CategoryMicrocontroller: 1, CategoryActuator: 1,
			}, KindsByPlace: everyPlace},
		},
		{
			name:      "the pieces with no place written down",
			filter:    ListFilter{Place: &noPlace},
			wantNames: []string{"Loose LED"},
			want:      ListTotals{Kinds: 1, Pieces: 7, KindsByCategory: map[Category]int64{CategoryPassive: 1}, KindsByPlace: everyPlace},
		},
		{
			name:      "a category narrows the counts in each place but the place does not",
			filter:    ListFilter{Place: &mainBin, Category: CategoryMicrocontroller},
			wantNames: []string{"Arduino Uno"},
			want: ListTotals{Kinds: 1, Pieces: 2, KindsByCategory: map[Category]int64{
				CategoryMicrocontroller: 1, CategoryActuator: 1,
			}, KindsByPlace: []PlaceCount{{"Main Bin", 1}, {"", 0}, {"Sensor Kit", 0}, {"Shield Kit", 1}}},
		},
		{
			name:      "a search leaves every place listed",
			filter:    ListFilter{Query: "dht11"},
			wantNames: []string{"DHT11"},
			want:      ListTotals{Kinds: 1, Pieces: 4, KindsByCategory: map[Category]int64{CategorySensor: 1}, KindsByPlace: []PlaceCount{{"Main Bin", 0}, {"", 0}, {"Sensor Kit", 1}, {"Shield Kit", 0}}},
		},
	} {
		listed, err := repository.List(t.Context(), test.filter)
		if err != nil {
			t.Fatalf("%s: List() error = %v", test.name, err)
		}
		names := []string{}
		for _, component := range listed {
			names = append(names, component.Name)
		}
		if !reflect.DeepEqual(names, test.wantNames) {
			t.Errorf("%s: names = %#v, want %#v", test.name, names, test.wantNames)
		}
		totals, err := repository.Totals(t.Context(), test.filter)
		if err != nil {
			t.Fatalf("%s: Totals() error = %v", test.name, err)
		}
		if !reflect.DeepEqual(totals, test.want) {
			t.Errorf("%s: Totals() = %+v, want %+v", test.name, totals, test.want)
		}
	}
}

func TestList_IncludesEachComponentsStock(t *testing.T) {
	repository := newTestRepository(t)
	uno, err := repository.Create(t.Context(), ComponentInput{Name: "Arduino UNO R3", Category: CategoryMicrocontroller, Stock: []StockLine{{Location: "Main Bin", Quantity: 1}}})
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	if _, err := repository.AdjustQuantity(t.Context(), uno.ID, "Shield Kit", 1); err != nil {
		t.Fatalf("AdjustQuantity() error = %v", err)
	}
	createTestComponent(t, repository, "Buzzer", CategoryActuator, 0)

	listed, err := repository.List(t.Context(), ListFilter{})
	if err != nil || len(listed) != 2 {
		t.Fatalf("List() = %+v, %v; want two components", listed, err)
	}
	if want := []StockLine{{"Main Bin", 1}, {"Shield Kit", 1}}; listed[0].Quantity != 2 || !reflect.DeepEqual(listed[0].Stock, want) {
		t.Errorf("listed UNO = quantity %d, stock %+v; want 2, %+v", listed[0].Quantity, listed[0].Stock, want)
	}
	if want := []StockLine{{"", 0}}; !reflect.DeepEqual(listed[1].Stock, want) {
		t.Errorf("listed buzzer stock = %+v, want %+v", listed[1].Stock, want)
	}
}
