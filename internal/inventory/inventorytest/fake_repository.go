package inventorytest

import (
	"context"
	"encoding/json"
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
	query := strings.ToLower(filter.Query)
	components := make([]inventory.Component, 0, len(repository.components))
	for _, component := range repository.components {
		if filter.Category != "" && component.Category != filter.Category {
			continue
		}
		if query != "" && !strings.Contains(strings.ToLower(component.Name), query) && !strings.Contains(strings.ToLower(component.PartNumber), query) {
			continue
		}
		components = append(components, cloneComponent(component))
	}
	sort.Slice(components, func(left, right int) bool {
		return strings.ToLower(components[left].Name) < strings.ToLower(components[right].Name)
	})
	if len(components) > 500 {
		components = components[:500]
	}
	return components, nil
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
	now := time.Now().UTC()
	component := inventory.Component{
		ID:           uuid.New(),
		Name:         input.Name,
		Category:     input.Category,
		Manufacturer: input.Manufacturer,
		PartNumber:   input.PartNumber,
		Quantity:     input.Quantity,
		Location:     input.Location,
		Specs:        cloneSpecs(input.Specs),
		Notes:        input.Notes,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	repository.mu.Lock()
	repository.components[component.ID] = component
	repository.mu.Unlock()
	return cloneComponent(component), nil
}

func (repository *FakeRepository) Update(_ context.Context, id uuid.UUID, input inventory.ComponentInput) (inventory.Component, error) {
	input = input.Normalized()
	repository.mu.Lock()
	defer repository.mu.Unlock()
	component, ok := repository.components[id]
	if !ok {
		return inventory.Component{}, inventory.ErrNotFound
	}
	component.Name = input.Name
	component.Category = input.Category
	component.Manufacturer = input.Manufacturer
	component.PartNumber = input.PartNumber
	component.Quantity = input.Quantity
	component.Location = input.Location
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

func (repository *FakeRepository) AdjustQuantity(_ context.Context, id uuid.UUID, delta int32) (inventory.Component, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	component, ok := repository.components[id]
	if !ok {
		return inventory.Component{}, inventory.ErrNotFound
	}
	nextQuantity := component.Quantity + delta
	if nextQuantity < 0 || nextQuantity > 100000 {
		return inventory.Component{}, inventory.ErrInsufficientQuantity
	}
	component.Quantity = nextQuantity
	component.UpdatedAt = time.Now().UTC()
	repository.components[id] = component
	return cloneComponent(component), nil
}

func cloneComponent(component inventory.Component) inventory.Component {
	component.Specs = cloneSpecs(component.Specs)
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
