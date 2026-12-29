package fritzing

import (
	"math"
	"regexp"
	"strconv"
	"strings"
)

type point struct{ x, y float64 }

// matrix is an SVG transform: x' = ax + cy + e, y' = bx + dy + f.
type matrix struct{ a, b, c, d, e, f float64 }

var identity = matrix{a: 1, d: 1}

// times applies inner first, then outer.
func (outer matrix) times(inner matrix) matrix {
	return matrix{
		a: outer.a*inner.a + outer.c*inner.b,
		b: outer.b*inner.a + outer.d*inner.b,
		c: outer.a*inner.c + outer.c*inner.d,
		d: outer.b*inner.c + outer.d*inner.d,
		e: outer.a*inner.e + outer.c*inner.f + outer.e,
		f: outer.b*inner.e + outer.d*inner.f + outer.f,
	}
}

func (m matrix) apply(p point) point {
	return point{x: m.a*p.x + m.c*p.y + m.e, y: m.b*p.x + m.d*p.y + m.f}
}

// extent is the box around every point it has been given.
type extent struct {
	left, top, right, bottom float64
	filled                   bool
}

func (box *extent) include(p point) {
	if math.IsNaN(p.x) || math.IsNaN(p.y) || math.IsInf(p.x, 0) || math.IsInf(p.y, 0) {
		return
	}
	if !box.filled {
		*box = extent{left: p.x, right: p.x, top: p.y, bottom: p.y, filled: true}
		return
	}
	box.left, box.right = min(box.left, p.x), max(box.right, p.x)
	box.top, box.bottom = min(box.top, p.y), max(box.bottom, p.y)
}

func (box extent) centre() point {
	return point{x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2}
}

var (
	numberPattern    = regexp.MustCompile(`[-+]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][-+]?[0-9]+)?`)
	transformPattern = regexp.MustCompile(`([a-zA-Z]+)\s*\(([^)]*)\)`)
	pathPattern      = regexp.MustCompile(`([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)`)
)

func numbersIn(text string) []float64 {
	matches := numberPattern.FindAllString(text, -1)
	numbers := make([]float64, 0, len(matches))
	for _, match := range matches {
		if number, err := strconv.ParseFloat(match, 64); err == nil {
			numbers = append(numbers, number)
		}
	}
	return numbers
}

func parseTransform(text string) matrix {
	result := identity
	for _, call := range transformPattern.FindAllStringSubmatch(text, -1) {
		result = result.times(transformStep(strings.ToLower(call[1]), numbersIn(call[2])))
	}
	return result
}

func transformStep(name string, n []float64) matrix {
	switch {
	case name == "matrix" && len(n) == 6:
		return matrix{a: n[0], b: n[1], c: n[2], d: n[3], e: n[4], f: n[5]}
	case name == "translate" && len(n) >= 1:
		step := matrix{a: 1, d: 1, e: n[0]}
		if len(n) > 1 {
			step.f = n[1]
		}
		return step
	case name == "scale" && len(n) >= 1:
		step := matrix{a: n[0], d: n[0]}
		if len(n) > 1 {
			step.d = n[1]
		}
		return step
	case name == "rotate" && len(n) >= 1:
		sin, cos := math.Sincos(n[0] * math.Pi / 180)
		turn := matrix{a: cos, b: sin, c: -sin, d: cos}
		if len(n) < 3 {
			return turn
		}
		return matrix{a: 1, d: 1, e: n[1], f: n[2]}.times(turn).times(matrix{a: 1, d: 1, e: -n[1], f: -n[2]})
	case name == "skewx" && len(n) == 1:
		return matrix{a: 1, d: 1, c: math.Tan(n[0] * math.Pi / 180)}
	case name == "skewy" && len(n) == 1:
		return matrix{a: 1, d: 1, b: math.Tan(n[0] * math.Pi / 180)}
	}
	return identity
}

// shapePoints returns points whose box is the shape's own box, before any transform. Elements that
// draw nothing themselves, such as groups, have none.
func shapePoints(name string, attributes map[string]string) []point {
	number := func(key string) float64 {
		if found := numbersIn(attributes[key]); len(found) > 0 {
			return found[0]
		}
		return 0
	}
	corners := func(left, top, width, height float64) []point {
		return []point{{left, top}, {left + width, top}, {left, top + height}, {left + width, top + height}}
	}
	switch name {
	case "rect", "image":
		return corners(number("x"), number("y"), number("width"), number("height"))
	case "circle":
		r := number("r")
		return corners(number("cx")-r, number("cy")-r, 2*r, 2*r)
	case "ellipse":
		rx, ry := number("rx"), number("ry")
		return corners(number("cx")-rx, number("cy")-ry, 2*rx, 2*ry)
	case "line":
		return []point{{number("x1"), number("y1")}, {number("x2"), number("y2")}}
	case "polygon", "polyline":
		numbers := numbersIn(attributes["points"])
		points := make([]point, 0, len(numbers)/2)
		for index := 0; index+1 < len(numbers); index += 2 {
			points = append(points, point{numbers[index], numbers[index+1]})
		}
		return points
	case "path":
		return pathPoints(attributes["d"])
	}
	return nil
}

