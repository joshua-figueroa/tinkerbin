package drawings

import (
	"errors"
	"reflect"
	"testing"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/database/databasetest"
	"github.com/joshua-figueroa/tinkerbin/internal/fritzing"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
)

func TestPostgresRepository(t *testing.T) {
	pool := databasetest.Start(t)
	repository := NewPostgresRepository(pool)
	components := inventory.NewPostgresRepository(pool)
	component, err := components.Create(t.Context(), inventory.ComponentInput{Name: "Relay", Category: "module", Specs: map[string]any{}})
	if err != nil {
		t.Fatalf("create component: %v", err)
	}
	relay := fritzing.Drawing{Title: "Relay module", SVG: []byte("<svg/>"), Width: 96, Height: 48.5, Pins: []fritzing.Pin{{Name: "GND.1", X: 1.25, Y: 2}}}

	if _, err := repository.Save(t.Context(), uuid.New(), SourceLibrary, relay); !errors.Is(err, ErrComponentNotFound) {
		t.Errorf("Save() for an unknown component: error = %v", err)
	}
	if _, err := repository.SVG(t.Context(), component.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("SVG() before saving: error = %v", err)
	}
	if _, err := repository.Save(t.Context(), component.ID, SourceLibrary, relay); err != nil {
		t.Fatalf("Save() error = %v", err)
	}
	relay.Title, relay.SVG = "My relay", []byte("<svg></svg>")
	saved, err := repository.Save(t.Context(), component.ID, SourceUpload, relay)
	if err != nil {
		t.Fatalf("Save() again: error = %v", err)
	}
	if saved.Title != "My relay" || saved.Source != SourceUpload || saved.Height != 48.5 || !reflect.DeepEqual(saved.Pins, relay.Pins) {
		t.Errorf("saved = %+v", saved)
	}
	listed, err := repository.List(t.Context())
	if err != nil || len(listed) != 1 || !reflect.DeepEqual(listed[0], saved) {
		t.Errorf("List() = %+v, %v", listed, err)
	}
	if svg, err := repository.SVG(t.Context(), component.ID); err != nil || string(svg) != "<svg></svg>" {
		t.Errorf("SVG() = %q, %v", svg, err)
	}

	names, err := repository.PinNames(t.Context())
	if err != nil || !reflect.DeepEqual(names, map[uuid.UUID][]string{component.ID: {"GND.1"}}) {
		t.Errorf("PinNames() = %v, %v", names, err)
	}

	// A component's drawing goes with it.
	if err := components.Delete(t.Context(), component.ID); err != nil {
		t.Fatalf("delete component: %v", err)
	}
	if listed, err := repository.List(t.Context()); err != nil || len(listed) != 0 {
		t.Errorf("List() after deleting the component = %+v, %v", listed, err)
	}
	if err := repository.Delete(t.Context(), component.ID); err != nil {
		t.Errorf("Delete() with nothing there: error = %v", err)
	}
}
