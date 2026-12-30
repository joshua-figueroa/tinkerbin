package inventorytest

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
)

func TestFakeRepository_AdjustQuantityMatchesPostgresSemantics(t *testing.T) {
	repository := NewFakeRepository()
	component, err := repository.Create(context.Background(), inventory.ComponentInput{
		Name: "Sensor", Category: inventory.CategorySensor, Stock: []inventory.StockLine{{Quantity: 1}},
	})
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}

	if _, err := repository.AdjustQuantity(context.Background(), component.ID, "", -2); !errors.Is(err, inventory.ErrInsufficientQuantity) {
		t.Fatalf("AdjustQuantity() error = %v, want ErrInsufficientQuantity", err)
	}
	unchanged, err := repository.Get(context.Background(), component.ID)
	if err != nil {
		t.Fatalf("Get() after failed adjustment error = %v", err)
	}
	if unchanged.Quantity != 1 {
		t.Errorf("quantity after failed adjustment = %d, want 1", unchanged.Quantity)
	}

	updated, err := repository.AdjustQuantity(context.Background(), component.ID, "", -1)
	if err != nil {
		t.Fatalf("AdjustQuantity() valid decrement error = %v", err)
	}
	if updated.Quantity != 0 {
		t.Errorf("quantity after valid adjustment = %d, want 0", updated.Quantity)
	}
}

func TestFakeRepository_StockMatchesPostgresSemantics(t *testing.T) {
	repository := NewFakeRepository()
	ctx := context.Background()
	component, err := repository.Create(ctx, inventory.ComponentInput{Name: "LED", Category: inventory.CategoryPassive, Stock: []inventory.StockLine{{Location: "Main Bin", Quantity: 3}}})
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	var nameTaken *inventory.NameTakenError
	if _, err := repository.Create(ctx, inventory.ComponentInput{Name: "led", Category: inventory.CategoryPassive}); !errors.As(err, &nameTaken) || nameTaken.ExistingID != component.ID {
		t.Fatalf("Create() with a taken name error = %v, want NameTakenError", err)
	}
	if _, err := repository.AdjustQuantity(ctx, component.ID, "Desk", 5); err != nil {
		t.Fatalf("AdjustQuantity() error = %v", err)
	}
	moved, err := repository.MoveStock(ctx, component.ID, inventory.StockMove{From: "Main Bin", To: "Shelf", Quantity: 3})
	if err != nil {
		t.Fatalf("MoveStock() error = %v", err)
	}
	want := []inventory.StockLine{{Location: "Desk", Quantity: 5}, {Location: "Shelf", Quantity: 3}}
	if moved.Quantity != 8 || !slices.Equal(moved.Stock, want) {
		t.Errorf("after move = quantity %d, stock %+v; want 8, %+v", moved.Quantity, moved.Stock, want)
	}
}
