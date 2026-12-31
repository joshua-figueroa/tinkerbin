package inventorytest

import (
	"context"
	"encoding/json"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
)

type FakeRepository struct {
	mu         sync.RWMutex
	components map[uuid.UUID]inventory.Component
}

func NewFakeRepository() *FakeRepository {
	return &FakeRepository{components: make(map[uuid.UUID]inventory.Component)}
}

func (repository *FakeRepository) List(_ context.Context, filter inventory.ListFilter) ([]inventory.Component, error) {
	repository.mu.RLock()
	defer repository.mu.RUnlock()
	components := make([]inventory.Component, 0, len(repository.components))
	for _, component := range repository.components {
		if filter.Category != "" && component.Category != filter.Category {
			continue
		}
		if !matchesQuery(component, filter.Query) {
			continue
		}
		if _, kept := quantityInPlace(component, filter.Place); !kept {
			continue
		}
		components = append(components, cloneComponent(component))
	}
	sort.Slice(components, func(left, right int) bool {
		leftName, rightName := strings.ToLower(components[left].Name), strings.ToLower(components[right].Name)
		if leftName != rightName {
			return leftName < rightName
		}
		return components[left].ID.String() < components[right].ID.String()
	})
	offset := min(int(max(filter.Offset, 0)), len(components))
	components = components[offset:]
	limit := int(filter.Limit)
	if limit <= 0 || limit > inventory.MaxListLimit {
		limit = inventory.MaxListLimit
	}
	if len(components) > limit {
		components = components[:limit]
	}
	return components, nil
}

func (repository *FakeRepository) Totals(_ context.Context, filter inventory.ListFilter) (inventory.ListTotals, error) {
	repository.mu.RLock()
	defer repository.mu.RUnlock()
	totals := inventory.ListTotals{KindsByCategory: make(map[inventory.Category]int64), KindsByPlace: []inventory.PlaceCount{}}
	matchesByPlace := map[string]int64{}
	kindsHeldByPlace := map[string]int64{}
	for _, component := range repository.components {
		matches := matchesQuery(component, filter.Query)
		inCategory := filter.Category == "" || filter.Category == component.Category
		for _, line := range component.Stock {
			kindsHeldByPlace[line.Location]++
			if matches && inCategory {
				matchesByPlace[line.Location]++
			}
		}
		pieces, kept := quantityInPlace(component, filter.Place)
		if !matches || !kept {
			continue
		}
		totals.KindsByCategory[component.Category]++
		if inCategory {
			totals.Kinds++
			totals.Pieces += pieces
		}
	}
	for location := range kindsHeldByPlace {
		totals.KindsByPlace = append(totals.KindsByPlace, inventory.PlaceCount{Location: location, Kinds: matchesByPlace[location]})
	}
	sort.Slice(totals.KindsByPlace, func(left, right int) bool {
		leftPlace, rightPlace := totals.KindsByPlace[left].Location, totals.KindsByPlace[right].Location
		if kindsHeldByPlace[leftPlace] != kindsHeldByPlace[rightPlace] {
			return kindsHeldByPlace[leftPlace] > kindsHeldByPlace[rightPlace]
		}
		return leftPlace < rightPlace
	})
	return totals, nil
}

// quantityInPlace reports how many pieces of the component are in the place, and whether it is
// kept there at all. A nil place means anywhere.
func quantityInPlace(component inventory.Component, place *string) (int64, bool) {
	if place == nil {
		return int64(component.Quantity), true
	}
	for _, line := range component.Stock {
		if line.Location == *place {
			return int64(line.Quantity), true
		}
	}
	return 0, false
}

func matchesQuery(component inventory.Component, query string) bool {
	query = strings.ToLower(query)
	return query == "" ||
		strings.Contains(strings.ToLower(component.Name), query) ||
		strings.Contains(strings.ToLower(component.PartNumber), query)
}

func (repository *FakeRepository) Get(_ context.Context, id uuid.UUID) (inventory.Component, error) {
	repository.mu.RLock()
	defer repository.mu.RUnlock()
	component, ok := repository.components[id]
	if !ok {
		return inventory.Component{}, inventory.ErrNotFound
	}
	return cloneComponent(component), nil
}

