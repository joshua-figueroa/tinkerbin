package fritzing

import (
	"archive/zip"
	"bytes"
	"errors"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const relayPart = `<?xml version="1.0" encoding="UTF-8"?>
<module fritzingVersion="0.9" moduleId="relay">
  <title>Relay
    module</title>
  <tags><tag>Switch</tag><tag>5V</tag></tags>
  <views>
    <iconView><layers image="icon/relay.svg"><layer layerId="icon"/></layers></iconView>
    <breadboardView><layers image="breadboard/relay.svg"><layer layerId="breadboard"/></layers></breadboardView>
  </views>
  <connectors>
    <connector id="connector0" name="GND"><views><breadboardView><p layer="breadboard" svgId="c0pin"/></breadboardView></views></connector>
    <connector id="connector1" name="IN:1"><views><breadboardView><p layer="breadboard" svgId="c1pin" terminalId="c1terminal"/></breadboardView></views></connector>
    <connector id="connector2" name="GND"><views><breadboardView><p layer="breadboard" svgId="c2pin"/></breadboardView></views></connector>
  </connectors>
</module>`

// One inch by half an inch, with ten units to a pixel.
const relayDrawing = `<svg xmlns="http://www.w3.org/2000/svg" width="1in" height="0.5in" viewBox="0 0 960 480">
  <defs><circle id="c0pin" cx="1" cy="1" r="1"/></defs>
  <g transform="translate(100 0)"><g transform="scale(2)">
    <circle id="c0pin" cx="50" cy="60" r="8"/>
    <rect id="c1pin" x="0" y="0" width="200" height="200"/><rect id="c1terminal" x="100" y="100" width="20" height="20"/>
  </g></g>
  <g id="c2pin" transform="rotate(90 480 240)"><path d="M470 230h20v20h-20z"/><circle cx="480" cy="240" r="5"/></g>
</svg>`

func archive(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buffer bytes.Buffer
	writer := zip.NewWriter(&buffer)
	for name, contents := range files {
		file, err := writer.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := file.Write([]byte(contents)); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}

func TestReadArchive(t *testing.T) {
	drawing, err := ReadArchive(archive(t, map[string]string{
		"part.relay.fzp":             relayPart,
		"svg.icon.relay.svg":         "<svg/>",
		"svg.breadboard.relay.svg":   relayDrawing,
		"svg.schematic.relay.svg":    "<svg/>",
		"../../svg.pcb.whatever.svg": "<svg/>",
	}))
	if err != nil {
		t.Fatalf("ReadArchive() error = %v", err)
	}
	if drawing.Title != "Relay module" || drawing.Width != 96 || drawing.Height != 48 || string(drawing.SVG) != relayDrawing {
		t.Errorf("drawing = %q %v×%v", drawing.Title, drawing.Width, drawing.Height)
	}
	want := []Pin{{"GND.1", 20, 12}, {"IN 1", 32, 22}, {"GND.2", 48, 24}}
	if len(drawing.Pins) != len(want) {
		t.Fatalf("pins = %v, want %v", drawing.Pins, want)
	}
	for index := range want {
		if drawing.Pins[index] != want[index] {
			t.Errorf("pin %d = %v, want %v", index, drawing.Pins[index], want[index])
		}
	}
}

func TestReadArchive_Refuses(t *testing.T) {
	for name, testCase := range map[string]struct {
		contents []byte
		reason   string
	}{
		"not a zip":       {[]byte("hello"), "not a .fzpz part"},
		"no part":         {archive(t, map[string]string{"readme.txt": "x"}), "no .fzp part"},
		"two parts":       {archive(t, map[string]string{"a.fzp": relayPart, "b.fzp": relayPart}), "more than one part"},
		"no drawing":      {archive(t, map[string]string{"a.fzp": relayPart}), "no breadboard drawing"},
		"broken part":     {archive(t, map[string]string{"a.fzp": "not xml"}), ".fzp file can't be read"},
		"not an SVG":      {archive(t, map[string]string{"a.fzp": relayPart, "svg.breadboard.relay.svg": "<html/>"}), "not an SVG"},
		"missing pin":     {archive(t, map[string]string{"a.fzp": relayPart, "svg.breadboard.relay.svg": strings.ReplaceAll(relayDrawing, "c2pin", "other")}), `pin "GND" is missing`},
		"impossible size": {archive(t, map[string]string{"a.fzp": relayPart, "svg.breadboard.relay.svg": strings.Replace(relayDrawing, `"1in"`, `"9000in"`, 1)}), "impossible size"},
		"too large":       {make([]byte, MaxArchiveBytes+1), "larger than 8 MB"},
		"zip bomb":        {archive(t, map[string]string{"a.fzp": relayPart, "svg.breadboard.relay.svg": strings.Repeat(" ", MaxSVGBytes+1)}), "too large"},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := ReadArchive(testCase.contents)
			if !errors.Is(err, ErrInvalidPart) || !strings.Contains(err.Error(), testCase.reason) {
				t.Fatalf("error = %v, want %q", err, testCase.reason)
			}
		})
	}
}

