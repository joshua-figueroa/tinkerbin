// Package projects holds saved builds: their details, parts list and the
// parts they currently hold from the inventory.
package projects

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
)

type Status string

const (
	StatusPlanned  Status = "planned"
	StatusBuilding Status = "building"
	StatusFinished Status = "finished"
)

func (status Status) Valid() bool {
	return status == StatusPlanned || status == StatusBuilding || status == StatusFinished
}

// Difficulty is empty for a project that was started blank.
type Difficulty string

func (difficulty Difficulty) Valid() bool {
	switch difficulty {
	case "", "beginner", "intermediate", "advanced":
		return true
	}
	return false
}

const (
	maxTitleLength       = 80
	maxDescriptionLength = 2000
	maxNotesLength       = 20000
	maxPartNameLength    = 120
	maxPartQuantity      = 100000
	maxPartsPerProject   = 200
	maxComponentStock    = 100000
	maxCodeBytes         = 200 * 1024
)

type Project struct {
	ID          uuid.UUID  `json:"id"`
	Title       string     `json:"title"`
	Description string     `json:"description"`
	Difficulty  Difficulty `json:"difficulty"`
	Status      Status     `json:"status"`
	Notes       string     `json:"notes"`
	Version     int32      `json:"version"`
	Parts       []Part     `json:"parts"`
	// Diagram is Wokwi diagram.json text exactly as it was saved, or nil when
	// the project has no wiring yet.
	Diagram      *string `json:"diagram"`
	Code         string  `json:"code"`
	CodeFilename string  `json:"code_filename"`
	// The FromAIDraft flags say the saved wiring or code started as an AI draft.
	WiringFromAIDraft bool      `json:"wiring_from_ai_draft"`
	CodeFromAIDraft   bool      `json:"code_from_ai_draft"`
	CreatedAt         time.Time `json:"created_at"`
	UpdatedAt         time.Time `json:"updated_at"`
}

// Part is one line of a project's parts list. ComponentID, Category and
// InStock are nil for a part to buy.
type Part struct {
	ID             uuid.UUID           `json:"id"`
	ComponentID    *uuid.UUID          `json:"component_id"`
	Name           string              `json:"name"`
	Category       *inventory.Category `json:"category"`
	PartNumber     string              `json:"part_number"`
	QuantityNeeded int32               `json:"quantity_needed"`
	QuantityTaken  int32               `json:"quantity_taken"`
	// Returning parts puts them back in these places.
	TakenFrom []TakenFrom `json:"taken_from"`
	InStock   *int32      `json:"in_stock"`
	// Short is how many more are needed than the project holds plus what is in stock.
	Short int32 `json:"short"`
}

type TakenFrom struct {
	Location string `json:"location"`
	Quantity int32  `json:"quantity"`
}

type Summary struct {
	ID         uuid.UUID  `json:"id"`
	Title      string     `json:"title"`
	Difficulty Difficulty `json:"difficulty"`
	Status     Status     `json:"status"`
	PartCount  int32      `json:"part_count"`
	HoldsParts bool       `json:"holds_parts"`
	UpdatedAt  time.Time  `json:"updated_at"`
}

// ComponentUse says that a project lists a component, and whether it holds any.
type ComponentUse struct {
	ProjectID  uuid.UUID `json:"id"`
	Title      string    `json:"title"`
	HoldsParts bool      `json:"holds_parts"`
}

type OwnedPartInput struct {
	ComponentID uuid.UUID `json:"component_id"`
	Quantity    int32     `json:"quantity"`
}

type PurchaseInput struct {
	Name     string `json:"name"`
	Quantity int32  `json:"quantity"`
}

// CreateInput is what an idea card holds. A blank project has only a title.
type CreateInput struct {
	Title       string           `json:"title"`
	Description string           `json:"description"`
	Difficulty  Difficulty       `json:"difficulty"`
	Parts       []OwnedPartInput `json:"parts"`
	Purchases   []PurchaseInput  `json:"purchases"`
}

func (input CreateInput) Normalized() CreateInput {
	input.Title = strings.TrimSpace(input.Title)
	input.Description = strings.TrimSpace(input.Description)
	purchases := make([]PurchaseInput, len(input.Purchases))
	for index, purchase := range input.Purchases {
		purchases[index] = PurchaseInput{Name: strings.TrimSpace(purchase.Name), Quantity: purchase.Quantity}
	}
	input.Purchases = purchases
	return input
}

