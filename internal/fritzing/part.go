// Package fritzing reads part files made for Fritzing (https://fritzing.org): a drawing of a part
// and where its named pins are. It knows nothing about the database or HTTP. Fritzing's own part
// artwork is licensed CC BY-SA 3.0 and is never bundled with Tinkerbin.
package fritzing

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
)

const (
	// MaxSVGBytes fits the largest drawing in Fritzing's library, which is 3.4 MB.
	MaxSVGBytes     = 4 << 20
	maxPartXMLBytes = 4 << 20
	maxPins         = 1000
	maxPinNameRunes = 60
	maxTitleRunes   = 120
	// maxPixels bounds a drawing's sides. The largest real parts are under a metre.
	maxPixels = 8000
	// pixelsPerInch is the scale of Wokwi's drawings, where pins 0.1 inch apart are 9.6 pixels apart.
	pixelsPerInch = 96
)

// ErrInvalidPart means a file can't be used as a drawing. The wrapping error says why, in words
// that can be shown to the person who chose the file.
var ErrInvalidPart = errors.New("fritzing part can't be used")

func invalid(format string, arguments ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalidPart, fmt.Sprintf(format, arguments...))
}

// Pin is a named connection point, in pixels from the drawing's top left corner.
type Pin struct {
	Name string  `json:"name"`
	X    float64 `json:"x"`
	Y    float64 `json:"y"`
}

// Drawing is a part as it looks on a wiring diagram. Width and Height are its size in pixels.
type Drawing struct {
	Title  string
	SVG    []byte
	Width  float64
	Height float64
	Pins   []Pin
}

// partFile is the part of a .fzp file that a drawing needs.
type partFile struct {
	XMLName xml.Name `xml:"module"`
	Title   string   `xml:"title"`
	Tags    []string `xml:"tags>tag"`
	Image   struct {
		Path string `xml:"image,attr"`
	} `xml:"views>breadboardView>layers"`
	Connectors []struct {
		ID     string `xml:"id,attr"`
		Name   string `xml:"name,attr"`
		Places []struct {
			ElementID  string `xml:"svgId,attr"`
			TerminalID string `xml:"terminalId,attr"`
		} `xml:"views>breadboardView>p"`
	} `xml:"connectors>connector"`
}

func parsePartFile(contents []byte) (partFile, error) {
	var part partFile
	if err := newDecoder(contents).Decode(&part); err != nil {
		return partFile{}, invalid("its .fzp file can't be read")
	}
	part.Title = shorten(strings.Join(strings.Fields(part.Title), " "), maxTitleRunes)
	return part, nil
}

// newDecoder reads XML as leniently as Fritzing does: old drawings use undeclared entities and
// say they are Latin-1.
func newDecoder(contents []byte) *xml.Decoder {
	decoder := xml.NewDecoder(bytes.NewReader(contents))
	decoder.Strict = false
	decoder.CharsetReader = func(charset string, input io.Reader) (io.Reader, error) {
		switch strings.ToLower(charset) {
		case "us-ascii", "ascii", "utf8":
			return input, nil
		case "iso-8859-1", "latin1", "windows-1252":
			text, err := io.ReadAll(input)
			if err != nil {
				return nil, err
			}
			runes := make([]rune, len(text))
			for index, character := range text {
				runes[index] = rune(character)
			}
			return strings.NewReader(string(runes)), nil
		}
		return nil, fmt.Errorf("unsupported character set %q", charset)
	}
	return decoder
}

