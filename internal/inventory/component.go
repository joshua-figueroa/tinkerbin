package inventory

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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
	ID           uuid.UUID `json:"id"`
	Name         string    `json:"name"`
	Category     Category  `json:"category"`
	Manufacturer string    `json:"manufacturer"`
	PartNumber   string    `json:"part_number"`
	Quantity     int32     `json:"quantity"`
	// At least one place, fullest first. An empty place is only ever the last one left.
	Stock     []StockLine    `json:"stock"`
	Specs     map[string]any `json:"specs"`
	Notes     string         `json:"notes"`
	CreatedAt time.Time      `json:"created_at"`
	UpdatedAt time.Time      `json:"updated_at"`
}

// An empty Location is stock with no place written down.
type StockLine struct {
	Location string `json:"location"`
	Quantity int32  `json:"quantity"`
}

// When From holds nothing it is renamed to To, and Quantity is ignored.
type StockMove struct {
	From     string `json:"from"`
	To       string `json:"to"`
	Quantity int32  `json:"quantity"`
}

func (move StockMove) Normalized() StockMove {
	move.From = strings.TrimSpace(move.From)
	move.To = strings.TrimSpace(move.To)
	return move
}

func (move StockMove) Validate() error {
	move = move.Normalized()
	fields := make(map[string]string)
	if message := locationProblem(move.To); message != "" {
		fields["to"] = message
	} else if move.To == move.From {
		fields["to"] = "must be a different place"
	}
	if move.Quantity < 0 || move.Quantity > MaxQuantity {
		fields["quantity"] = "must be between 0 and 100000"
	}
	if len(fields) > 0 {
		return &ValidationError{Fields: fields}
	}
	return nil
}

const MaxQuantity = 100000

func ValidateLocation(location string) error {
	if message := locationProblem(strings.TrimSpace(location)); message != "" {
		return &ValidationError{Fields: map[string]string{"location": message}}
	}
	return nil
}

func locationProblem(location string) string {
	if runeLength(location) > 120 {
		return "must be at most 120 characters"
	}
	if containsNull(location) {
		return nullCharacterMessage
	}
	return ""
}

type ComponentInput struct {
	Name         string   `json:"name"`
	Category     Category `json:"category"`
	Manufacturer string   `json:"manufacturer"`
	PartNumber   string   `json:"part_number"`
	// Stock is what a new component starts with, one line for each place. Update ignores it.
	Stock []StockLine    `json:"stock"`
	Specs map[string]any `json:"specs"`
	Notes string         `json:"notes"`
}

// StartingStock is Stock as it is kept: at least one place, and an empty one only when alone.
func (input ComponentInput) StartingStock() []StockLine {
	stocked := slices.DeleteFunc(slices.Clone(input.Stock), func(line StockLine) bool { return line.Quantity == 0 })
	if len(stocked) > 0 {
		return stocked
	}
	if len(input.Stock) > 0 {
		return input.Stock[:1]
	}
	return []StockLine{{}}
}

func (input ComponentInput) Normalized() ComponentInput {
	input.Name = strings.TrimSpace(input.Name)
	input.Category = Category(strings.TrimSpace(string(input.Category)))
	input.Manufacturer = strings.TrimSpace(input.Manufacturer)
	input.PartNumber = strings.TrimSpace(input.PartNumber)
	input.Stock = slices.Clone(input.Stock)
	for index := range input.Stock {
		input.Stock[index].Location = strings.TrimSpace(input.Stock[index].Location)
	}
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
	validateStock(input.Stock, fields)
	if runeLength(input.Manufacturer) > 120 {
		fields["manufacturer"] = "must be at most 120 characters"
	}
	if runeLength(input.PartNumber) > 120 {
		fields["part_number"] = "must be at most 120 characters"
	}
	if runeLength(input.Notes) > 2000 {
		fields["notes"] = "must be at most 2000 characters"
	}
	for field, value := range map[string]string{
		"name": input.Name, "manufacturer": input.Manufacturer, "part_number": input.PartNumber,
		"notes": input.Notes,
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

// validateStock names a field by its line, such as "stock.1.location".
func validateStock(stock []StockLine, fields map[string]string) {
	seen := make(map[string]bool, len(stock))
	var total int64
	for index, line := range stock {
		if line.Quantity < 0 || line.Quantity > MaxQuantity {
			fields[fmt.Sprintf("stock.%d.quantity", index)] = "must be between 0 and 100000"
		} else {
			total += int64(line.Quantity)
		}
		if message := locationProblem(line.Location); message != "" {
			fields[fmt.Sprintf("stock.%d.location", index)] = message
		} else if seen[line.Location] {
			fields[fmt.Sprintf("stock.%d.location", index)] = "is already listed"
		}
		seen[line.Location] = true
	}
	if total > MaxQuantity {
		fields["stock"] = "must add up to at most 100000"
	}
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

// Names are compared without regard to case.
type NameTakenError struct {
	ExistingID uuid.UUID
}

func (err *NameTakenError) Error() string {
	return "a component with this name already exists"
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
	// Place narrows the list to components kept in one place. Nil means every place, and a
	// pointer to "" means the pieces with no place written down.
	Place *string
	// Limit is how many components to return. Zero, or anything above MaxListLimit, means MaxListLimit.
	Limit int32
	// Offset is how many matching components to skip before the first one returned.
	Offset int32
}

// ListTotals describes everything a ListFilter matches, not only the page that List returns.
type ListTotals struct {
	// Kinds is the number of components matching the query, the category and the place.
	Kinds int64
	// Pieces is the summed quantity of those components. With filter.Place set it counts only
	// the pieces kept there.
	Pieces int64
	// KindsByCategory counts the components matching the query and the place in each category,
	// whatever filter.Category is. A category with no matches is left out.
	KindsByCategory map[Category]int64
	// KindsByPlace lists every place, the one holding the most kinds first, with how many of its
	// components match the query and the category, whatever filter.Place is. A place with no
	// matches stays in the list, and a component kept in two places counts in both.
	KindsByPlace []PlaceCount
}

type PlaceCount struct {
	// Location is empty for the pieces with no place written down.
	Location string `json:"location"`
	Kinds    int64  `json:"kinds"`
}

type Repository interface {
	List(ctx context.Context, filter ListFilter) ([]Component, error)
	// Totals ignores filter.Limit and filter.Offset.
	Totals(ctx context.Context, filter ListFilter) (ListTotals, error)
	Get(ctx context.Context, id uuid.UUID) (Component, error)
	// Create and Update return a *NameTakenError when another component has the name.
	Create(ctx context.Context, input ComponentInput) (Component, error)
	// Update ignores input.Stock: only AdjustQuantity, MoveStock and projects change stock.
	Update(ctx context.Context, id uuid.UUID, input ComponentInput) (Component, error)
	Delete(ctx context.Context, id uuid.UUID) error
	// Adding to a place the component isn't in yet starts it.
	AdjustQuantity(ctx context.Context, id uuid.UUID, location string, delta int32) (Component, error)
	MoveStock(ctx context.Context, id uuid.UUID, move StockMove) (Component, error)
}
