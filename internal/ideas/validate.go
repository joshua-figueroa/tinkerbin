package ideas

import (
	"encoding/json"
	"strings"
	"unicode/utf8"

	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
)

type suggestedIdea struct {
	Title       string
	Description string
	Difficulty  string
	OwnedParts  []struct {
		Ref      string
		Quantity int32
	} `json:"owned_parts"`
	Purchases []Purchase
}

func validateResponse(response string, rows []inventory.IdeasComponent, allowance int, limited bool) (Result, error) {
	var envelope struct{ Ideas []json.RawMessage }
	if err := json.Unmarshal([]byte(response), &envelope); err != nil || envelope.Ideas == nil {
		return Result{}, ErrUnusableResponse
	}
	stock := make(map[string]inventory.IdeasComponent, len(rows))
	for i, row := range rows {
		stock[partRef(i)] = row
	}
	result := Result{Ideas: make([]Idea, 0, 3), InventoryLimited: limited}
	for _, candidate := range envelope.Ideas {
		var raw suggestedIdea
		if err := json.Unmarshal(candidate, &raw); err != nil {
			continue
		}
		idea, ok := validateIdea(raw, stock, allowance)
		if ok {
			result.Ideas = append(result.Ideas, idea)
			if len(result.Ideas) == 3 {
				break
			}
		}
	}
	return result, nil
}

func validateIdea(raw suggestedIdea, stock map[string]inventory.IdeasComponent, allowance int) (Idea, bool) {
	title := strings.TrimSpace(raw.Title)
	description := strings.TrimSpace(raw.Description)
	if !validText(title, 80) || !validText(description, 240) || len(raw.OwnedParts) == 0 || raw.Purchases == nil {
		return Idea{}, false
	}
	switch raw.Difficulty {
	case "beginner", "intermediate", "advanced":
	default:
		return Idea{}, false
	}
	used := make(map[string]bool, len(raw.OwnedParts))
	parts := make([]OwnedPart, 0, len(raw.OwnedParts))
	for _, part := range raw.OwnedParts {
		row, ok := stock[part.Ref]
		if !ok || used[part.Ref] || part.Quantity <= 0 || part.Quantity > row.Quantity {
			return Idea{}, false
		}
		used[part.Ref] = true
		parts = append(parts, OwnedPart{ComponentID: row.ID, Name: row.Name, Category: row.Category, Quantity: part.Quantity})
	}
	for i, purchase := range raw.Purchases {
		name := strings.TrimSpace(purchase.Name)
		if !validText(name, 120) || purchase.Quantity <= 0 || int(purchase.Quantity) > allowance {
			return Idea{}, false
		}
		allowance -= int(purchase.Quantity)
		raw.Purchases[i].Name = name
	}
	return Idea{Title: title, Description: description, Difficulty: raw.Difficulty, OwnedParts: parts, Purchases: raw.Purchases}, true
}

func validText(value string, limit int) bool {
	return value != "" && utf8.RuneCountInString(value) <= limit
}
