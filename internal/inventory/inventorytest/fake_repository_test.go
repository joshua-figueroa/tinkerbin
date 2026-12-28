package inventorytest

import (
	"context"
	"errors"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
)

func TestFakeRepository_AdjustQuantityMatchesPostgresSemantics(t *testing.T) {
	repository := NewFakeRepository()
	component, err := repository.Create(context.Background(), inventory.ComponentInput{
		Name: "Sensor", Category: inventory.CategorySensor, Quantity: 1,
	})
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}

	if _, err := repository.AdjustQuantity(context.Background(), component.ID, -2); !errors.Is(err, inventory.ErrInsufficientQuantity) {
		t.Fatalf("AdjustQuantity() error = %v, want ErrInsufficientQuantity", err)
	}
	unchanged, err := repository.Get(context.Background(), component.ID)
	if err != nil {
		t.Fatalf("Get() after failed adjustment error = %v", err)
	}
	if unchanged.Quantity != 1 {
		t.Errorf("quantity after failed adjustment = %d, want 1", unchanged.Quantity)
	}

	updated, err := repository.AdjustQuantity(context.Background(), component.ID, -1)
	if err != nil {
		t.Fatalf("AdjustQuantity() valid decrement error = %v", err)
	}
	if updated.Quantity != 0 {
		t.Errorf("quantity after valid adjustment = %d, want 0", updated.Quantity)
	}
}