// curveSamples is how many points along a curve stand in for it. Pins are small and round, so
// their box comes out the same to well under a pixel.
const curveSamples = 16

// pathPoints follows a path and returns points along it. For an arc only the ends are used, which
// is enough for the circles drawn as two half arcs that some editors write.
func pathPoints(data string) []point {
	var points []point
	var current, start, control point
	var previous byte
	for _, segment := range pathPattern.FindAllStringSubmatch(data, -1) {
		command := segment[1][0]
		relative := command >= 'a'
		upper := command &^ 0x20
		numbers := numbersIn(segment[2])
		if upper == 'A' {
			numbers = arcNumbers(segment[2])
		}
		if upper == 'Z' {
			current, previous = start, upper
			continue
		}
		size := map[byte]int{'M': 2, 'L': 2, 'H': 1, 'V': 1, 'C': 6, 'S': 4, 'Q': 4, 'T': 2, 'A': 7}[upper]
		for step := 0; step+size <= len(numbers); step += size {
			n := numbers[step : step+size]
			origin := point{}
			if relative {
				origin = current
			}
			at := func(index int) point { return point{origin.x + n[index], origin.y + n[index+1]} }
			from := current
			switch upper {
			case 'M':
				current = at(0)
				if step == 0 {
					start = current
				}
			case 'L':
				current = at(0)
			case 'H':
				current.x = origin.x + n[0]
			case 'V':
				current.y = origin.y + n[0]
			case 'C', 'S':
				first, last := 0, 2
				one := current
				if upper == 'C' {
					one = at(first)
				} else {
					last = 0
					if previous == 'C' || previous == 'S' {
						one = point{2*current.x - control.x, 2*current.y - control.y}
					}
				}
				control, current = at(last), at(last+2)
				points = append(points, cubicPoints(from, one, control, current)...)
			case 'Q', 'T':
				switch {
				case upper == 'Q':
					control, current = at(0), at(2)
				case previous == 'Q' || previous == 'T':
					control, current = point{2*current.x - control.x, 2*current.y - control.y}, at(0)
				default:
					control, current = current, at(0)
				}
				// A quadratic curve is a cubic one with both controls two thirds of the way along.
				one := point{from.x + (control.x-from.x)*2/3, from.y + (control.y-from.y)*2/3}
				two := point{current.x + (control.x-current.x)*2/3, current.y + (control.y-current.y)*2/3}
				points = append(points, cubicPoints(from, one, two, current)...)
			case 'A':
				current = at(5)
			}
			points = append(points, current)
			previous = upper
		}
	}
	return points
}

func cubicPoints(from, one, two, to point) []point {
	points := make([]point, 0, curveSamples)
	for sample := 1; sample < curveSamples; sample++ {
		t := float64(sample) / curveSamples
		u := 1 - t
		points = append(points, point{
			x: u*u*u*from.x + 3*u*u*t*one.x + 3*u*t*t*two.x + t*t*t*to.x,
			y: u*u*u*from.y + 3*u*u*t*one.y + 3*u*t*t*two.y + t*t*t*to.y,
		})
	}
	return points
}

var arcPattern = regexp.MustCompile(`([-+.0-9eE]+)[\s,]+([-+.0-9eE]+)[\s,]+([-+.0-9eE]+)[\s,]+([01])[\s,]*([01])[\s,]*(` + numberPattern.String() + `)[\s,]*(` + numberPattern.String() + `)`)

// arcNumbers reads an arc's numbers. Its two flags may be written with nothing between them and
// what follows, as in "a5 5 0 0110 0".
func arcNumbers(text string) []float64 {
	var numbers []float64
	for _, arc := range arcPattern.FindAllStringSubmatch(text, -1) {
		for _, part := range arc[1:] {
			number, err := strconv.ParseFloat(part, 64)
			if err != nil {
				return numbersIn(text)
			}
			numbers = append(numbers, number)
		}
	}
	return numbers
}
