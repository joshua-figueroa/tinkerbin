package inventory

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
)

type Category string

const (
	CategoryMicrocontroller Category = "microcontroller"
	CategorySensor          Category = "sensor"
	CategoryActuator        Category = "actuator"
	CategoryDisplay         Category = "display"
	CategoryCommunication   Category = "communication"
	CategoryPower           Category = "power"
	CategoryPassive         Category = "passive"
	CategoryModule          Category = "module"
	CategoryTool            Category = "tool"
	CategoryOther           Category = "other"
)

var AllCategories = []Category{
	CategoryMicrocontroller,
	CategorySensor,
	CategoryActuator,
	CategoryDisplay,
	CategoryCommunication,
	CategoryPower,
	CategoryPassive,
	CategoryModule,
	CategoryTool,
	CategoryOther,
}

func (category Category) Valid() bool {
	for _, candidate := range AllCategories {
		if category == candidate {
			return true
		}
	}
	return false
}

type Component struct {
	ID           uuid.UUID      `json:"id"`
	Name         string         `json:"name"`
	Category     Category       `json:"category"`
	Manufacturer string         `json:"manufacturer"`
	PartNumber   string         `json:"part_number"`
	Quantity     int32          `json:"quantity"`
	Location     string         `json:"location"`
	Specs        map[string]any `json:"specs"`
	Notes        string         `json:"notes"`
	CreatedAt    time.Time      `json:"created_at"`
	UpdatedAt    time.Time      `json:"updated_at"`
}

type ComponentInput struct {
	Name         string         `json:"name"`
	Category     Category       `json:"category"`
	Manufacturer string         `json:"manufacturer"`
	PartNumber   string         `json:"part_number"`
	Quantity     int32          `json:"quantity"`
	Location     string         `json:"location"`
	Specs        map[string]any `json:"specs"`
	Notes        string         `json:"notes"`
}

func (input ComponentInput) Normalized() ComponentInput {
	input.Name = strings.TrimSpace(input.Name)
	input.Category = Category(strings.TrimSpace(string(input.Category)))
	input.Manufacturer = strings.TrimSpace(input.Manufacturer)
	input.PartNumber = strings.TrimSpace(input.PartNumber)
	input.Location = strings.TrimSpace(input.Location)
	input.Notes = strings.TrimSpace(input.Notes)
	if input.Specs == nil {
		input.Specs = map[string]any{}
	}
	return input
}

func (input ComponentInput) Validate() error {
	input = input.Normalized()
	fields := make(map[string]string)
	if runeLength(input.Name) < 1 || runeLength(input.Name) > 120 {
		fields["name"] = "must be between 1 and 120 characters"
	}
	if !input.Category.Valid() {
		fields["category"] = "is not a supported category"
	}
	if input.Quantity < 0 || input.Quantity > 100000 {
		fields["quantity"] = "must be between 0 and 100000"
	}
	if runeLength(input.Manufacturer) > 120 {
		fields["manufacturer"] = "must be at most 120 characters"
	}
	if runeLength(input.PartNumber) > 120 {
		fields["part_number"] = "must be at most 120 characters"
	}
	if runeLength(input.Location) > 120 {
		fields["location"] = "must be at most 120 characters"
	}
	if runeLength(input.Notes) > 2000 {
		fields["notes"] = "must be at most 2000 characters"
	}
	for field, value := range map[string]string{
		"name": input.Name, "manufacturer": input.Manufacturer, "part_number": input.PartNumber,
		"location": input.Location, "notes": input.Notes,
	} {
		if containsNull(value) {
			fields[field] = nullCharacterMessage
		}
	}
	specsJSON, err := json.Marshal(input.Specs)
	if err != nil {
		fields["specs"] = "must contain valid JSON values"
	} else if len(specsJSON) > 16*1024 {
		fields["specs"] = "must be at most 16 KiB"
	} else if containsNull(input.Specs) {
		fields["specs"] = nullCharacterMessage
	}
	if len(fields) > 0 {
		return &ValidationError{Fields: fields}
	}
	return nil
}

type ValidationError struct {
	Fields map[string]string
}

func (err *ValidationError) Error() string {
	return "component input is invalid"
}

func runeLength(value string) int { return utf8.RuneCountInString(value) }

const nullCharacterMessage = "must not contain a null character"

// containsNull reports whether any text in a JSON value holds a null
// character, which Postgres can't store.
func containsNull(value any) bool {
	switch value := value.(type) {
	case string:
		return strings.ContainsRune(value, 0)
	case []any:
		return slices.ContainsFunc(value, containsNull)
	case map[string]any:
		for key, item := range value {
			if containsNull(key) || containsNull(item) {
				return true
			}
		}
	}
	return false
}

var (
	ErrNotFound             = errors.New("component not found")
	ErrInsufficientQuantity = errors.New("insufficient component quantity")
	// ErrInUse means a project holds parts taken from the component.
	ErrInUse = errors.New("component is held by a project")
)

// MaxListLimit is the most components one List call returns.
const MaxListLimit = 500

type ListFilter struct {
	Query    string
	Category Category
	// Limit is how many components to return. Zero, or anything above MaxListLimit, means MaxListLimit.
	Limit int32
	// Offset is how many matching components to skip before the first one returned.
	Offset int32
}

// ListTotals describes everything a ListFilter matches, not only the page that List returns.
type ListTotals struct {
	// Kinds is the number of components matching the query and the category.
	Kinds int64
	// Pieces is the summed quantity of those components.
	Pieces int64
	// KindsByCategory counts the components matching the query in each category, whatever
	// filter.Category is. A category with no matches is left out.
	KindsByCategory map[Category]int64
}

type Repository interface {
	List(ctx context.Context, filter ListFilter) ([]Component, error)
	// Totals ignores filter.Limit and filter.Offset.
	Totals(ctx context.Context, filter ListFilter) (ListTotals, error)
	Get(ctx context.Context, id uuid.UUID) (Component, error)
	Create(ctx context.Context, input ComponentInput) (Component, error)
	// Update ignores input.Quantity: only AdjustQuantity and projects change stock.
	Update(ctx context.Context, id uuid.UUID, input ComponentInput) (Component, error)
	Delete(ctx context.Context, id uuid.UUID) error
	AdjustQuantity(ctx context.Context, id uuid.UUID, delta int32) (Component, error)
}
