package inventory

import (
	"slices"
	"strings"
	"testing"
)

func TestComponentInput_Validate(t *testing.T) {
	validInput := ComponentInput{Name: "Arduino Nano", Category: CategoryMicrocontroller, Stock: []StockLine{{Quantity: 4}}}
	overlongSpecs := map[string]any{"data": strings.Repeat("x", 16*1024)}
	severalInvalidFields := ComponentInput{Name: " ", Category: "widget", Stock: []StockLine{{Quantity: -1}}, Manufacturer: strings.Repeat("m", 121)}

	tests := []struct {
		name      string
		input     ComponentInput
		wantField string
		wantAll   []string
	}{
		{name: "valid minimal input", input: validInput},
		{name: "blank trimmed name", input: ComponentInput{Name: "   ", Category: CategorySensor}, wantField: "name"},
		{name: "name exceeds 120 runes", input: ComponentInput{Name: strings.Repeat("a", 121), Category: CategorySensor}, wantField: "name"},
		{name: "120 multibyte runes", input: ComponentInput{Name: strings.Repeat("Ω", 120), Category: CategorySensor}},
		{name: "unsupported category", input: ComponentInput{Name: "Sensor", Category: "widget"}, wantField: "category"},
		{name: "negative quantity", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Stock: []StockLine{{Quantity: -1}}}, wantField: "stock.0.quantity"},
		{name: "quantity exceeds maximum", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Stock: []StockLine{{Quantity: 100001}}}, wantField: "stock.0.quantity"},
		{name: "manufacturer exceeds maximum", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Manufacturer: strings.Repeat("m", 121)}, wantField: "manufacturer"},
		{name: "part number exceeds maximum", input: ComponentInput{Name: "Sensor", Category: CategorySensor, PartNumber: strings.Repeat("p", 121)}, wantField: "part_number"},
		{name: "location exceeds maximum", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Stock: []StockLine{{Location: strings.Repeat("l", 121)}}}, wantField: "stock.0.location"},
		{name: "notes exceed maximum", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Notes: strings.Repeat("n", 2001)}, wantField: "notes"},
		{name: "specs exceed 16 KiB", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Specs: overlongSpecs}, wantField: "specs"},
		{name: "null character in name", input: ComponentInput{Name: "a\x00b", Category: CategorySensor}, wantField: "name"},
		{name: "null character in manufacturer", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Manufacturer: "a\x00b"}, wantField: "manufacturer"},
		{name: "null character in part number", input: ComponentInput{Name: "Sensor", Category: CategorySensor, PartNumber: "a\x00b"}, wantField: "part_number"},
		{name: "null character in location", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Stock: []StockLine{{Location: "a\x00b"}}}, wantField: "stock.0.location"},
		{name: "two places", input: ComponentInput{Name: "LED", Category: CategoryPassive, Stock: []StockLine{{Location: "Desk", Quantity: 1}, {Quantity: 2}}}},
		{name: "the same place twice", input: ComponentInput{Name: "LED", Category: CategoryPassive, Stock: []StockLine{{Location: "Desk", Quantity: 1}, {Location: " Desk ", Quantity: 2}}}, wantField: "stock.1.location"},
		{name: "places add up to too many", input: ComponentInput{Name: "LED", Category: CategoryPassive, Stock: []StockLine{{Location: "Desk", Quantity: 100000}, {Quantity: 1}}}, wantField: "stock"},
		{name: "null character in notes", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Notes: "a\x00b"}, wantField: "notes"},
		{name: "null character in a spec value", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Specs: map[string]any{"pins": []any{"a\x00b"}}}, wantField: "specs"},
		{name: "null character in a spec name", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Specs: map[string]any{"a\x00b": 1}}, wantField: "specs"},
		{name: "spec text that only looks like a null escape", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Specs: map[string]any{"regex": `\u0000`}}},
		{name: "multiple invalid fields", input: severalInvalidFields, wantAll: []string{"name", "category", "stock.0.quantity", "manufacturer"}},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := test.input.Validate()
			if test.wantField == "" && len(test.wantAll) == 0 {
				if err != nil {
					t.Fatalf("Validate() error = %v, want nil", err)
				}
				return
			}
			validationError, ok := err.(*ValidationError)
			if !ok {
				t.Fatalf("Validate() error = %T %v, want *ValidationError", err, err)
			}
			if test.wantField != "" {
				if _, ok := validationError.Fields[test.wantField]; !ok {
					t.Errorf("Fields = %#v, missing %q", validationError.Fields, test.wantField)
				}
			}
			for _, field := range test.wantAll {
				if _, ok := validationError.Fields[field]; !ok {
					t.Errorf("Fields = %#v, missing %q", validationError.Fields, field)
				}
			}
		})
	}
}

func TestComponentInput_Normalized(t *testing.T) {
	input := ComponentInput{
		Name:         "  Arduino Nano  ",
		Category:     Category(" sensor "),
		Manufacturer: "  Acme  ",
		PartNumber:   "  A-1  ",
		Stock:        []StockLine{{Location: "  Drawer  "}},
		Notes:        "  tested  ",
	}
	normalized := input.Normalized()
	if normalized.Name != "Arduino Nano" || normalized.Category != CategorySensor || normalized.Manufacturer != "Acme" || normalized.PartNumber != "A-1" || normalized.Stock[0].Location != "Drawer" || normalized.Notes != "tested" {
		t.Errorf("Normalized() = %+v, string values were not trimmed", normalized)
	}
	if normalized.Specs == nil || len(normalized.Specs) != 0 {
		t.Errorf("Normalized().Specs = %#v, want an empty map", normalized.Specs)
	}
}

func TestComponentInput_StartingStock(t *testing.T) {
	for name, test := range map[string]struct{ stock, want []StockLine }{
		"nothing given":                               {nil, []StockLine{{}}},
		"empty places are dropped":                    {[]StockLine{{Location: "Desk"}, {Location: "Shelf", Quantity: 2}}, []StockLine{{Location: "Shelf", Quantity: 2}}},
		"the first is kept when every place is empty": {[]StockLine{{Location: "Desk"}, {Location: "Shelf"}}, []StockLine{{Location: "Desk"}}},
	} {
		t.Run(name, func(t *testing.T) {
			if got := (ComponentInput{Stock: test.stock}).StartingStock(); !slices.Equal(got, test.want) {
				t.Errorf("StartingStock() = %+v, want %+v", got, test.want)
			}
		})
	}
}
