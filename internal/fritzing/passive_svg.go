package fritzing

import (
	"bytes"
	"encoding/xml"
	"io"
	"regexp"
	"strings"
	"unicode/utf8"
)

const svgNamespace = "http://www.w3.org/2000/svg"
const xlinkNamespace = "http://www.w3.org/1999/xlink"

var passiveElements = wordSet("svg g defs desc title path rect circle ellipse line polyline polygon text tspan use symbol clipPath mask pattern linearGradient radialGradient stop marker")
var passiveAttributes = wordSet("id version width height viewBox preserveAspectRatio x y x1 x2 y1 y2 cx cy r rx ry dx dy d points transform fill fill-rule fill-opacity stroke stroke-width stroke-opacity stroke-miterlimit stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin opacity display visibility font-family font-size font-weight font-style text-anchor dominant-baseline letter-spacing textLength lengthAdjust clip-path clip-rule mask offset stop-color stop-opacity gradientTransform gradientUnits spreadMethod fx fy fr patternUnits patternContentUnits patternTransform vector-effect shape-rendering paint-order overflow marker-start marker-mid marker-end markerWidth markerHeight markerUnits refX refY orient color")
var paints = wordSet("fill stroke clip-path mask marker-start marker-mid marker-end")
var localReference = regexp.MustCompile(`^#[A-Za-z_0-9][A-Za-z_0-9.:-]{0,127}$`)
var localPaint = regexp.MustCompile(`^url\(#[A-Za-z_0-9][A-Za-z_0-9.:-]{0,127}\)$`)
var plainPresentation = regexp.MustCompile(`^[A-Za-z0-9+_.,%()# \t\r\n-]*$`)

func wordSet(values string) map[string]bool {
	set := make(map[string]bool)
	for _, word := range strings.Fields(values) {
		set[word] = true
	}
	return set
}

// ValidatePassiveSVG accepts a self-contained picture for the hosted workshop.
func ValidatePassiveSVG(contents []byte) error {
	if len(contents) == 0 || len(contents) > MaxSVGBytes || !utf8.Valid(contents) {
		return invalid("the drawing must be UTF-8 SVG up to 4 MB")
	}
	decoder := xml.NewDecoder(bytes.NewReader(contents))
	depth, elements, references := 0, 0, 0
	ids := make(map[string]int)
	var nodes []svgNode
	var parents []int
	for {
		token, err := decoder.Token()
		if err == io.EOF && depth == 0 && elements > 0 {
			if !boundedSVGTree(nodes, ids) {
				return invalid("the drawing contains invalid, cyclic or overly complex local references")
			}
			return nil
		}
		if err != nil {
			return invalid("the drawing is not well-formed SVG")
		}
		switch value := token.(type) {
		case xml.StartElement:
			if depth == 0 && (elements > 0 || value.Name.Local != "svg") || depth >= 64 || elements >= 25000 ||
				value.Name.Space != "" && value.Name.Space != svgNamespace || !passiveElements[value.Name.Local] || len(value.Attr) > 64 {
				return invalid("the drawing uses an unsupported SVG element or exceeds the complexity limit")
			}
			current := len(nodes)
			nodes = append(nodes, svgNode{})
			if len(parents) > 0 {
				parent := parents[len(parents)-1]
				nodes[parent].children = append(nodes[parent].children, current)
			}
			parents = append(parents, current)
			depth++
			elements++
			seen := make(map[xml.Name]bool, len(value.Attr))
			for _, attr := range value.Attr {
				name, text := attr.Name.Local, strings.TrimSpace(attr.Value)
				if seen[attr.Name] || len(text) > 128<<10 {
					return invalid("the drawing contains a duplicate or oversized SVG attribute")
				}
				seen[attr.Name] = true
				switch {
				case attr.Name.Space == "xmlns" || attr.Name.Space == "" && name == "xmlns":
					if text != svgNamespace && text != xlinkNamespace {
						return invalid("the drawing declares an unsupported namespace")
					}
				case name == "href" && (attr.Name.Space == "" || attr.Name.Space == xlinkNamespace):
					if !localReference.MatchString(text) {
						return invalid("the drawing contains a non-local SVG reference")
					}
					nodes[current].references = append(nodes[current].references, text[1:])
					references++
				case attr.Name.Space != "" || !passiveAttributes[name]:
					return invalid("the drawing uses an unsupported SVG attribute")
				case name == "id":
					if _, seen := ids[text]; !localReference.MatchString("#"+text) || seen {
						return invalid("the drawing uses an invalid or duplicate SVG ID")
					}
					ids[text] = current
				case paints[name] && localPaint.MatchString(text):
					nodes[current].references = append(nodes[current].references, text[5:len(text)-1])
					references++
				case !plainPresentation.MatchString(text) || strings.Contains(strings.ToLower(text), "url("):
					return invalid("the drawing contains unsupported SVG styling")
				}
			}
			if references > 512 {
				return invalid("the drawing has too many SVG references")
			}
		case xml.EndElement:
			parents = parents[:len(parents)-1]
			depth--
		case xml.CharData:
			if depth == 0 && len(bytes.TrimSpace(value)) > 0 {
				return invalid("the drawing has text outside its SVG root")
			}
		case xml.ProcInst:
			if value.Target != "xml" || elements > 0 || !strings.HasPrefix(strings.TrimSpace(string(value.Inst)), "version") {
				return invalid("the drawing contains an unsupported XML instruction")
			}
		case xml.Directive:
			return invalid("the drawing contains a prohibited XML declaration")
		}
	}
}

// ValidateStoredSVG checks legacy pictures without applying the hosted allowlist.
func ValidateStoredSVG(contents []byte) error {
	if len(contents) == 0 || len(contents) > MaxSVGBytes {
		return invalid("the drawing exceeds the size limit")
	}
	decoder := newDecoder(contents)
	depth, elements := 0, 0
	for {
		token, err := decoder.Token()
		if err == io.EOF && depth == 0 && elements > 0 {
			return nil
		}
		if err != nil {
			return invalid("the drawing is not readable SVG")
		}
		switch value := token.(type) {
		case xml.StartElement:
			if depth == 0 && (elements > 0 || value.Name.Local != "svg") || depth >= 128 || elements >= 200000 {
				return invalid("the drawing has an invalid SVG root or exceeds the complexity limit")
			}
			depth++
			elements++
		case xml.EndElement:
			depth--
		}
	}
}

type svgNode struct {
	children   []int
	references []string
}

func boundedSVGTree(nodes []svgNode, ids map[string]int) bool {
	totals := make([]int, len(nodes))
	var visit func(int, int) int
	visit = func(index, depth int) int {
		if depth > 128 || totals[index] < 0 {
			return 100001
		}
		if totals[index] > 0 {
			return totals[index]
		}
		totals[index] = -1
		weight := 1
		for _, child := range nodes[index].children {
			weight += visit(child, depth+1)
			if weight > 100000 {
				return weight
			}
		}
		for _, reference := range nodes[index].references {
			id, found := ids[reference]
			if !found {
				return 100001
			}
			weight += visit(id, depth+1)
			if weight > 100000 {
				return weight
			}
		}
		totals[index] = weight
		return weight
	}
	return visit(0, 0) <= 100000
}
