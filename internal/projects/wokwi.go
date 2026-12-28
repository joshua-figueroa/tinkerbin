package projects

import (
	"bytes"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
)

// The wiring diagram is stored in Wokwi's diagram.json format, as described at
// https://docs.wokwi.com/diagram-format (read on 2026-12-28):
//
//	{ "version": 1, "author": "...", "editor": "wokwi", "parts": [...], "connections": [...] }
//
// A part needs "id" and "type"; "top", "left" and "rotate" are numbers, "hide"
// is a boolean and "attrs" an object. A connection is
// ["partId:pin", "partId:pin", "colour", [wire instructions]], where the
// instructions are optional: "v<pixels>", "h<pixels>" and at most one "*".
// Other top-level keys, such as "serialMonitor", are kept as they are.
//
// The docs do not say which top-level keys are required. Tinkerbin requires
// "version", "parts" and "connections", which every file Wokwi writes has.

const (
	maxDiagramBytes       = 256 * 1024
	maxDiagramParts       = 200
	maxDiagramConnections = 1000
	maxDiagramProblems    = 50
	// serialMonitorPart is Wokwi's built-in connection target, not a part in the list.
	serialMonitorPart = "$serialMonitor"
)

var wireInstructionPattern = regexp.MustCompile(`^[vh]-?[0-9]+(\.[0-9]+)?$`)

// DiagramProblem is one thing wrong with a diagram. Path points into the JSON,
// for example "connections[2][1]", and is empty for the document as a whole.
type DiagramProblem struct {
	Path    string `json:"path"`
	Message string `json:"message"`
}

// DiagramError means a diagram was not saved because of these problems.
type DiagramError struct {
	Problems []DiagramProblem
}

func (err *DiagramError) Error() string { return "wiring diagram is invalid" }

type diagramValidator struct {
	problems []DiagramProblem
}

func (validator *diagramValidator) add(path, format string, arguments ...any) {
	if len(validator.problems) < maxDiagramProblems {
		validator.problems = append(validator.problems, DiagramProblem{Path: path, Message: fmt.Sprintf(format, arguments...)})
	}
}

// ValidateDiagram checks diagram.json text and returns every problem found, up
// to a limit. An empty result means the diagram can be saved.
func ValidateDiagram(raw []byte) []DiagramProblem {
	validator := &diagramValidator{}
	if len(raw) > maxDiagramBytes {
		validator.add("", "must be at most 256 KiB")
		return validator.problems
	}
	if !json.Valid(raw) {
		validator.add("", "is not valid JSON")
		return validator.problems
	}
	var document map[string]json.RawMessage
	if kindOf(raw) != kindObject || json.Unmarshal(raw, &document) != nil {
		validator.add("", "must be a JSON object")
		return validator.problems
	}

	if version, present := document["version"]; !present {
		validator.add("version", "is required and must be 1")
	} else if string(bytes.TrimSpace(version)) != "1" {
		validator.add("version", "must be 1")
	}
	for _, key := range []string{"author", "editor"} {
		if value, present := document[key]; present && kindOf(value) != kindString {
			validator.add(key, "must be text")
		}
	}

	partIDs := validator.parts(document["parts"])
	validator.connections(document["connections"], partIDs)
	return validator.problems
}

// parts checks the parts list and returns the index of each part ID.
func (validator *diagramValidator) parts(raw json.RawMessage) map[string]int {
	partIDs := make(map[string]int)
	var parts []json.RawMessage
	if raw == nil || kindOf(raw) != kindArray || json.Unmarshal(raw, &parts) != nil {
		validator.add("parts", "is required and must be a list")
		return partIDs
	}
	if len(parts) > maxDiagramParts {
		validator.add("parts", "must have at most %d parts", maxDiagramParts)
		return partIDs
	}
	for index, rawPart := range parts {
		path := fmt.Sprintf("parts[%d]", index)
		var part map[string]json.RawMessage
		if kindOf(rawPart) != kindObject || json.Unmarshal(rawPart, &part) != nil {
			validator.add(path, "must be an object")
			continue
		}
		if id, ok := textValue(part["id"]); !ok || id == "" {
			validator.add(path+".id", "is required and must be text")
		} else if strings.Contains(id, ":") {
			validator.add(path+".id", `must not contain ":"`)
		} else if first, used := partIDs[id]; used {
			validator.add(path+".id", "%q is already used by parts[%d]", id, first)
		} else {
			partIDs[id] = index
		}
		if partType, ok := textValue(part["type"]); !ok || partType == "" {
			validator.add(path+".type", "is required and must be text")
		}
		for _, key := range []string{"top", "left", "rotate"} {
			if value, present := part[key]; present && kindOf(value) != kindNumber {
				validator.add(path+"."+key, "must be a number")
			}
		}
		if value, present := part["hide"]; present && kindOf(value) != kindBoolean {
			validator.add(path+".hide", "must be true or false")
		}
		if value, present := part["attrs"]; present {
			var attributes map[string]json.RawMessage
			if kindOf(value) != kindObject || json.Unmarshal(value, &attributes) != nil {
				validator.add(path+".attrs", "must be an object")
				continue
			}
			for name, attribute := range attributes {
				switch kindOf(attribute) {
				case kindString, kindNumber, kindBoolean:
				default:
					validator.add(path+".attrs."+name, "must be text, a number, or true or false")
				}
			}
		}
	}
	return partIDs
}

