package projects

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
)

type draftGeneratorFixture struct {
	output  draftOutput
	request *ideas.StructuredRequest
}

func (f draftGeneratorFixture) Status(context.Context) (ideas.Status, error) {
	return ideas.Status{Available: true, Provider: "anthropic"}, nil
}

func (f draftGeneratorFixture) Generate(_ context.Context, request ideas.StructuredRequest) (string, error) {
	*f.request = request
	encoded, err := json.Marshal(f.output)
	return string(encoded), err
}

type pinSourceFixture map[uuid.UUID][]string

func (f pinSourceFixture) PinNames(context.Context) (map[uuid.UUID][]string, error) { return f, nil }

func TestDraft_UsesTheRealPinsOfDrawnComponents(t *testing.T) {
	shield, uno := uuid.New(), uuid.New()
	project := Project{Title: "Rover", Version: 3, Parts: []Part{
		{ComponentID: &shield, Name: "Motor shield", QuantityNeeded: 1},
		{ComponentID: &uno, Name: "Arduino Uno", QuantityNeeded: 1},
		{Name: "Motor", QuantityNeeded: 1},
	}}
	pins := pinSourceFixture{shield: {"M1", "M2", "M3", "GND"}}

	for _, testCase := range []struct {
		name, from, to string
		valid          bool
	}{
		{"a real pin", "shield:M1", "motor:1", true},
		{"an invented pin on a drawn component", "shield:M1A", "motor:1", false},
		{"the shortened form is not a pin", "shield:M[1-3]", "motor:1", false},
		{"a Wokwi pin on an undrawn component", "uno:GND.1", "shield:GND", true},
		{"an invented pin on a Wokwi part", "uno:D99", "shield:GND", false},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			var request ideas.StructuredRequest
			drafter, err := NewDrafter(draftGeneratorFixture{request: &request, output: draftOutput{
				Parts: []draftPart{
					// Its type has its own Wokwi pins. The component's drawing outranks them.
					{ID: "shield", Type: "wokwi-led", Ref: "p1", Attrs: []draftAttribute{{Name: "component", Value: "made-up"}}},
					{ID: "uno", Type: "wokwi-arduino-uno", Ref: "p2"},
					{ID: "motor", Type: "dc-motor", Ref: "p3", Attrs: []draftAttribute{{Name: "component", Value: "made-up"}}},
				},
				Connections: []draftConnection{{From: testCase.from, To: testCase.to, Colour: "red"}},
				Files:       []CodeFileInput{{Path: "sketch.ino", Content: "void loop() {}"}},
			}}, pins)
			if err != nil {
				t.Fatal(err)
			}
			draft, err := drafter.Generate(t.Context(), project)
			if strings.Contains(request.Data, shield.String()) || !strings.Contains(request.Data, `"pins":["M[1-3]","GND"]`) {
				t.Errorf("request data = %s", request.Data)
			}
			if !testCase.valid {
				if !errors.Is(err, ErrDraftValidation) {
					t.Fatalf("error = %v, want a validation error", err)
				}
				return
			}
			if err != nil {
				t.Fatalf("Generate() error = %v", err)
			}
			var diagram diagramDocument
			if err := json.Unmarshal([]byte(draft.Diagram), &diagram); err != nil {
				t.Fatal(err)
			}
			if got := diagram.Parts[0].Attrs["component"]; got != shield.String() {
				t.Errorf("shield component = %v", got)
			}
			if got, present := diagram.Parts[2].Attrs["component"]; present {
				t.Errorf("a part to buy names component %v", got)
			}
		})
	}
}

func TestDraft_Files(t *testing.T) {
	project := Project{Title: "Blink", Version: 5, Parts: []Part{{Name: "Arduino Uno", QuantityNeeded: 1}}}
	file := func(path string) CodeFileInput { return CodeFileInput{Path: path, Content: "void loop() {}"} }
	elevenFiles := make([]CodeFileInput, 11)
	for index := range elevenFiles {
		elevenFiles[index] = file(string(rune('a'+index)) + ".ino")
	}
	for _, testCase := range []struct {
		name     string
		files    []CodeFileInput
		wantMain string
	}{
		{"one file", []CodeFileInput{file("sketch.ino")}, "sketch.ino"},
		{"main file first, whatever its name", []CodeFileInput{file("sketch.ino"), file("src/motor.h"), {Path: "a.h"}}, "sketch.ino"},
		{"ten files", elevenFiles[:10], "a.ino"},
		{"no files", nil, ""},
		{"eleven files", elevenFiles, ""},
		{"first file in a folder", []CodeFileInput{file("src/motor.h"), file("sketch.ino")}, ""},
		{"every file blank", []CodeFileInput{{Path: "sketch.ino", Content: " \n"}, {Path: "a.h"}}, ""},
		{"path that climbs out", []CodeFileInput{file("sketch.ino"), file("../x.h")}, ""},
		{"same path twice", []CodeFileInput{file("sketch.ino"), file("Sketch.ino")}, ""},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			var request ideas.StructuredRequest
			drafter, err := NewDrafter(draftGeneratorFixture{request: &request, output: draftOutput{
				Parts: []draftPart{{ID: "uno", Type: "wokwi-arduino-uno", Ref: "p1"}},
				Files: testCase.files,
			}}, pinSourceFixture{})
			if err != nil {
				t.Fatal(err)
			}
			draft, err := drafter.Generate(t.Context(), project)
			properties, _ := request.Schema["properties"].(map[string]any)
			required, _ := request.Schema["required"].([]string)
			if properties["files"] == nil || properties["code"] != nil || properties["filename"] != nil || !slices.Contains(required, "files") {
				t.Errorf("schema properties = %v, required = %v", properties, required)
			}
			if testCase.wantMain == "" {
				if !errors.Is(err, ErrDraftValidation) {
					t.Fatalf("error = %v, want a validation error", err)
				}
				return
			}
			if err != nil {
				t.Fatalf("Generate() error = %v", err)
			}
			if !slices.Equal(draft.Files, testCase.files) || draft.MainPath != testCase.wantMain || draft.Version != 5 {
				t.Errorf("draft = %+v main %q version %d", draft.Files, draft.MainPath, draft.Version)
			}
		})
	}
}

func TestShortenPinNames(t *testing.T) {
	for _, testCase := range []struct{ names, want []string }{
		{nil, nil},
		{[]string{"VCC", "GND.1", "GND.2", "A0"}, []string{"VCC", "GND.1", "GND.2", "A0"}},
		{[]string{"pin2A", "pin1A", "pin1B", "pin3A", "pin5A"}, []string{"pin[1-3]A", "pin5A", "pin1B"}},
		{[]string{"D8", "D9", "D10", "D010", "3V3"}, []string{"D[8-10]", "D010", "3V3"}},
	} {
		if got := shortenPinNames(testCase.names); !reflect.DeepEqual(got, testCase.want) {
			t.Errorf("shortenPinNames(%q) = %q, want %q", testCase.names, got, testCase.want)
		}
	}
}
