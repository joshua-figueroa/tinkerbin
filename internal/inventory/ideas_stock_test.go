package inventory

import (
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/database/databasetest"
)

func TestIdeasStockProjectionAndOrder(t *testing.T) {
	pool := databasetest.Start(t)
	repository := NewPostgresRepository(pool)
	ctx := t.Context()
	if stocked, err := repository.HasIdeasStock(ctx); err != nil || stocked {
		t.Fatalf("initial stock=%t: %v", stocked, err)
	}
	for _, input := range []ComponentInput{
		{Name: "Zero", Category: CategoryMicrocontroller},
		{Name: "Z board", Category: CategoryMicrocontroller, Stock: []StockLine{{Quantity: 1}}},
		{Name: "A board", Category: CategoryMicrocontroller, Stock: []StockLine{{Location: "private", Quantity: 2}}, PartNumber: "P1", Notes: "private", Manufacturer: "private", Specs: map[string]any{"private": "private"}},
		{Name: "B sensor", Category: CategorySensor, Stock: []StockLine{{Quantity: 1}}},
	} {
		if _, err := repository.Create(ctx, input); err != nil {
			t.Fatal(err)
		}
	}
	if stocked, err := repository.HasIdeasStock(ctx); err != nil || !stocked {
		t.Fatalf("stock=%t: %v", stocked, err)
	}
	rows, err := repository.ListIdeasStock(ctx)
	if err != nil || len(rows) != 3 || rows[0].Name != "A board" || rows[0].PartNumber != "P1" || rows[0].Quantity != 2 || rows[1].Name != "B sensor" || rows[2].Name != "Z board" {
		t.Fatalf("projection: %+v, %v", rows, err)
	}
	_, err = pool.Exec(ctx, `insert into components(name,category,quantity) select 'Passive '||i, 'passive',1 from generate_series(1,90) i`)
	if err != nil {
		t.Fatal(err)
	}
	rows, err = repository.ListIdeasStock(ctx)
	if err != nil || len(rows) != 81 || rows[0].Name != "A board" || rows[1].Name != "B sensor" || rows[2].Category != CategoryPassive || rows[3].Name != "Z board" {
		t.Fatalf("unexpected projection order or cap: %d rows, %v", len(rows), err)
	}
}
