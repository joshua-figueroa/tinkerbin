package projects

import (
	"strings"
	"testing"
)

const validDiagram = `{
  "version": 1,
  "author": "Joshua",
  "editor": "wokwi",
  "parts": [
    { "type": "wokwi-arduino-uno", "id": "uno", "top": 0, "left": 0, "attrs": {} },
    { "type": "wokwi-led", "id": "led1", "top": -80.5, "left": 120, "rotate": 90, "hide": false, "attrs": { "color": "red" } },
    { "type": "my-custom-sensor", "id": "sensor" }
  ],
  "connections": [
    [ "led1:A", "uno:13", "green", [ "v10", "h5", "*", "v-15", "h10.5" ] ],
    [ "led1:C", "uno:GND.1", "black", [] ],
    [ "sensor:OUT", "uno:A0", "" ],
    [ "uno:0", "$serialMonitor:TX", "", [] ]
  ],
  "serialMonitor": { "display": "auto" },
  "dependencies": {}
}`

func TestValidateDiagram_AcceptsTheDocumentedFormat(t *testing.T) {
	for name, diagram := range map[string]string{
		"full":    validDiagram,
		"minimal": `{"version":1,"parts":[],"connections":[]}`,
	} {
		t.Run(name, func(t *testing.T) {
			if problems := ValidateDiagram([]byte(diagram)); len(problems) != 0 {
				t.Fatalf("problems = %+v, want none", problems)
			}
		})
	}
}

