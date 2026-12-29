package projects

import (
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"

	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
)

var (
	pinNumberSuffix  = regexp.MustCompile(`\.[0-9]+$`)
	supplyPinPattern = regexp.MustCompile(`^(\+|\+V|V\+|\+?[1-9][0-9]*(\.[0-9]+)?V[0-9]?|[AD]?V(CC|DD)[0-9]?|VIN|V?BATT?\+?|VBUS|VMOT|VM|VS|(.*[-_ ])?(PWR|POWER)\+?)$`)
	groundPinPattern = regexp.MustCompile(`^(-|-V|V-|0V|BATT?-|(.*[-_ ])?[ADP]?GND[0-9]?|GROUND|[AD]?VSS[0-9]?)$`)
)

// These are usually powered through their USB socket, which a diagram has no wire for.
var usbPoweredBoards = map[string]bool{
	"wokwi-arduino-mega": true, "wokwi-arduino-nano": true, "wokwi-arduino-uno": true,
	"wokwi-esp32-devkit-v1": true, "wokwi-franzininho": true, "wokwi-nano-rp2040-connect": true,
}

func isSupplyPin(pin string) bool { return supplyPinPattern.MatchString(normalisePin(pin)) }

func isGroundPin(pin string) bool { return groundPinPattern.MatchString(normalisePin(pin)) }

func normalisePin(pin string) string {
	return strings.ToUpper(pinNumberSuffix.ReplaceAllString(pin, ""))
}

// wiringWarnings lists likely gaps in a draft's wiring. They are warnings, not errors, because a
// diagram can't show stacked boards or USB power.
func (service drafter) wiringWarnings(project Project, output draftOutput, drawnPins map[string][]string) []string {
	wiredPins := make(map[string][]string, len(output.Parts))
	for _, connection := range output.Connections {
		fromPart, fromPin, _ := strings.Cut(connection.From, ":")
		toPart, toPin, _ := strings.Cut(connection.To, ":")
		if fromPart == toPart {
			continue
		}
		wiredPins[fromPart] = append(wiredPins[fromPart], fromPin)
		wiredPins[toPart] = append(wiredPins[toPart], toPin)
	}

	names := map[string]string{"basic": "Breadboard"}
	for index, part := range project.Parts {
		names[partRef(index)] = part.Name
	}
	placed := make(map[string]bool, len(output.Parts))
	var unwired, unpowered, ungrounded []string
	for _, part := range output.Parts {
		placed[part.Ref] = true
		label := fmt.Sprintf("%s (%s)", names[part.Ref], part.ID)
		wired := wiredPins[part.ID]
		if len(wired) == 0 {
			unwired = append(unwired, label)
			continue
		}
		if usbPoweredBoards[part.Type] {
			continue
		}
		hasSupply, hasGround := slices.ContainsFunc(wired, isSupplyPin), slices.ContainsFunc(wired, isGroundPin)
		if !service.needsPower(part, drawnPins, hasSupply || hasGround) {
			continue
		}
		if !hasSupply {
			unpowered = append(unpowered, label)
		}
		if !hasGround {
			ungrounded = append(ungrounded, label)
		}
	}

	var missing []string
	for index, part := range project.Parts {
		if !placed[partRef(index)] && belongsOnDiagram(part) {
			missing = append(missing, part.Name)
		}
	}

	warnings := []string{}
	add := func(parts []string, format string) {
		if len(parts) > 0 {
			warnings = append(warnings, fmt.Sprintf(format, strings.Join(parts, ", ")))
		}
	}
	add(missing, "Not in the wiring diagram: %s.")
	add(unwired, "No wires: %s. Connect each one unless it plugs straight into another part.")
	add(unpowered, "No power wire: %s. Connect one unless the part doesn't need it or gets power another way, such as USB.")
	add(ungrounded, "No ground wire: %s. Connect one unless the part doesn't need it or is grounded another way, such as USB.")
	return warnings
}

// needsPower reports whether a part has both supply and ground pins. When its pins aren't known,
// one of the two being wired suggests the other is needed.
func (service drafter) needsPower(part draftPart, drawnPins map[string][]string, partlyPowered bool) bool {
	pins, known := drawnPins[part.ID]
	if !known {
		var catalogued map[string]struct{}
		catalogued, known = service.pins[part.Type]
		pins = slices.Collect(maps.Keys(catalogued))
	}
	if !known {
		return partlyPowered
	}
	return slices.ContainsFunc(pins, isSupplyPin) && slices.ContainsFunc(pins, isGroundPin)
}

// belongsOnDiagram leaves out tools and hardware such as a chassis or a set of jumper wires.
func belongsOnDiagram(part Part) bool {
	return part.Category == nil || (*part.Category != inventory.CategoryTool && *part.Category != inventory.CategoryOther)
}