func (input CreateInput) Validate() error {
	input = input.Normalized()
	fields := make(map[string]string)
	validateTitle(fields, input.Title)
	validateDescription(fields, input.Description)
	if !input.Difficulty.Valid() {
		fields["difficulty"] = "is not a supported difficulty"
	}
	if len(input.Parts)+len(input.Purchases) > maxPartsPerProject {
		// Stop here rather than report every line of an oversized list.
		fields["parts"] = fmt.Sprintf("must have at most %d lines", maxPartsPerProject)
		return validationResult(fields)
	}
	seenComponents := make(map[uuid.UUID]bool, len(input.Parts))
	for index, part := range input.Parts {
		if part.ComponentID == uuid.Nil {
			fields[fmt.Sprintf("parts[%d].component_id", index)] = "is required"
		} else if seenComponents[part.ComponentID] {
			fields[fmt.Sprintf("parts[%d].component_id", index)] = "is listed more than once"
		}
		seenComponents[part.ComponentID] = true
		validateQuantity(fields, fmt.Sprintf("parts[%d].quantity", index), part.Quantity)
	}
	for index, purchase := range input.Purchases {
		validatePartName(fields, fmt.Sprintf("purchases[%d].name", index), purchase.Name)
		validateQuantity(fields, fmt.Sprintf("purchases[%d].quantity", index), purchase.Quantity)
	}
	return validationResult(fields)
}

type DetailsInput struct {
	Title       string     `json:"title"`
	Description string     `json:"description"`
	Difficulty  Difficulty `json:"difficulty"`
	Status      Status     `json:"status"`
	Notes       string     `json:"notes"`
	Version     int32      `json:"version"`
}

func (input DetailsInput) Normalized() DetailsInput {
	input.Title = strings.TrimSpace(input.Title)
	input.Description = strings.TrimSpace(input.Description)
	return input
}

func (input DetailsInput) Validate() error {
	input = input.Normalized()
	fields := make(map[string]string)
	validateTitle(fields, input.Title)
	validateDescription(fields, input.Description)
	if !input.Difficulty.Valid() {
		fields["difficulty"] = "is not a supported difficulty"
	}
	if !input.Status.Valid() {
		fields["status"] = "must be planned, building or finished"
	}
	if utf8.RuneCountInString(input.Notes) > maxNotesLength {
		fields["notes"] = fmt.Sprintf("must be at most %d characters", maxNotesLength)
	}
	validateNoNull(fields, "notes", input.Notes)
	return validationResult(fields)
}

// NewPartInput adds a line. With a ComponentID it is an inventory part and the
// name comes from the component. Without one it is a part to buy with Name.
type NewPartInput struct {
	ComponentID *uuid.UUID `json:"component_id"`
	Name        string     `json:"name"`
	Quantity    int32      `json:"quantity"`
	Version     int32      `json:"version"`
}

func (input NewPartInput) Validate() error {
	fields := make(map[string]string)
	if input.ComponentID == nil {
		validatePartName(fields, "name", strings.TrimSpace(input.Name))
	} else if strings.TrimSpace(input.Name) != "" {
		fields["name"] = "is taken from the component and must be left out"
	}
	validateQuantity(fields, "quantity", input.Quantity)
	return validationResult(fields)
}

// PartChange changes a line's quantity. Name applies only to a part to buy.
type PartChange struct {
	Name     string `json:"name"`
	Quantity int32  `json:"quantity"`
	Version  int32  `json:"version"`
}

// AddToInventoryInput turns a part to buy into an inventory part: link the
// component in ComponentID, or create one from Name, Category and Quantity.
type AddToInventoryInput struct {
	ComponentID *uuid.UUID         `json:"component_id"`
	Name        string             `json:"name"`
	Category    inventory.Category `json:"category"`
	Quantity    int32              `json:"quantity"`
	Version     int32              `json:"version"`
}

// DiagramInput replaces the wiring diagram. A nil Diagram removes it.
type DiagramInput struct {
	Diagram     *string `json:"diagram"`
	FromAIDraft bool    `json:"from_ai_draft"`
	Version     int32   `json:"version"`
}

// CodeInput replaces the project's one code file.
type CodeInput struct {
	Filename    string `json:"filename"`
	Code        string `json:"code"`
	FromAIDraft bool   `json:"from_ai_draft"`
	Version     int32  `json:"version"`
}

var codeFilenamePattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)

