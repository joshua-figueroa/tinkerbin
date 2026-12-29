package projects

import (
	"reflect"
	"testing"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
)

func wires(endpoints ...string) []draftConnection {
	connections := make([]draftConnection, 0, len(endpoints)/2)
	for index := 0; index < len(endpoints); index += 2 {
		connections = append(connections, draftConnection{From: endpoints[index], To: endpoints[index+1], Colour: "red"})
	}
	return connections
}

func TestDraft_WarnsAboutMissingWiring(t *testing.T) {
	drawn := uuid.New()
	category := func(value inventory.Category) *inventory.Category { return &value }
	uno := Part{Name: "Uno", QuantityNeeded: 1}
	unoOnDiagram := draftPart{ID: "uno", Type: "wokwi-arduino-uno", Ref: "p1"}

	for _, testCase := range []struct {
		name        string
		parts       []Part
		diagram     []draftPart
		connections []draftConnection
		want        []string
	}{
		{
			name:        "complete wiring",
			parts:       []Part{uno, {Name: "Sonar", QuantityNeeded: 1}},
			diagram:     []draftPart{unoOnDiagram, {ID: "sonar", Type: "wokwi-hc-sr04", Ref: "p2"}},
			connections: wires("sonar:VCC", "uno:5V", "sonar:GND", "uno:GND.1", "sonar:TRIG", "uno:9", "sonar:ECHO", "uno:10"),
			want:        []string{},
		},
		{
			name:        "a USB board and parts without supply pins need no power wire",
			parts:       []Part{uno, {Name: "LED", QuantityNeeded: 1}, {Name: "Resistor", QuantityNeeded: 1}},
			diagram:     []draftPart{unoOnDiagram, {ID: "led", Type: "wokwi-led", Ref: "p2"}, {ID: "r1", Type: "wokwi-resistor", Ref: "p3"}},
			connections: wires("uno:13", "r1:1", "r1:2", "led:A", "led:C", "uno:GND.1"),
			want:        []string{},
		},
		{
			name:        "a known part with only its signal wired",
			parts:       []Part{uno, {Name: "Servo", QuantityNeeded: 1}},
			diagram:     []draftPart{unoOnDiagram, {ID: "servo", Type: "wokwi-servo", Ref: "p2"}},
			connections: wires("servo:PWM", "uno:9"),
			want: []string{
				"No power wire: Servo (servo). Connect one unless the part doesn't need it or gets power another way, such as USB.",
				"No ground wire: Servo (servo). Connect one unless the part doesn't need it or is grounded another way, such as USB.",
			},
		},
		{
			name:        "a drawn part is judged by its real pins",
			parts:       []Part{uno, {Name: "Relay", QuantityNeeded: 1, ComponentID: &drawn}},
			diagram:     []draftPart{unoOnDiagram, {ID: "relay", Type: "custom-relay", Ref: "p2"}},
			connections: wires("relay:IN", "uno:9"),
			want: []string{
				"No power wire: Relay (relay). Connect one unless the part doesn't need it or gets power another way, such as USB.",
				"No ground wire: Relay (relay). Connect one unless the part doesn't need it or is grounded another way, such as USB.",
			},
		},
		{
			name:        "a wire from a part to itself connects nothing",
			parts:       []Part{uno, {Name: "Button", QuantityNeeded: 1}},
			diagram:     []draftPart{unoOnDiagram, {ID: "button", Type: "wokwi-pushbutton", Ref: "p2"}},
			connections: wires("button:1.l", "button:2.l"),
			want:        []string{"No wires: Uno (uno), Button (button). Connect each one unless it plugs straight into another part."},
		},
		{
			name: "a listed part is left out, but tools and hardware don't belong on a diagram",
			parts: []Part{
				uno, {Name: "LED", QuantityNeeded: 1},
				{Name: "Chassis", QuantityNeeded: 1, Category: category(inventory.CategoryOther)},
				{Name: "Multimeter", QuantityNeeded: 1, Category: category(inventory.CategoryTool)},
				{Name: "Power bank", QuantityNeeded: 1, Category: category(inventory.CategoryPower)},
				{Name: "Part to buy", QuantityNeeded: 1},
			},
			diagram:     []draftPart{unoOnDiagram, {ID: "led", Type: "wokwi-led", Ref: "p2"}},
			connections: wires("uno:13", "led:A", "led:C", "uno:GND.1"),
			want:        []string{"Not in the wiring diagram: Power bank, Part to buy."},
		},
		{
			name: "a rover with an unwired board and a camera that is only grounded",
			parts: []Part{
				{Name: "Mega", QuantityNeeded: 1}, {Name: "Motor shield", QuantityNeeded: 1},
				{Name: "ESP32-CAM", QuantityNeeded: 1}, {Name: "Motor", QuantityNeeded: 1},
				{Name: "AA holder", QuantityNeeded: 1, Category: category(inventory.CategoryPower)},
				{Name: "Power bank", QuantityNeeded: 1, Category: category(inventory.CategoryPower)},
			},
			diagram: []draftPart{
				{ID: "mega", Type: "wokwi-arduino-mega", Ref: "p1"}, {ID: "shield", Type: "custom-l293d-shield", Ref: "p2"},
				{ID: "cam", Type: "board-esp32-cam", Ref: "p3"}, {ID: "m1", Type: "wokwi-dc-motor", Ref: "p4"},
				{ID: "batt", Type: "custom-battery-4aa", Ref: "p5"},
			},
			connections: wires("cam:GND.1", "shield:GND.1", "batt:+", "shield:MTR-EXT-PWR+", "batt:-", "shield:MTR-EXT-PWR-GND",
				"m1:pin 1", "shield:MTR1-1", "m1:pin 2", "shield:MTR1-2"),
			want: []string{
				"Not in the wiring diagram: Power bank.",
				"No wires: Mega (mega). Connect each one unless it plugs straight into another part.",
				"No power wire: ESP32-CAM (cam). Connect one unless the part doesn't need it or gets power another way, such as USB.",
			},
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			drafter, err := NewDrafter(draftGeneratorFixture{request: &ideas.StructuredRequest{}, output: draftOutput{
				Parts: testCase.diagram, Connections: testCase.connections,
				Files: []CodeFileInput{{Path: "sketch.ino", Content: "void loop() {}"}}, Warnings: []string{"From the provider."},
			}}, pinSourceFixture{drawn: {"IN", "+5V", "GND"}})
			if err != nil {
				t.Fatal(err)
			}
			draft, err := drafter.Generate(t.Context(), Project{Title: "Test", Parts: testCase.parts})
			if err != nil {
				t.Fatalf("Generate() error = %v", err)
			}
			if want := append(testCase.want, "From the provider."); !reflect.DeepEqual(draft.Warnings, want) {
				t.Errorf("warnings =\n%q\nwant\n%q", draft.Warnings, want)
			}
		})
	}
}

func TestPinNamesForPower(t *testing.T) {
	for _, testCase := range []struct {
		pin            string
		supply, ground bool
	}{
		{"VCC", true, false}, {"vcc", true, false}, {"5V.9", true, false}, {"+5V", true, false},
		{"3V3", true, false}, {"3.3V", true, false}, {"VIN", true, false}, {"V+", true, false},
		{"+", true, false}, {"BAT+", true, false}, {"12V", true, false}, {"MTR-EXT-PWR+", true, false},
		{"GND.1", false, true}, {"gnd", false, true}, {"VSS", false, true}, {"0V", false, true},
		{"-", false, true}, {"MTR-EXT-PWR-GND", false, true},
		{"A1+", false, false}, {"D+", false, false}, {"VN", false, false}, {"D13", false, false},
		{"3V3OUT", false, false}, {"SERVO1-S (D10)", false, false}, {"G", false, false},
	} {
		if supply, ground := isSupplyPin(testCase.pin), isGroundPin(testCase.pin); supply != testCase.supply || ground != testCase.ground {
			t.Errorf("%q: supply %v, ground %v; want %v, %v", testCase.pin, supply, ground, testCase.supply, testCase.ground)
		}
	}
}