func TestInches(t *testing.T) {
	for _, testCase := range []struct {
		text        string
		illustrator bool
		want        float64
	}{
		{"1.5in", false, 1.5}, {"25.4mm", false, 1}, {"2.54cm", false, 1}, {"72pt", false, 1},
		{"90px", false, 1}, {"90", false, 1}, {"72px", true, 1}, {"100%", false, 0}, {"-3in", false, 0}, {"", false, 0},
	} {
		got, ok := inches(testCase.text, testCase.illustrator)
		if ok != (testCase.want > 0) || math.Abs(got-testCase.want) > 1e-9 {
			t.Errorf("inches(%q, %v) = %v, %v, want %v", testCase.text, testCase.illustrator, got, ok, testCase.want)
		}
	}
}

func TestShapeCentres(t *testing.T) {
	for _, testCase := range []struct {
		name, element string
		attributes    map[string]string
		want          point
	}{
		{"ellipse", "ellipse", map[string]string{"cx": "4", "cy": "5", "rx": "3", "ry": "1"}, point{4, 5}},
		{"polygon", "polygon", map[string]string{"points": "0,0 10,0 10,20 0,20"}, point{5, 10}},
		{"line", "line", map[string]string{"x1": "2", "y1": "2", "x2": "4", "y2": "8"}, point{3, 5}},
		{"relative curves", "path", map[string]string{"d": "M10,0c0,5.523-4.477,10-10,10s-10-4.477-10-10s4.477-10,10-10S10-5.523,10,0z"}, point{0, 0}},
		{"half arcs with joined flags", "path", map[string]string{"d": "M0 5a5 5 0 0110 0a5 5 0 01-10 0z"}, point{5, 5}},
		{"quadratic", "path", map[string]string{"d": "M0 0Q5 10 10 0T20 0"}, point{10, 0}},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			var box extent
			for _, corner := range shapePoints(testCase.element, testCase.attributes) {
				box.include(corner)
			}
			if got := box.centre(); math.Hypot(got.x-testCase.want.x, got.y-testCase.want.y) > 0.05 {
				t.Errorf("centre = %v, want %v", got, testCase.want)
			}
		})
	}
}

func TestLibrary(t *testing.T) {
	directory := filepath.Join(t.TempDir(), "parts")
	library := NewLibrary(directory)
	if _, err := library.Search("relay"); !errors.Is(err, ErrNoLibrary) {
		t.Fatalf("Search() without a library: error = %v", err)
	}
	write := func(name, contents string) {
		t.Helper()
		file := filepath.Join(directory, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("core/relay.fzp", relayPart)
	write("core/board.fzp", strings.NewReplacer("Relay\n    module", "Board with a relay module on it").Replace(relayPart))
	write("core/undrawn.fzp", strings.ReplaceAll(relayPart, "breadboard/relay.svg", "breadboard/missing.svg"))
	write("core/escape.fzp", strings.ReplaceAll(relayPart, "breadboard/relay.svg", "../../../secret.svg"))
	write("../secret.svg", relayDrawing)
	write("svg/obsolete/breadboard/relay.svg", relayDrawing)

	// The same library, now that its folder exists: no restart needed.
	results, err := library.Search("5v RELAY")
	if err != nil {
		t.Fatalf("Search() error = %v", err)
	}
	if len(results) != 2 || results[0] != (LibraryPart{ID: "core/relay.fzp", Title: "Relay module", PinCount: 3}) || results[1].ID != "core/board.fzp" {
		t.Fatalf("results = %+v", results)
	}
	// A component's own name is the usual query, and it rarely matches word for word.
	if partial, err := library.Search("Relay Module (blue, 2 channel)"); err != nil || len(partial) == 0 || partial[0].ID != "core/relay.fzp" {
		t.Errorf("a wordy name: %v, %v", partial, err)
	}
	for _, query := range []string{"motor", "()", ""} {
		if none, err := library.Search(query); err != nil || none == nil || len(none) != 0 {
			t.Errorf("Search(%q) = %v, %v, want an empty list", query, none, err)
		}
	}
	drawing, err := library.Drawing("core/relay.fzp")
	if err != nil || len(drawing.Pins) != 3 {
		t.Errorf("Drawing() = %d pins, %v", len(drawing.Pins), err)
	}
	for _, id := range []string{"../secret.svg", "core/escape.fzp", "core/../core/relay.fzp", "core/undrawn.fzp", ""} {
		if _, err := library.Drawing(id); !errors.Is(err, ErrPartNotFound) {
			t.Errorf("Drawing(%q) error = %v, want not found", id, err)
		}
	}
}