func (input CodeInput) Validate() error {
	fields := make(map[string]string)
	if !codeFilenamePattern.MatchString(input.Filename) {
		fields["filename"] = "must be 1 to 64 letters, digits, dots, dashes or underscores, starting with a letter or digit"
	}
	if len(input.Code) > maxCodeBytes {
		fields["code"] = "must be at most 200 KiB"
	}
	if !utf8.ValidString(input.Code) || strings.ContainsRune(input.Code, 0) {
		fields["code"] = "must be plain text"
	}
	return validationResult(fields)
}

type ValidationError struct {
	Fields map[string]string
}

func (err *ValidationError) Error() string { return "project input is invalid" }

// ShortPart is one line that could not be taken from stock.
type ShortPart struct {
	PartID      uuid.UUID `json:"part_id"`
	ComponentID uuid.UUID `json:"component_id"`
	Name        string    `json:"name"`
	// Needed is how many are still to be taken for this line.
	Needed  int32 `json:"needed"`
	InStock int32 `json:"in_stock"`
	Short   int32 `json:"short"`
}

// InsufficientStockError means nothing was taken because these parts are short.
type InsufficientStockError struct {
	ShortParts []ShortPart
}

func (err *InsufficientStockError) Error() string { return "not enough stock for the project" }

// StockLimitError means nothing was returned because these components would
// pass the stock limit.
type StockLimitError struct {
	ComponentNames []string
}

func (err *StockLimitError) Error() string { return "returning parts would pass the stock limit" }

var (
	ErrNotFound       = errors.New("project not found")
	ErrPartNotFound   = errors.New("project part not found")
	ErrProjectChanged = errors.New("project changed since it was loaded")
	ErrHoldsParts     = errors.New("project holds parts from stock")
	ErrPartHeld       = errors.New("project part holds stock")
)

type Repository interface {
	List(ctx context.Context) ([]Summary, error)
	Get(ctx context.Context, id uuid.UUID) (Project, error)
	Create(ctx context.Context, input CreateInput) (Project, error)
	UpdateDetails(ctx context.Context, id uuid.UUID, input DetailsInput) (Project, error)
	// Delete refuses with ErrHoldsParts when the project holds parts and returnParts is nil.
	Delete(ctx context.Context, id uuid.UUID, returnParts *bool) error
	AddPart(ctx context.Context, id uuid.UUID, input NewPartInput) (Project, error)
	ChangePart(ctx context.Context, id, partID uuid.UUID, change PartChange) (Project, error)
	RemovePart(ctx context.Context, id, partID uuid.UUID, version int32) (Project, error)
	AddPartToInventory(ctx context.Context, id, partID uuid.UUID, input AddToInventoryInput) (Project, error)
	TakeParts(ctx context.Context, id uuid.UUID, version int32) (Project, error)
	ReturnParts(ctx context.Context, id uuid.UUID, version int32) (Project, error)
	ListComponentUses(ctx context.Context, componentID uuid.UUID) ([]ComponentUse, error)
	SaveDiagram(ctx context.Context, id uuid.UUID, input DiagramInput) (Project, error)
	SaveCode(ctx context.Context, id uuid.UUID, input CodeInput) (Project, error)
}

func validateTitle(fields map[string]string, title string) {
	if length := utf8.RuneCountInString(title); length < 1 || length > maxTitleLength {
		fields["title"] = fmt.Sprintf("must be between 1 and %d characters", maxTitleLength)
	}
	validateNoNull(fields, "title", title)
}

func validateDescription(fields map[string]string, description string) {
	if utf8.RuneCountInString(description) > maxDescriptionLength {
		fields["description"] = fmt.Sprintf("must be at most %d characters", maxDescriptionLength)
	}
	validateNoNull(fields, "description", description)
}

func validatePartName(fields map[string]string, field, name string) {
	if length := utf8.RuneCountInString(name); length < 1 || length > maxPartNameLength {
		fields[field] = fmt.Sprintf("must be between 1 and %d characters", maxPartNameLength)
	}
	validateNoNull(fields, field, name)
}

// Postgres can't store a null character in text.
func validateNoNull(fields map[string]string, field, value string) {
	if strings.ContainsRune(value, 0) {
		fields[field] = "must not contain a null character"
	}
}

func validateQuantity(fields map[string]string, field string, quantity int32) {
	if quantity < 1 || quantity > maxPartQuantity {
		fields[field] = fmt.Sprintf("must be between 1 and %d", maxPartQuantity)
	}
}

func validationResult(fields map[string]string) error {
	if len(fields) > 0 {
		return &ValidationError{Fields: fields}
	}
	return nil
}