// readDrawing puts a part and its breadboard picture together.
func readDrawing(part partFile, svg []byte) (Drawing, error) {
	if len(svg) > MaxSVGBytes {
		return Drawing{}, invalid("its drawing is larger than 4 MB")
	}
	if len(part.Connectors) == 0 {
		return Drawing{}, invalid("it has no pins")
	}
	if len(part.Connectors) > maxPins {
		return Drawing{}, invalid("it has more than %d pins", maxPins)
	}
	wanted := make(map[string]struct{})
	for _, connector := range part.Connectors {
		for _, place := range connector.Places {
			wanted[place.ElementID] = struct{}{}
			wanted[place.TerminalID] = struct{}{}
		}
	}
	delete(wanted, "")
	picture, err := measure(svg, wanted)
	if err != nil {
		return Drawing{}, err
	}

	pins := make([]Pin, 0, len(part.Connectors))
	for _, connector := range part.Connectors {
		name := cleanPinName(connector.Name)
		if name == "" {
			name = cleanPinName(connector.ID)
		}
		position, found := point{}, false
		for _, place := range connector.Places {
			// The terminal, where there is one, is the exact spot a wire goes.
			for _, id := range []string{place.TerminalID, place.ElementID} {
				if box, drawn := picture.elements[id]; drawn && !found {
					position, found = picture.toPixels.apply(box.centre()), true
				}
			}
		}
		if !found {
			return Drawing{}, invalid("pin %q is missing from its drawing", name)
		}
		pins = append(pins, Pin{Name: name, X: round(position.x), Y: round(position.y)})
	}
	numberRepeatedNames(pins)
	return Drawing{Title: part.Title, SVG: svg, Width: round(picture.width), Height: round(picture.height), Pins: pins}, nil
}

// cleanPinName makes a name usable in a diagram, where ":" separates a part from its pin and ","
// separates pins in a list.
func cleanPinName(name string) string {
	name = strings.NewReplacer(":", " ", ",", " ").Replace(name)
	return shorten(strings.Join(strings.Fields(name), " "), maxPinNameRunes)
}

func shorten(text string, limit int) string {
	if runes := []rune(text); len(runes) > limit {
		return strings.TrimSpace(string(runes[:limit]))
	}
	return text
}

// numberRepeatedNames tells pins with one name apart the way Wokwi does: GND.1, GND.2.
func numberRepeatedNames(pins []Pin) {
	count := make(map[string]int, len(pins))
	for _, pin := range pins {
		count[pin.Name]++
	}
	taken := make(map[string]bool, len(pins))
	for name, uses := range count {
		if uses == 1 {
			taken[name] = true
		}
	}
	next := make(map[string]int)
	for index, pin := range pins {
		if count[pin.Name] == 1 {
			continue
		}
		for {
			next[pin.Name]++
			numbered := pin.Name + "." + strconv.Itoa(next[pin.Name])
			if !taken[numbered] {
				taken[numbered] = true
				pins[index].Name = numbered
				break
			}
		}
	}
}

func round(value float64) float64 {
	rounded, err := strconv.ParseFloat(strconv.FormatFloat(value, 'f', 2, 64), 64)
	if err != nil {
		return value
	}
	return rounded
}

type measuredPicture struct {
	width, height float64
	// toPixels turns the drawing's own coordinates into pixels from its top left corner.
	toPixels matrix
	elements map[string]extent
}

// measure finds the picture's real size and the box around each wanted element.
func measure(svg []byte, wanted map[string]struct{}) (measuredPicture, error) {
	type openElement struct {
		transform matrix
		id        string
		hidden    bool
	}
	decoder := newDecoder(svg)
	picture := measuredPicture{elements: make(map[string]extent, len(wanted))}
	var open []openElement
	for {
		token, err := decoder.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return measuredPicture{}, invalid("its drawing can't be read")
		}
		switch element := token.(type) {
		case xml.StartElement:
			attributes := make(map[string]string, len(element.Attr))
			for _, attribute := range element.Attr {
				if attribute.Name.Space == "" {
					attributes[attribute.Name.Local] = attribute.Value
				}
			}
			name := element.Name.Local
			if len(open) == 0 {
				if name != "svg" {
					return measuredPicture{}, invalid("its drawing is not an SVG")
				}
				if err := picture.setSize(attributes, bytes.Contains(svg, []byte("Adobe Illustrator"))); err != nil {
					return measuredPicture{}, err
				}
				open = append(open, openElement{transform: identity})
				continue
			}
			parent := open[len(open)-1]
			current := openElement{
				transform: parent.transform.times(parseTransform(attributes["transform"])),
				// What these hold is a definition, not something drawn where it stands.
				hidden: parent.hidden || name == "defs" || name == "clipPath" || name == "mask" || name == "symbol" || name == "pattern",
			}
			if _, needed := wanted[attributes["id"]]; needed {
				current.id = attributes["id"]
			}
			open = append(open, current)
			if current.hidden {
				continue
			}
			for _, corner := range shapePoints(name, attributes) {
				placed := current.transform.apply(corner)
				for _, container := range open {
					if container.id == "" {
						continue
					}
					box := picture.elements[container.id]
					box.include(placed)
					if box.filled {
						picture.elements[container.id] = box
					}
				}
			}
		case xml.EndElement:
			if len(open) > 0 {
				open = open[:len(open)-1]
			}
		}
	}
	if picture.width == 0 {
		return measuredPicture{}, invalid("its drawing is empty")
	}
	return picture, nil
}

