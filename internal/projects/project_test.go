package projects

import (
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestCreateInputValidate(t *testing.T) {
	componentID := uuid.New()
	for _, testCase := range []struct {
		name      string
		input     CreateInput
		badFields []string
	}{
		{"blank project", CreateInput{Title: "Blank"}, nil},
		{"idea", CreateInput{Title: " Lamp ", Description: "d", Difficulty: "beginner",
			Parts:     []OwnedPartInput{{ComponentID: componentID, Quantity: 2}},
			Purchases: []PurchaseInput{{Name: " Buzzer ", Quantity: 1}}}, nil},
		{"empty title", CreateInput{Title: "  "}, []string{"title"}},
		{"long title", CreateInput{Title: strings.Repeat("é", 81)}, []string{"title"}},
		{"long description", CreateInput{Title: "t", Description: strings.Repeat("d", 2001)}, []string{"description"}},
		{"bad difficulty", CreateInput{Title: "t", Difficulty: "expert"}, []string{"difficulty"}},
		{"zero quantity", CreateInput{Title: "t", Parts: []OwnedPartInput{{ComponentID: componentID, Quantity: 0}}}, []string{"parts[0].quantity"}},
		{"huge quantity", CreateInput{Title: "t", Parts: []OwnedPartInput{{ComponentID: componentID, Quantity: 100001}}}, []string{"parts[0].quantity"}},
		{"missing component", CreateInput{Title: "t", Parts: []OwnedPartInput{{Quantity: 1}}}, []string{"parts[0].component_id"}},
		{"repeated component", CreateInput{Title: "t", Parts: []OwnedPartInput{{ComponentID: componentID, Quantity: 1}, {ComponentID: componentID, Quantity: 1}}}, []string{"parts[1].component_id"}},
		{"blank purchase", CreateInput{Title: "t", Purchases: []PurchaseInput{{Name: " ", Quantity: -1}}}, []string{"purchases[0].name", "purchases[0].quantity"}},
		{"null characters", CreateInput{Title: "a\x00b", Description: "a\x00b", Purchases: []PurchaseInput{{Name: "a\x00b", Quantity: 1}}}, []string{"title", "description", "purchases[0].name"}},
		{"too many lines", CreateInput{Title: "t", Purchases: make([]PurchaseInput, 201)}, []string{"parts"}},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			assertFields(t, testCase.input.Validate(), testCase.badFields)
		})
	}
}

func TestDetailsInputValidate(t *testing.T) {
	valid := DetailsInput{Title: "t", Status: StatusBuilding, Difficulty: "advanced"}
	for _, testCase := range []struct {
		name      string
		change    func(*DetailsInput)
		badFields []string
	}{
		{"valid", func(*DetailsInput) {}, nil},
		{"no difficulty", func(input *DetailsInput) { input.Difficulty = "" }, nil},
		{"bad status", func(input *DetailsInput) { input.Status = "done" }, []string{"status"}},
		{"empty status", func(input *DetailsInput) { input.Status = "" }, []string{"status"}},
		{"long notes", func(input *DetailsInput) { input.Notes = strings.Repeat("n", 20001) }, []string{"notes"}},
		{"null character in notes", func(input *DetailsInput) { input.Notes = "a\x00b" }, []string{"notes"}},
		{"empty title", func(input *DetailsInput) { input.Title = "" }, []string{"title"}},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			input := valid
			testCase.change(&input)
			assertFields(t, input.Validate(), testCase.badFields)
		})
	}
}

func TestNewPartInputValidate(t *testing.T) {
	componentID := uuid.New()
	assertFields(t, NewPartInput{ComponentID: &componentID, Quantity: 1}.Validate(), nil)
	assertFields(t, NewPartInput{Name: "Buzzer", Quantity: 1}.Validate(), nil)
	assertFields(t, NewPartInput{Quantity: 0}.Validate(), []string{"name", "quantity"})
	assertFields(t, NewPartInput{ComponentID: &componentID, Name: "x", Quantity: 1}.Validate(), []string{"name"})
}

func assertFields(t *testing.T, err error, wantFields []string) {
	t.Helper()
	if len(wantFields) == 0 {
		if err != nil {
			t.Fatalf("Validate() error = %v, want nil", err)
		}
		return
	}
	var validationError *ValidationError
	if !errors.As(err, &validationError) {
		t.Fatalf("Validate() error = %v, want ValidationError", err)
	}
	if len(validationError.Fields) != len(wantFields) {
		t.Fatalf("fields = %v, want %v", validationError.Fields, wantFields)
	}
	for _, field := range wantFields {
		if validationError.Fields[field] == "" {
			t.Errorf("fields = %v, missing %q", validationError.Fields, field)
		}
	}
}