func (validator *diagramValidator) connections(raw json.RawMessage, partIDs map[string]int) {
	var connections []json.RawMessage
	if raw == nil || kindOf(raw) != kindArray || json.Unmarshal(raw, &connections) != nil {
		validator.add("connections", "is required and must be a list")
		return
	}
	if len(connections) > maxDiagramConnections {
		validator.add("connections", "must have at most %d connections", maxDiagramConnections)
		return
	}
	for index, rawConnection := range connections {
		path := fmt.Sprintf("connections[%d]", index)
		var connection []json.RawMessage
		if kindOf(rawConnection) != kindArray || json.Unmarshal(rawConnection, &connection) != nil || len(connection) < 3 || len(connection) > 4 {
			validator.add(path, "must be a list of a source, a target, a colour and optional wire instructions")
			continue
		}
		for end := range 2 {
			endPath := fmt.Sprintf("%s[%d]", path, end)
			target, ok := textValue(connection[end])
			partID, pin, hasPin := strings.Cut(target, ":")
			if !ok || !hasPin || partID == "" || pin == "" {
				validator.add(endPath, `must be "partId:pinName", for example "led1:A"`)
				continue
			}
			if _, known := partIDs[partID]; !known && partID != serialMonitorPart {
				validator.add(endPath, "no part with id %q", partID)
			}
		}
		if kindOf(connection[2]) != kindString {
			validator.add(path+"[2]", "the wire colour must be text (empty text hides the wire)")
		}
		if len(connection) == 4 {
			validator.wireInstructions(path+"[3]", connection[3])
		}
	}
}

func (validator *diagramValidator) wireInstructions(path string, raw json.RawMessage) {
	var instructions []json.RawMessage
	if kindOf(raw) != kindArray || json.Unmarshal(raw, &instructions) != nil {
		validator.add(path, "the wire instructions must be a list")
		return
	}
	seenStar := false
	for index, rawInstruction := range instructions {
		instructionPath := fmt.Sprintf("%s[%d]", path, index)
		instruction, ok := textValue(rawInstruction)
		switch {
		case ok && instruction == "*":
			if seenStar {
				validator.add(instructionPath, `"*" may appear only once`)
			}
			seenStar = true
		case !ok || !wireInstructionPattern.MatchString(instruction):
			validator.add(instructionPath, `must be "v" or "h" followed by a number of pixels, or "*"`)
		}
	}
}

type jsonKind int

const (
	kindOther jsonKind = iota
	kindObject
	kindArray
	kindString
	kindNumber
	kindBoolean
)

// kindOf reports the JSON type of a value that is already known to be valid JSON.
func kindOf(raw json.RawMessage) jsonKind {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return kindOther
	}
	switch first := trimmed[0]; {
	case first == '{':
		return kindObject
	case first == '[':
		return kindArray
	case first == '"':
		return kindString
	case first == 't' || first == 'f':
		return kindBoolean
	case first == '-' || (first >= '0' && first <= '9'):
		return kindNumber
	}
	return kindOther
}

func textValue(raw json.RawMessage) (string, bool) {
	if kindOf(raw) != kindString {
		return "", false
	}
	var text string
	if json.Unmarshal(raw, &text) != nil {
		return "", false
	}
	return text, true
}