func (repository *FakeRepository) Create(_ context.Context, input inventory.ComponentInput) (inventory.Component, error) {
	input = input.Normalized()
	repository.mu.Lock()
	defer repository.mu.Unlock()
	if existingID, taken := repository.nameOwner(input.Name, uuid.Nil); taken {
		return inventory.Component{}, &inventory.NameTakenError{ExistingID: existingID}
	}
	now := time.Now().UTC()
	component := inventory.Component{
		ID:           uuid.New(),
		Name:         input.Name,
		Category:     input.Category,
		Manufacturer: input.Manufacturer,
		PartNumber:   input.PartNumber,
		Specs:        cloneSpecs(input.Specs),
		Notes:        input.Notes,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	setStock(&component, input.StartingStock())
	repository.components[component.ID] = component
	return cloneComponent(component), nil
}

// The caller holds the lock.
func (repository *FakeRepository) nameOwner(name string, except uuid.UUID) (uuid.UUID, bool) {
	for id, component := range repository.components {
		if id != except && strings.EqualFold(component.Name, name) {
			return id, true
		}
	}
	return uuid.Nil, false
}

func (repository *FakeRepository) Update(_ context.Context, id uuid.UUID, input inventory.ComponentInput) (inventory.Component, error) {
	input = input.Normalized()
	repository.mu.Lock()
	defer repository.mu.Unlock()
	component, ok := repository.components[id]
	if !ok {
		return inventory.Component{}, inventory.ErrNotFound
	}
	if existingID, taken := repository.nameOwner(input.Name, id); taken {
		return inventory.Component{}, &inventory.NameTakenError{ExistingID: existingID}
	}
	component.Name = input.Name
	component.Category = input.Category
	component.Manufacturer = input.Manufacturer
	component.PartNumber = input.PartNumber
	component.Specs = cloneSpecs(input.Specs)
	component.Notes = input.Notes
	component.UpdatedAt = time.Now().UTC()
	repository.components[id] = component
	return cloneComponent(component), nil
}

func (repository *FakeRepository) Delete(_ context.Context, id uuid.UUID) error {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	if _, ok := repository.components[id]; !ok {
		return inventory.ErrNotFound
	}
	delete(repository.components, id)
	return nil
}

func (repository *FakeRepository) AdjustQuantity(_ context.Context, id uuid.UUID, location string, delta int32) (inventory.Component, error) {
	return repository.changeStock(id, func(stock map[string]int32, total int32) error {
		location = strings.TrimSpace(location)
		if total+delta > inventory.MaxQuantity || stock[location]+delta < 0 {
			return inventory.ErrInsufficientQuantity
		}
		stock[location] += delta
		return nil
	})
}

func (repository *FakeRepository) MoveStock(_ context.Context, id uuid.UUID, move inventory.StockMove) (inventory.Component, error) {
	move = move.Normalized()
	return repository.changeStock(id, func(stock map[string]int32, _ int32) error {
		held, ok := stock[move.From]
		if !ok {
			return &inventory.ValidationError{Fields: map[string]string{"from": "is not a place this component is in"}}
		}
		if held == 0 {
			delete(stock, move.From)
			stock[move.To] = 0
			return nil
		}
		if move.Quantity < 1 {
			return &inventory.ValidationError{Fields: map[string]string{"quantity": "must be at least 1"}}
		}
		if move.Quantity > held {
			return inventory.ErrInsufficientQuantity
		}
		stock[move.From] -= move.Quantity
		stock[move.To] += move.Quantity
		return nil
	})
}

func (repository *FakeRepository) changeStock(id uuid.UUID, change func(stock map[string]int32, total int32) error) (inventory.Component, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	component, ok := repository.components[id]
	if !ok {
		return inventory.Component{}, inventory.ErrNotFound
	}
	stock := make(map[string]int32, len(component.Stock))
	for _, line := range component.Stock {
		stock[line.Location] = line.Quantity
	}
	if err := change(stock, component.Quantity); err != nil {
		return inventory.Component{}, err
	}
	lines := make([]inventory.StockLine, 0, len(stock))
	for location, quantity := range stock {
		lines = append(lines, inventory.StockLine{Location: location, Quantity: quantity})
	}
	setStock(&component, lines)
	component.UpdatedAt = time.Now().UTC()
	repository.components[id] = component
	return cloneComponent(component), nil
}

// Keeps the stock the way the database does: fullest first, an empty place only when alone.
func setStock(component *inventory.Component, lines []inventory.StockLine) {
	lines = slices.Clone(lines)
	sort.Slice(lines, func(left, right int) bool {
		if lines[left].Quantity != lines[right].Quantity {
			return lines[left].Quantity > lines[right].Quantity
		}
		return lines[left].Location < lines[right].Location
	})
	for len(lines) > 1 && lines[len(lines)-1].Quantity == 0 {
		lines = lines[:len(lines)-1]
	}
	component.Stock = lines
	component.Quantity = 0
	for _, line := range lines {
		component.Quantity += line.Quantity
	}
}

func cloneComponent(component inventory.Component) inventory.Component {
	component.Specs = cloneSpecs(component.Specs)
	component.Stock = slices.Clone(component.Stock)
	return component
}

func cloneSpecs(specs map[string]any) map[string]any {
	encoded, err := json.Marshal(specs)
	if err != nil {
		return map[string]any{}
	}
	var cloned map[string]any
	if err := json.Unmarshal(encoded, &cloned); err != nil {
		return map[string]any{}
	}
	if cloned == nil {
		return map[string]any{}
	}
	return cloned
}

var _ inventory.Repository = (*FakeRepository)(nil)