func TestValidateDiagram_ReportsProblemsByPath(t *testing.T) {
	for _, testCase := range []struct {
		name, diagram string
		wantPath      string
		wantMessage   string
	}{
		{"not JSON", `{"version":1,`, "", "is not valid JSON"},
		{"not an object", `[]`, "", "must be a JSON object"},
		{"null", `null`, "", "must be a JSON object"},
		{"missing version", `{"parts":[],"connections":[]}`, "version", "is required and must be 1"},
		{"wrong version", `{"version":2,"parts":[],"connections":[]}`, "version", "must be 1"},
		{"version as text", `{"version":"1","parts":[],"connections":[]}`, "version", "must be 1"},
		{"missing parts", `{"version":1,"connections":[]}`, "parts", "is required and must be a list"},
		{"parts not a list", `{"version":1,"parts":{},"connections":[]}`, "parts", "must be a list"},
		{"missing connections", `{"version":1,"parts":[]}`, "connections", "is required and must be a list"},
		{"author not text", `{"version":1,"author":5,"parts":[],"connections":[]}`, "author", "must be text"},
		{"part not an object", `{"version":1,"parts":["led"],"connections":[]}`, "parts[0]", "must be an object"},
		{"part without id", `{"version":1,"parts":[{"type":"wokwi-led"}],"connections":[]}`, "parts[0].id", "is required"},
		{"part with empty id", `{"version":1,"parts":[{"type":"wokwi-led","id":""}],"connections":[]}`, "parts[0].id", "is required"},
		{"part id with a colon", `{"version":1,"parts":[{"type":"wokwi-led","id":"a:b"}],"connections":[]}`, "parts[0].id", `must not contain ":"`},
		{"part without type", `{"version":1,"parts":[{"id":"led1"}],"connections":[]}`, "parts[0].type", "is required"},
		{"repeated id", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1"},{"type":"wokwi-led","id":"led1"}],"connections":[]}`, "parts[1].id", `"led1" is already used by parts[0]`},
		{"top not a number", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1","top":"10"}],"connections":[]}`, "parts[0].top", "must be a number"},
		{"rotate not a number", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1","rotate":true}],"connections":[]}`, "parts[0].rotate", "must be a number"},
		{"hide not a boolean", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1","hide":"yes"}],"connections":[]}`, "parts[0].hide", "must be true or false"},
		{"attrs not an object", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1","attrs":[]}],"connections":[]}`, "parts[0].attrs", "must be an object"},
		{"attr value is a list", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1","attrs":{"color":["red"]}}],"connections":[]}`, "parts[0].attrs.color", "must be text, a number, or true or false"},
		{"connection not a list", `{"version":1,"parts":[],"connections":[{}]}`, "connections[0]", "must be a list of a source, a target, a colour and optional wire instructions"},
		{"connection too short", `{"version":1,"parts":[],"connections":[["a:1","b:2"]]}`, "connections[0]", "must be a list of a source, a target, a colour and optional wire instructions"},
		{"connection too long", `{"version":1,"parts":[],"connections":[["a:1","b:2","red",[],"x"]]}`, "connections[0]", "must be a list of a source, a target, a colour and optional wire instructions"},
		{"end without a pin", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1"}],"connections":[["led1","led1:C","red"]]}`, "connections[0][0]", `must be "partId:pinName"`},
		{"end with empty pin", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1"}],"connections":[["led1:","led1:C","red"]]}`, "connections[0][0]", `must be "partId:pinName"`},
		{"end not text", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1"}],"connections":[[5,"led1:C","red"]]}`, "connections[0][0]", `must be "partId:pinName"`},
		{"unknown part", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1"}],"connections":[["led1:A","led2:C","red"]]}`, "connections[0][1]", `no part with id "led2"`},
		{"colour not text", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1"}],"connections":[["led1:A","led1:C",3]]}`, "connections[0][2]", "must be text"},
		{"instructions not a list", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1"}],"connections":[["led1:A","led1:C","red","v10"]]}`, "connections[0][3]", "must be a list"},
		{"bad instruction", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1"}],"connections":[["led1:A","led1:C","red",["v10","x5"]]]}`, "connections[0][3][1]", `must be "v" or "h" followed by a number of pixels, or "*"`},
		{"instruction without a number", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1"}],"connections":[["led1:A","led1:C","red",["v"]]]}`, "connections[0][3][0]", `must be "v" or "h" followed by a number of pixels, or "*"`},
		{"instruction not text", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1"}],"connections":[["led1:A","led1:C","red",[10]]]}`, "connections[0][3][0]", `must be "v" or "h" followed by a number of pixels, or "*"`},
		{"two stars", `{"version":1,"parts":[{"type":"wokwi-led","id":"led1"}],"connections":[["led1:A","led1:C","red",["*","v10","*"]]]}`, "connections[0][3][2]", `"*" may appear only once`},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			problems := ValidateDiagram([]byte(testCase.diagram))
			for _, problem := range problems {
				if problem.Path == testCase.wantPath && strings.Contains(problem.Message, testCase.wantMessage) {
					return
				}
			}
			t.Fatalf("problems = %+v, want %q: %q", problems, testCase.wantPath, testCase.wantMessage)
		})
	}
}

func TestValidateDiagram_ReportsEveryProblemUpToALimit(t *testing.T) {
	problems := ValidateDiagram([]byte(`{"version":3,"parts":[{"id":"a"},{"type":"t"}],"connections":[["a:1","zz:2","red"]]}`))
	if len(problems) != 4 {
		t.Fatalf("problems = %+v, want 4", problems)
	}

	var many strings.Builder
	many.WriteString(`{"version":1,"parts":[`)
	for index := range 120 {
		if index > 0 {
			many.WriteString(",")
		}
		many.WriteString(`{}`)
	}
	many.WriteString(`],"connections":[]}`)
	if problems := ValidateDiagram([]byte(many.String())); len(problems) != maxDiagramProblems {
		t.Fatalf("problem count = %d, want the limit %d", len(problems), maxDiagramProblems)
	}
}

func TestValidateDiagram_Limits(t *testing.T) {
	oversize := `{"version":1,"author":"` + strings.Repeat("a", maxDiagramBytes) + `","parts":[],"connections":[]}`
	problems := ValidateDiagram([]byte(oversize))
	if len(problems) != 1 || !strings.Contains(problems[0].Message, "256 KiB") {
		t.Fatalf("oversize problems = %+v", problems)
	}

	var parts strings.Builder
	for index := range maxDiagramParts + 1 {
		if index > 0 {
			parts.WriteString(",")
		}
		parts.WriteString(`{"type":"wokwi-led","id":"led` + strings.Repeat("x", index%3) + string(rune('a'+index%26)) + `-` + itoa(index) + `"}`)
	}
	problems = ValidateDiagram([]byte(`{"version":1,"parts":[` + parts.String() + `],"connections":[]}`))
	if len(problems) != 1 || problems[0].Path != "parts" || !strings.Contains(problems[0].Message, "at most 200") {
		t.Fatalf("too many parts problems = %+v", problems)
	}
}

func itoa(value int) string {
	if value == 0 {
		return "0"
	}
	var digits []byte
	for value > 0 {
		digits = append([]byte{byte('0' + value%10)}, digits...)
		value /= 10
	}
	return string(digits)
}