var lengthPattern = regexp.MustCompile(`^\s*([0-9.]+(?:[eE][-+]?[0-9]+)?)\s*([a-z%]*)\s*$`)

// inches reads an SVG length. A length in pixels, or with no unit, means 72 to the inch in files
// from Illustrator and 90 in the rest, which is how Fritzing reads them.
func inches(text string, fromIllustrator bool) (float64, bool) {
	match := lengthPattern.FindStringSubmatch(strings.ToLower(text))
	if match == nil {
		return 0, false
	}
	value, err := strconv.ParseFloat(match[1], 64)
	if err != nil || value <= 0 {
		return 0, false
	}
	switch match[2] {
	case "in":
		return value, true
	case "mm":
		return value / 25.4, true
	case "cm":
		return value / 2.54, true
	case "pt":
		return value / 72, true
	case "pc":
		return value / 6, true
	case "", "px":
		if fromIllustrator {
			return value / 72, true
		}
		return value / 90, true
	}
	return 0, false
}

func (picture *measuredPicture) setSize(attributes map[string]string, fromIllustrator bool) error {
	view := numbersIn(attributes["viewBox"])
	hasView := len(view) == 4 && view[2] > 0 && view[3] > 0
	width, widthKnown := inches(attributes["width"], fromIllustrator)
	height, heightKnown := inches(attributes["height"], fromIllustrator)
	if !widthKnown || !heightKnown {
		if !hasView {
			return invalid("its drawing has no size")
		}
		width, _ = inches(strconv.FormatFloat(view[2], 'f', -1, 64), fromIllustrator)
		height, _ = inches(strconv.FormatFloat(view[3], 'f', -1, 64), fromIllustrator)
	}
	picture.width, picture.height = width*pixelsPerInch, height*pixelsPerInch
	if picture.width < 1 || picture.height < 1 || picture.width > maxPixels || picture.height > maxPixels {
		return invalid("its drawing has an impossible size")
	}
	if !hasView {
		// Without a view box the coordinates are the pixels that the size is written in.
		view = []float64{0, 0, picture.width, picture.height}
		if numbers := numbersIn(attributes["width"] + " " + attributes["height"]); len(numbers) == 2 {
			view[2], view[3] = numbers[0], numbers[1]
		}
	}
	scaleX, scaleY := picture.width/view[2], picture.height/view[3]
	if strings.TrimSpace(attributes["preserveAspectRatio"]) == "none" {
		picture.toPixels = matrix{a: scaleX, d: scaleY, e: -view[0] * scaleX, f: -view[1] * scaleY}
		return nil
	}
	// A view of another shape is fitted inside and centred, as a browser does.
	scale := min(scaleX, scaleY)
	picture.toPixels = matrix{
		a: scale, d: scale,
		e: (picture.width-view[2]*scale)/2 - view[0]*scale,
		f: (picture.height-view[3]*scale)/2 - view[1]*scale,
	}
	return nil
}
