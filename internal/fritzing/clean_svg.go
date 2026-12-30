package fritzing

import (
	"bytes"
	"encoding/xml"
	"io"
	"regexp"
	"strings"
)

// The CSS properties a style attribute may set. Each is also a passive attribute, so a
// declaration can be written out as one.
var styleProperties = wordSet("fill fill-rule fill-opacity stroke stroke-width stroke-opacity stroke-miterlimit stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin opacity display visibility font-family font-size font-weight font-style text-anchor dominant-baseline letter-spacing clip-path clip-rule mask stop-color stop-opacity vector-effect shape-rendering paint-order overflow marker-start marker-mid marker-end color")

var quotedLocalPaint = regexp.MustCompile(`^url\(\s*['"]?#([A-Za-z_0-9][A-Za-z_0-9.:-]{0,127})['"]?\s*\)$`)
var entityDeclaration = regexp.MustCompile(`<!ENTITY\s+([A-Za-z_][A-Za-z0-9_.-]*)\s+"([^"<&]*)"`)

type cleanAttribute struct{ name, value string }

type cleanToken struct {
	start, end bool
	name       string
	attributes []cleanAttribute
	text       string
}

// CleanPassiveSVG rewrites a drawing from Fritzing's own library so that it can pass
// ValidatePassiveSVG. Those files carry what their editors left behind: a DOCTYPE, metadata,
// Inkscape and Illustrator attributes, inline styles. Everything outside the passive allowlist is
// dropped rather than refused, and inline styles become plain attributes. The result still has to
// be validated: a drawing whose references form a cycle, say, comes out of here unchanged.
func CleanPassiveSVG(contents []byte) ([]byte, error) {
	if len(contents) == 0 || len(contents) > MaxSVGBytes {
		return nil, invalid("the drawing exceeds the size limit")
	}
	decoder := newDecoder(contents)
	var tokens []cleanToken
	ids := make(map[string]bool)
	depth, skipped := 0, 0
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, invalid("the drawing is not readable SVG")
		}
		switch value := token.(type) {
		case xml.Directive:
			// Illustrator names its namespaces through entities declared here.
			if depth == 0 && skipped == 0 {
				decoder.Entity = declaredEntities(value)
			}
		case xml.StartElement:
			unwanted := value.Name.Space != "" && value.Name.Space != svgNamespace || !passiveElements[value.Name.Local] ||
				depth == 0 && value.Name.Local != "svg"
			if skipped > 0 || unwanted {
				skipped++
				continue
			}
			depth++
			tokens = append(tokens, cleanToken{start: true, name: value.Name.Local, attributes: cleanAttributes(value.Attr, ids)})
		case xml.EndElement:
			if skipped > 0 {
				skipped--
				continue
			}
			depth--
			tokens = append(tokens, cleanToken{end: true, name: value.Name.Local})
		case xml.CharData:
			if skipped == 0 && depth > 0 {
				tokens = append(tokens, cleanToken{text: string(value)})
			}
		}
	}

	var cleaned bytes.Buffer
	for index, token := range tokens {
		switch {
		case token.start:
			cleaned.WriteString("<" + token.name)
			if index == 0 {
				cleaned.WriteString(` xmlns="` + svgNamespace + `"`)
			}
			for _, attribute := range token.attributes {
				// A gradient or clip path that was dropped must not leave a reference behind.
				if target, refers := referenceTarget(attribute); refers && !ids[target] {
					continue
				}
				cleaned.WriteString(" " + attribute.name + `="`)
				if err := xml.EscapeText(&cleaned, []byte(attribute.value)); err != nil {
					return nil, invalid("the drawing is not readable SVG")
				}
				cleaned.WriteString(`"`)
			}
			cleaned.WriteString(">")
		case token.end:
			cleaned.WriteString("</" + token.name + ">")
		default:
			if err := xml.EscapeText(&cleaned, []byte(token.text)); err != nil {
				return nil, invalid("the drawing is not readable SVG")
			}
		}
	}
	return cleaned.Bytes(), nil
}

func declaredEntities(directive xml.Directive) map[string]string {
	entities := make(map[string]string)
	for _, match := range entityDeclaration.FindAllSubmatch(directive, 64) {
		entities[string(match[1])] = string(match[2])
	}
	return entities
}

// cleanAttributes keeps the attributes the passive check allows. A declaration in a style
// attribute wins over the attribute of the same name, as it does when a browser draws the file.
func cleanAttributes(attributes []xml.Attr, ids map[string]bool) []cleanAttribute {
	values := make(map[string]string)
	var order []string
	set := func(name, value string) {
		if _, known := values[name]; !known {
			order = append(order, name)
		}
		values[name] = value
	}
	style := ""
	for _, attribute := range attributes {
		name, text := attribute.Name.Local, strings.TrimSpace(attribute.Value)
		switch {
		case attribute.Name.Space == "xmlns" || attribute.Name.Space == "" && name == "xmlns":
			// The root gets the SVG namespace when it is written.
		case name == "href" && (attribute.Name.Space == "" || attribute.Name.Space == xlinkNamespace || attribute.Name.Space == "xlink"):
			set("href", text)
		case attribute.Name.Space != "":
		case name == "style":
			style = text
		case passiveAttributes[name]:
			set(name, text)
		}
	}
	for _, declaration := range strings.Split(style, ";") {
		name, value, found := strings.Cut(declaration, ":")
		if name = strings.TrimSpace(name); found && styleProperties[name] {
			set(name, strings.TrimSpace(value))
		}
	}

	var cleaned []cleanAttribute
	for _, name := range order {
		value := values[name]
		if match := quotedLocalPaint.FindStringSubmatch(value); match != nil && paints[name] {
			value = "url(#" + match[1] + ")"
		}
		switch {
		case name == "id":
			if !localReference.MatchString("#"+value) || ids[value] {
				continue
			}
			ids[value] = true
		case name == "href":
			if !localReference.MatchString(value) {
				continue
			}
		case paints[name] && localPaint.MatchString(value):
		default:
			if name == "font-family" {
				value = strings.NewReplacer(`'`, "", `"`, "").Replace(value)
			}
			if len(value) > 128<<10 || !plainPresentation.MatchString(value) || strings.Contains(strings.ToLower(value), "url(") {
				continue
			}
		}
		cleaned = append(cleaned, cleanAttribute{name, value})
	}
	return cleaned
}

// referenceTarget returns the ID an attribute points at, if it points at one.
func referenceTarget(attribute cleanAttribute) (string, bool) {
	if attribute.name == "href" {
		return attribute.value[1:], true
	}
	if paints[attribute.name] && localPaint.MatchString(attribute.value) {
		return attribute.value[5 : len(attribute.value)-1], true
	}
	return "", false
}
