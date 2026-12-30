// Package drawings keeps how each component looks on a wiring diagram.
package drawings

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/fritzing"
)

// Source is where a drawing came from.
type Source string

const (
	SourceLibrary   Source = "library"
	SourceUpload    Source = "upload"
	SourceGenerated Source = "generated"
)

// Drawing is a component's drawing without its picture, which is fetched on its own.
type Drawing struct {
	ComponentID uuid.UUID      `json:"component_id"`
	Title       string         `json:"title"`
	Source      Source         `json:"source"`
	SourceNotes string         `json:"source_notes,omitempty"`
	Width       float64        `json:"width"`
	Height      float64        `json:"height"`
	Pins        []fritzing.Pin `json:"pins"`
	CreatedAt   time.Time      `json:"created_at"`
}

var (
	ErrNotFound          = errors.New("component drawing not found")
	ErrComponentNotFound = errors.New("component not found")
)

type Repository interface {
	List(ctx context.Context) ([]Drawing, error)
	// Save gives a component a drawing, in place of any it had.
	Save(ctx context.Context, componentID uuid.UUID, source Source, drawing fritzing.Drawing) (Drawing, error)
	SVG(ctx context.Context, componentID uuid.UUID) ([]byte, error)
	// Delete removes a component's drawing. Removing one that isn't there is not an error.
	Delete(ctx context.Context, componentID uuid.UUID) error
}

// NotesRepository stores the evidence supplied with a generated drawing.
type NotesRepository interface {
	SaveWithNotes(ctx context.Context, componentID uuid.UUID, source Source, sourceNotes string, drawing fritzing.Drawing) (Drawing, error)
}
