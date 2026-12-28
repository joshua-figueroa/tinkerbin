package ideas

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
)

type stockFixture []inventory.IdeasComponent

func (s stockFixture) HasIdeasStock(context.Context) (bool, error) { return len(s) > 0, nil }
func (s stockFixture) ListIdeasStock(context.Context) ([]inventory.IdeasComponent, error) {
	return s, nil
}

var fixtureID = uuid.MustParse("12345678-0000-4000-a000-000000000001")
var fixtureStock = stockFixture{{ID: fixtureID, Name: "Development board", Category: inventory.CategoryMicrocontroller, PartNumber: "BOARD-01", Quantity: 2}}

type fixtureAdapter func(context.Context, providerRequest) (string, error)

func (f fixtureAdapter) generate(ctx context.Context, request providerRequest) (string, error) {
	return f(ctx, request)
}

const validIdea = `{"title":" Blink ","description":"Try an onboard LED.","difficulty":"beginner","owned_parts":[{"ref":"p1","quantity":1}],"purchases":[]}`

func TestGenerationValidatesIdeasIndependently(t *testing.T) {
	purchaseIdea := strings.Replace(validIdea, `"purchases":[]`, `"purchases":[{"name":"LED","quantity":2}]`, 1)
	onePurchase := strings.Replace(purchaseIdea, `"name":"LED","quantity":2`, `"name":"LED","quantity":1`, 1)
	for _, tc := range []struct {
		name, result    string
		allowance, want int
		err             error
	}{
		{"valid", `{"ideas":[` + validIdea + `]}`, 0, 1, nil},
		{"trim to three", `{"ideas":[` + strings.Join([]string{validIdea, validIdea, validIdea, validIdea}, ",") + `]}`, 0, 3, nil},
		{"valid empty", `{"ideas":[]}`, 0, 0, nil},
		{"null array", `{"ideas":null}`, 0, 0, ErrUnusableResponse},
		{"malformed", `{"ideas":[`, 0, 0, ErrUnusableResponse},
		{"missing array", `{}`, 0, 0, ErrUnusableResponse},
		{"skip invalid", `{"ideas":[42,` + strings.Replace(validIdea, "p1", "p99", 1) + "," + validIdea + `]}`, 0, 1, nil},
		{"exceeds stock", `{"ideas":[` + strings.Replace(validIdea, `"quantity":1`, `"quantity":3`, 1) + `]}`, 0, 0, nil},
		{"zero quantity", `{"ideas":[` + strings.Replace(validIdea, `"quantity":1`, `"quantity":0`, 1) + `]}`, 0, 0, nil},
		{"fractional quantity", `{"ideas":[` + strings.Replace(validIdea, `"quantity":1`, `"quantity":1.5`, 1) + `]}`, 0, 0, nil},
		{"duplicate reference", `{"ideas":[` + strings.Replace(validIdea, `{"ref":"p1","quantity":1}`, `{"ref":"p1","quantity":1},{"ref":"p1","quantity":1}`, 1) + `]}`, 0, 0, nil},
		{"missing purchases", `{"ideas":[` + strings.Replace(validIdea, `,"purchases":[]`, "", 1) + `]}`, 2, 0, nil},
		{"invalid difficulty", `{"ideas":[` + strings.Replace(validIdea, "beginner", "expert", 1) + `]}`, 0, 0, nil},
		{"owned required", `{"ideas":[` + strings.Replace(validIdea, `{"ref":"p1","quantity":1}`, "", 1) + `]}`, 0, 0, nil},
		{"blank title", `{"ideas":[` + strings.Replace(validIdea, " Blink ", " ", 1) + `]}`, 0, 0, nil},
		{"long title", `{"ideas":[` + strings.Replace(validIdea, " Blink ", strings.Repeat("é", 81), 1) + `]}`, 0, 0, nil},
		{"long description", `{"ideas":[` + strings.Replace(validIdea, "Try an onboard LED.", strings.Repeat("x", 241), 1) + `]}`, 0, 0, nil},
		{"no purchases allowed", `{"ideas":[` + onePurchase + `]}`, 0, 0, nil},
		{"one purchase allowed", `{"ideas":[` + onePurchase + `]}`, 1, 1, nil},
		{"purchase unit sum", `{"ideas":[` + purchaseIdea + `]}`, 1, 0, nil},
		{"two purchases", `{"ideas":[` + purchaseIdea + `]}`, 2, 1, nil},
		{"two distinct purchases", `{"ideas":[` + strings.Replace(onePurchase, `{"name":"LED","quantity":1}`, `{"name":"LED","quantity":1},{"name":"Clip","quantity":1}`, 1) + `]}`, 1, 0, nil},
		{"blank purchase name", `{"ideas":[` + strings.Replace(onePurchase, "LED\",", " \",", 1) + `]}`, 2, 0, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			suggester := newSuggester("fake", fixtureStock, fixtureAdapter(func(ctx context.Context, r providerRequest) (string, error) {
				calls++
				if _, ok := ctx.Deadline(); !ok {
					t.Error("missing deadline")
				}
				if !json.Valid([]byte(r.data)) || !strings.Contains(r.data, `"mood":"quiet"`) || !strings.Contains(r.data, `"part_number":"BOARD-01"`) || strings.Contains(r.data, fixtureID.String()) {
					t.Errorf("incorrect submitted data: %s", r.data)
				}
				return tc.result, nil
			}))
			status, err := suggester.Status(t.Context())
			if err != nil || !status.Available || status.HasStock == nil || !*status.HasStock || calls != 0 {
				t.Fatalf("status: %+v, %v, calls=%d", status, err, calls)
			}
			result, err := suggester.Generate(t.Context(), Input{Mood: " quiet ", MaxExtraParts: tc.allowance})
			if !errors.Is(err, tc.err) || len(result.Ideas) != tc.want || calls != 1 {
				t.Fatalf("result: %+v, %v, calls=%d", result, err, calls)
			}
			if tc.err == nil && result.Ideas == nil {
				t.Fatal("ideas must marshal as array")
			}
			if tc.want > 0 {
				part := result.Ideas[0].OwnedParts[0]
				if result.Ideas[0].Title != "Blink" || part.ComponentID != fixtureID || part.Name != "Development board" || part.Category != inventory.CategoryMicrocontroller {
					t.Fatalf("incorrect owned result: %+v", result)
				}
			}
		})
	}
}

