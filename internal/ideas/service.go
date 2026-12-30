package ideas

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
)

const (
	maxInventoryRows  = 80
	maxInventoryBytes = 24 * 1024
	outputTokens      = 4096
)

var (
	ErrInvalidInput        = errors.New("invalid ideas input")
	ErrNotConfigured       = errors.New("ideas are not configured")
	ErrInventoryEmpty      = errors.New("inventory is empty")
	ErrKeyRejected         = errors.New("provider rejected the key")
	ErrRateLimited         = errors.New("provider rate limited the request")
	ErrTimeout             = errors.New("provider request timed out")
	ErrUnusableResponse    = errors.New("provider response is unusable")
	ErrIncompleteResponse  = fmt.Errorf("%w: incomplete", ErrUnusableResponse)
	ErrRefusedResponse     = fmt.Errorf("%w: refused", ErrUnusableResponse)
	ErrProviderUnavailable = errors.New("provider is unavailable")
)

type Status struct {
	Available      bool   `json:"available"`
	Provider       string `json:"provider,omitempty"`
	MissingSetting string `json:"missing_setting,omitempty"`
	HasStock       *bool  `json:"has_stock,omitempty"`
}

type Input struct {
	Mood          string `json:"mood,omitempty"`
	MaxExtraParts int    `json:"max_extra_parts"`
}

func (input Input) Normalize() (Input, error) {
	input.Mood = strings.TrimSpace(input.Mood)
	if utf8.RuneCountInString(input.Mood) > 200 || input.MaxExtraParts < 0 || input.MaxExtraParts > 2 {
		return Input{}, ErrInvalidInput
	}
	return input, nil
}

type Result struct {
	Ideas            []Idea `json:"ideas"`
	InventoryLimited bool   `json:"inventory_limited"`
}
type Idea struct {
	ID          string      `json:"id,omitempty"` // Assigned only to the stored copy.
	Title       string      `json:"title"`
	Description string      `json:"description"`
	Difficulty  string      `json:"difficulty"`
	OwnedParts  []OwnedPart `json:"owned_parts"`
	Purchases   []Purchase  `json:"purchases"`
}
type OwnedPart struct {
	ComponentID uuid.UUID          `json:"component_id"`
	Name        string             `json:"name"`
	Category    inventory.Category `json:"category"`
	Quantity    int32              `json:"quantity"`
}
type Purchase struct {
	Name     string `json:"name"`
	Quantity int32  `json:"quantity"`
}

type ProjectSuggester interface {
	Status(context.Context) (Status, error)
	Generate(context.Context, Input) (Result, error)
}

type StockReader interface {
	HasIdeasStock(context.Context) (bool, error)
	ListIdeasStock(context.Context) ([]inventory.IdeasComponent, error)
}

type providerRequest struct {
	data         string
	instructions string
	schemaName   string
	schema       map[string]any
	outputTokens int
	images       []ImageInput
	webResearch  bool
	usage        *tokenUsage
}
type adapter interface {
	generate(context.Context, providerRequest) (string, error)
}
type suggester struct {
	provider string
	stock    StockReader
	adapter  adapter
}

func newSuggester(provider string, stock StockReader, adapter adapter) ProjectSuggester {
	return suggester{provider: provider, stock: stock, adapter: adapter}
}

func (s suggester) Status(ctx context.Context) (Status, error) {
	stocked, err := s.stock.HasIdeasStock(ctx)
	if err != nil {
		return Status{}, err
	}
	return Status{Available: true, Provider: s.provider, HasStock: &stocked}, nil
}

func (s suggester) Generate(ctx context.Context, input Input) (Result, error) {
	input, err := input.Normalize()
	if err != nil {
		return Result{}, err
	}
	rows, err := s.stock.ListIdeasStock(ctx)
	if err != nil {
		return Result{}, err
	}
	if len(rows) == 0 {
		return Result{}, ErrInventoryEmpty
	}
	selected, limited := selectInventory(rows)
	data, err := json.Marshal(struct {
		Input
		Inventory []promptPart `json:"inventory"`
	}{input, selected})
	if err != nil {
		return Result{}, err
	}

	timeout := 30 * time.Second
	if HostedRequest(ctx) {
		timeout = 45 * time.Second
	}
	providerCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	response, err := s.adapter.generate(providerCtx, providerRequest{
		data: string(data), instructions: instructions, schemaName: "project_ideas",
		schema: outputSchema(), outputTokens: outputTokens,
	})
	if err != nil {
		return Result{}, err
	}
	return validateResponse(response, rows[:len(selected)], input.MaxExtraParts, limited)
}

type unavailable struct{ status Status }

func (u unavailable) Status(context.Context) (Status, error) { return u.status, nil }
func (unavailable) Generate(context.Context, Input) (Result, error) {
	return Result{}, ErrNotConfigured
}

type promptPart struct {
	Ref        string             `json:"ref"`
	Name       string             `json:"name"`
	Category   inventory.Category `json:"category"`
	PartNumber string             `json:"part_number"`
	Quantity   int32              `json:"quantity"`
}

func partRef(index int) string { return "p" + strconv.Itoa(index+1) }

func selectInventory(rows []inventory.IdeasComponent) ([]promptPart, bool) {
	selected := make([]promptPart, 0, min(len(rows), maxInventoryRows))
	encodedSize := 2 // Array brackets.
	for i, row := range rows[:min(len(rows), maxInventoryRows)] {
		part := promptPart{Ref: partRef(i), Name: row.Name, Category: row.Category, PartNumber: row.PartNumber, Quantity: row.Quantity}
		encoded, _ := json.Marshal(part) // Strings and integers always marshal.
		if i > 0 {
			encodedSize++
		}
		encodedSize += len(encoded)
		if encodedSize > maxInventoryBytes {
			break
		}
		selected = append(selected, part)
	}
	return selected, len(selected) < len(rows)
}
