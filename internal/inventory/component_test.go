package inventory

import (
	"strings"
	"testing"
)

func TestComponentInput_Validate(t *testing.T) {
	validInput := ComponentInput{Name: "Arduino Nano", Category: CategoryMicrocontroller, Quantity: 4}
	overlongSpecs := map[string]any{"data": strings.Repeat("x", 16*1024)}
	severalInvalidFields := ComponentInput{Name: " ", Category: "widget", Quantity: -1, Manufacturer: strings.Repeat("m", 121)}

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
		{name: "negative quantity", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Quantity: -1}, wantField: "quantity"},
		{name: "quantity exceeds maximum", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Quantity: 100001}, wantField: "quantity"},
		{name: "manufacturer exceeds maximum", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Manufacturer: strings.Repeat("m", 121)}, wantField: "manufacturer"},
		{name: "part number exceeds maximum", input: ComponentInput{Name: "Sensor", Category: CategorySensor, PartNumber: strings.Repeat("p", 121)}, wantField: "part_number"},
		{name: "location exceeds maximum", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Location: strings.Repeat("l", 121)}, wantField: "location"},
		{name: "notes exceed maximum", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Notes: strings.Repeat("n", 2001)}, wantField: "notes"},
		{name: "specs exceed 16 KiB", input: ComponentInput{Name: "Sensor", Category: CategorySensor, Specs: overlongSpecs}, wantField: "specs"},
		{name: "multiple invalid fields", input: severalInvalidFields, wantAll: []string{"name", "category", "quantity", "manufacturer"}},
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
		Location:     "  Drawer  ",
		Notes:        "  tested  ",
	}
	normalized := input.Normalized()
	if normalized.Name != "Arduino Nano" || normalized.Category != CategorySensor || normalized.Manufacturer != "Acme" || normalized.PartNumber != "A-1" || normalized.Location != "Drawer" || normalized.Notes != "tested" {
		t.Errorf("Normalized() = %+v, string values were not trimmed", normalized)
	}
	if normalized.Specs == nil || len(normalized.Specs) != 0 {
		t.Errorf("Normalized().Specs = %#v, want an empty map", normalized.Specs)
	}
}