func TestGenerationShortCircuits(t *testing.T) {
	noCalls := fixtureAdapter(func(context.Context, providerRequest) (string, error) {
		t.Fatal("unexpected provider call")
		return "", nil
	})
	for _, input := range []Input{{MaxExtraParts: -1}, {MaxExtraParts: 3}, {Mood: strings.Repeat("é", 201)}} {
		if _, err := newSuggester("fake", fixtureStock, noCalls).Generate(t.Context(), input); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("invalid input: %v", err)
		}
	}
	if _, err := newSuggester("fake", stockFixture{}, noCalls).Generate(t.Context(), Input{MaxExtraParts: 2}); !errors.Is(err, ErrInventoryEmpty) {
		t.Fatalf("empty inventory: %v", err)
	}
}

func TestInventoryCaps(t *testing.T) {
	for _, tc := range []struct {
		name       string
		count      int
		partNumber string
		want       int
		limited    bool
	}{
		{"exact row cap", 80, "", 80, false},
		{"row cap", 81, "", 80, true},
		{"byte cap", 80, strings.Repeat("🧰", 120), 42, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			stock := make(stockFixture, tc.count)
			for i := range stock {
				stock[i] = fixtureStock[0]
				stock[i].PartNumber = tc.partNumber
			}
			selected, limited := selectInventory(stock)
			encoded, _ := json.Marshal(selected)
			if limited != tc.limited || len(selected) != tc.want || len(encoded) > 24*1024 {
				t.Fatalf("rows=%d bytes=%d limited=%v", len(selected), len(encoded), limited)
			}
			if tc.name == "byte cap" {
				next := append(selected, promptPart{Ref: "p43", Name: stock[0].Name, Category: stock[0].Category, PartNumber: stock[0].PartNumber, Quantity: stock[0].Quantity})
				encoded, _ = json.Marshal(next)
				if len(encoded) <= 24*1024 {
					t.Fatalf("could fit another row in budget: %d", len(encoded))
				}
			}
		})
	}
}
