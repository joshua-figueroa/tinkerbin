package ideas

import (
	"context"
	"time"

	"github.com/google/uuid"
)

type Generation struct {
	ID        uuid.UUID `json:"id"`
	CreatedAt time.Time `json:"created_at"`
	Result
}

type HistoryPage struct {
	Generations []Generation `json:"generations"`
	NextCursor  *uuid.UUID   `json:"next_cursor,omitempty"`
}

type IdeaDeleter interface {
	DeleteIdea(ctx context.Context, generationID, ideaID uuid.UUID) error
}

type HistoryRepository interface {
	SaveGeneration(ctx context.Context, result Result) error
	ListGenerations(ctx context.Context, before *uuid.UUID) (HistoryPage, error)
}
