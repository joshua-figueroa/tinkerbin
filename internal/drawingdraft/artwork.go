package drawingdraft

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"math"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/joshua-figueroa/tinkerbin/internal/fritzing"
)

const (
	unitsPerMM         = 10
	pixelsPerMM        = 96 / 25.4
	maxArtworkBytes    = 256 << 10
	maxArtworkElements = 3000
	maxArtworkDepth    = 40
)

var (
	drawnElements = wordSet("rect circle ellipse line polyline polygon path text")
	otherElements = wordSet("g tspan defs linearGradient radialGradient stop")

	allowedAttributes = wordSet(`x y x1 y1 x2 y2 cx cy r rx ry fx fy dx dy width height d points transform
		fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin
		stroke-dasharray stroke-dashoffset stroke-miterlimit opacity
		font-family font-size font-weight font-style text-anchor dominant-baseline letter-spacing
		offset stop-color stop-opacity gradientUnits gradientTransform spreadMethod`)

	gradientID        = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]{0,60}$`)
	gradientReference = regexp.MustCompile(`^url\(#[A-Za-z][A-Za-z0-9_-]{0,60}\)$`)
	partSlugPattern   = regexp.MustCompile(`[^a-z0-9]+`)
	drawingRoot       = regexp.MustCompile(`^<svg xmlns="http://www\.w3\.org/2000/svg" width="[0-9.]+mm" height="[0-9.]+mm"`)
)

func wordSet(words string) map[string]bool {
	set := make(map[string]bool)
	for _, word := range strings.Fields(words) {
		set[word] = true
	}
	return set
}

// cleanArtwork rebuilds the AI's drawing from an allow-list, so nothing it was talked into by a
// web page, such as a script or a remote image, can reach the browser or the saved part.
func cleanArtwork(artwork string) ([]byte, error) {
	if len(artwork) > maxArtworkBytes || !utf8.ValidString(artwork) {
		return nil, fmt.Errorf("%w: artwork is too large or not text", ErrUnusableDraft)
	}
	decoder := xml.NewDecoder(strings.NewReader("<artwork>" + artwork + "</artwork>"))
	var cleaned bytes.Buffer
	depth, elements, drawn, roots := 0, 0, 0, 0
	for {
		token, err := decoder.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("%w: artwork is not valid SVG", ErrUnusableDraft)
		}
		switch part := token.(type) {
		case xml.StartElement:
			depth++
			if depth == 1 {
				if roots++; roots > 1 {
					return nil, fmt.Errorf("%w: artwork is not valid SVG", ErrUnusableDraft)
				}
				continue
			}
			name := part.Name.Local
			if !drawnElements[name] && !otherElements[name] {
				if err := decoder.Skip(); err != nil {
					return nil, fmt.Errorf("%w: artwork is not valid SVG", ErrUnusableDraft)
				}
				depth--
				continue
			}
			elements++
			if drawnElements[name] {
				drawn++
			}
			if elements > maxArtworkElements || depth > maxArtworkDepth {
				return nil, fmt.Errorf("%w: artwork is too complex", ErrUnusableDraft)
			}
			cleaned.WriteString("<" + name)
			for _, attribute := range part.Attr {
				if !attributeAllowed(name, attribute) {
					continue
				}
				cleaned.WriteString(" " + attribute.Name.Local + `="` + escapeText(attribute.Value) + `"`)
			}
			cleaned.WriteString(">")
		case xml.EndElement:
			if depth > 1 {
				cleaned.WriteString("</" + part.Name.Local + ">")
			}
			depth--
		case xml.CharData:
			if depth > 1 {
				cleaned.WriteString(escapeText(string(part)))
			}
		}
	}
	if drawn == 0 {
		return nil, fmt.Errorf("%w: artwork is empty", ErrUnusableDraft)
	}
	return cleaned.Bytes(), nil
}

func attributeAllowed(element string, attribute xml.Attr) bool {
	name, value := attribute.Name.Local, strings.TrimSpace(attribute.Value)
	if attribute.Name.Space != "" {
		return false
	}
	if name == "id" {
		// Other ids could pose as the pins' own.
		return (element == "linearGradient" || element == "radialGradient") && gradientID.MatchString(value) && !strings.HasPrefix(value, "terminal-")
	}
	if !allowedAttributes[name] {
		return false
	}
	// A backslash can spell url( in a way the check below would miss.
	if strings.Contains(value, `\`) {
		return false
	}
	return !strings.Contains(strings.ToLower(value), "url") || gradientReference.MatchString(value)
}

func buildSVG(output draftOutput, artwork []byte) []byte {
	var svg bytes.Buffer
	svg.WriteString(svgRoot(output.WidthMM, output.HeightMM))
	fmt.Fprintf(&svg, ` viewBox="0 0 %.2f %.2f" preserveAspectRatio="none">`, output.WidthMM*unitsPerMM, output.HeightMM*unitsPerMM)
	svg.Write(artwork)
	for index, pin := range output.Pins {
		fmt.Fprintf(&svg, `<circle id="%s" cx="%.2f" cy="%.2f" r="5" fill-opacity="0"/>`, terminalID(index), pin.X, pin.Y)
	}
	svg.WriteString(`</svg>`)
	return svg.Bytes()
}

func svgRoot(widthMM, heightMM float64) string {
	return fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" width="%.2fmm" height="%.2fmm"`, widthMM, heightMM)
}

