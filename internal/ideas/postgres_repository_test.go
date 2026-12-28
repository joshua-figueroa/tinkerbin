package ideas

import (
	"reflect"
	"testing"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/database/databasetest"
)

func TestPostgresIdeaHistory(t *testing.T) {
	pool := databasetest.Start(t)
	repo := NewPostgresRepository(pool)
	ctx := t.Context()
	result := Result{InventoryLimited: true, Ideas: []Idea{
		{Title: "Garden", Description: "Measure moisture", Difficulty: "beginner", OwnedParts: []OwnedPart{{ComponentID: uuid.New(), Name: "Board", Category: "microcontroller", Quantity: 1}}, Purchases: []Purchase{{Name: "LED", Quantity: 2}}},
		{Title: "Timer", OwnedParts: []OwnedPart{}, Purchases: []Purchase{}},
	}}
	if err := repo.SaveGeneration(ctx, Result{Ideas: []Idea{}}); err == nil {
		t.Fatal("accepted empty batch")
	}
	if err := repo.SaveGeneration(ctx, result); err != nil {
		t.Fatal(err)
	}
	page, err := repo.ListGenerations(ctx, nil)
	if err != nil || len(page.Generations) != 1 || len(page.Generations[0].Ideas) != 2 {
		t.Fatalf("round trip: %+v %v", page, err)
	}
	batch := page.Generations[0]
	first, second := uuid.MustParse(batch.Ideas[0].ID), uuid.MustParse(batch.Ideas[1].ID)
	if first == second || result.Ideas[0].ID != "" {
		t.Fatal("expected independent stored IDs")
	}
	batch.Ideas[0].ID, batch.Ideas[1].ID = "", ""
	if !reflect.DeepEqual(batch.Result, result) {
		t.Fatal("snapshot changed")
	}
	for range 2 {
		if err := repo.DeleteIdea(ctx, batch.ID, first); err != nil {
			t.Fatal(err)
		}
	}
	page, err = repo.ListGenerations(ctx, nil)
	if err != nil || len(page.Generations) != 1 || len(page.Generations[0].Ideas) != 1 || page.Generations[0].Ideas[0].ID != second.String() {
		t.Fatalf("remaining sibling: %+v %v", page, err)
	}
	if err := repo.DeleteIdea(ctx, batch.ID, second); err != nil {
		t.Fatal(err)
	}
	page, err = repo.ListGenerations(ctx, nil)
	if err != nil || len(page.Generations) != 0 {
		t.Fatalf("empty batch visible: %+v %v", page, err)
	}
	for range 21 {
		if err := repo.SaveGeneration(ctx, result); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := pool.Exec(ctx, "UPDATE idea_generations SET created_at = '2020-01-01'"); err != nil {
		t.Fatal(err)
	}
	page, err = repo.ListGenerations(ctx, nil)
	if err != nil || len(page.Generations) != 20 || page.NextCursor == nil || *page.NextCursor != page.Generations[19].ID {
		t.Fatalf("first page: %+v %v", page, err)
	}
	if err := repo.SaveGeneration(ctx, result); err != nil {
		t.Fatal(err)
	}
	older, err := repo.ListGenerations(ctx, page.NextCursor)
	if err != nil || len(older.Generations) != 1 || older.NextCursor != nil {
		t.Fatalf("older page: %+v %v", older, err)
	}
	all := append(page.Generations, older.Generations...)
	for i := 1; i < len(all); i++ {
		if all[i].ID.String() >= all[i-1].ID.String() || !all[i].CreatedAt.Equal(all[0].CreatedAt) {
			t.Fatal("unexpected pagination order")
		}
	}
}