func terminalID(index int) string { return fmt.Sprintf("terminal-%03d", index+1) }

func buildArchive(title string, output draftOutput, artwork []byte) ([]byte, error) {
	slug := strings.Trim(partSlugPattern.ReplaceAllString(strings.ToLower(title), "-"), "-")
	if slug == "" {
		slug = "component"
	}
	var part strings.Builder
	fmt.Fprintf(&part, `<?xml version="1.0" encoding="UTF-8"?><module moduleId="%s" fritzingVersion="1.0.0"><version>1</version><author>Tinkerbin</author><title>%s</title><tags><tag>AI drawing</tag></tags>`, slug, escapeText(title))
	fmt.Fprintf(&part, `<views><breadboardView><layers image="breadboard/%s.svg"><layer layerId="breadboard"/></layers></breadboardView></views><connectors>`, slug)
	for index, pin := range output.Pins {
		fmt.Fprintf(&part, `<connector id="connector%d" name="%s" type="male"><views><breadboardView><p layer="breadboard" svgId="%s" terminalId="%s"/></breadboardView></views></connector>`,
			index, escapeText(pin.Name), terminalID(index), terminalID(index))
	}
	part.WriteString(`</connectors></module>`)
	return zipFiles([]archiveFile{
		{"part." + slug + ".fzp", []byte(part.String())},
		{"svg.breadboard." + slug + ".svg", buildSVG(output, artwork)},
	})
}

// Resize gives a proposed drawing a new physical size, stretching it if its shape changes.
func Resize(archive []byte, widthMM, heightMM float64) (Drawing, error) {
	if !validSide(widthMM) || !validSide(heightMM) {
		return Drawing{}, ErrInvalidInput
	}
	// This also checks the file's limits before it is unpacked below.
	current, err := fritzing.ReadArchive(archive)
	if err != nil {
		return Drawing{}, err
	}
	if !drawingRoot.Match(current.SVG) {
		return Drawing{}, fmt.Errorf("%w: only a drawing made here can be resized", fritzing.ErrInvalidPart)
	}
	reader, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		return Drawing{}, fmt.Errorf("open drawing archive: %w", err)
	}
	var files []archiveFile
	for _, entry := range reader.File {
		switch {
		case strings.HasSuffix(entry.Name, ".fzp"):
			contents, err := readFile(entry)
			if err != nil {
				return Drawing{}, err
			}
			files = append(files, archiveFile{entry.Name, contents})
		case strings.HasSuffix(entry.Name, ".svg"):
			resized := drawingRoot.ReplaceAllLiteral(current.SVG, []byte(svgRoot(widthMM, heightMM)))
			files = append(files, archiveFile{entry.Name, resized})
		}
	}
	resized, err := zipFiles(files)
	if err != nil {
		return Drawing{}, err
	}
	return readProposal(resized)
}

func readFile(entry *zip.File) ([]byte, error) {
	file, err := entry.Open()
	if err != nil {
		return nil, fmt.Errorf("open %s: %w", entry.Name, err)
	}
	defer func() { _ = file.Close() }()
	contents, err := io.ReadAll(io.LimitReader(file, fritzing.MaxSVGBytes))
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", entry.Name, err)
	}
	return contents, nil
}

type archiveFile struct {
	name     string
	contents []byte
}

func zipFiles(files []archiveFile) ([]byte, error) {
	var buffer bytes.Buffer
	archive := zip.NewWriter(&buffer)
	for _, file := range files {
		entry, err := archive.Create(file.name)
		if err != nil {
			return nil, fmt.Errorf("create %s: %w", file.name, err)
		}
		if _, err := entry.Write(file.contents); err != nil {
			return nil, fmt.Errorf("write %s: %w", file.name, err)
		}
	}
	if err := archive.Close(); err != nil {
		return nil, fmt.Errorf("close drawing archive: %w", err)
	}
	return buffer.Bytes(), nil
}

func escapeText(value string) string {
	var output bytes.Buffer
	// Writing to a buffer cannot fail.
	_ = xml.EscapeText(&output, []byte(value))
	return output.String()
}

func millimetres(pixels float64) float64 {
	return math.Round(pixels/pixelsPerMM*10) / 10
}
