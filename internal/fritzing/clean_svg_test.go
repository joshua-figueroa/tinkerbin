package fritzing

import (
	"strings"
	"testing"
)

const editorLeftovers = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [
  <!ENTITY ns_svg "http://www.w3.org/2000/svg">
]>
<svg xmlns="&ns_svg;" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
  baseProfile="tiny" xml:space="preserve" width="1in" height="1in" viewBox="0 0 100 100" inkscape:version="0.92" onload="alert(1)">
  <metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></metadata>
  <script>alert(1)</script>
  <defs>
    <linearGradient id="shine"><stop offset="0" style="stop-color:#fff;stop-opacity:0.5"/></linearGradient>
    <filter id="blur"><feGaussianBlur stdDeviation="2"/></filter>
  </defs>
  <rect id="body" gorn="0.1" x="0" y="0" width="100" height="100" fill="#000" style="fill:url('#shine');stroke:#333;behavior:url(evil.htc)" filter="url(#blur)"/>
  <rect id="body" width="5" height="5" fill="url(#gone)"/>
  <use xlink:href="#body"/>
  <use xlink:href="http://example.com/other.svg#body"/>
  <image xlink:href="http://example.com/tracker.png"/>
  <text font-family="'Droid Sans'" x="1" y="1">R &amp; D</text>
</svg>`

func TestCleanPassiveSVGKeepsThePictureAndDropsTheRest(t *testing.T) {
	cleaned, err := CleanPassiveSVG([]byte(editorLeftovers))
	if err != nil {
		t.Fatal(err)
	}
	if err := ValidatePassiveSVG(cleaned); err != nil {
		t.Fatalf("cleaned drawing is still refused: %v\n%s", err, cleaned)
	}
	text := string(cleaned)
	for _, kept := range []string{
		`<svg xmlns="http://www.w3.org/2000/svg"`, `viewBox="0 0 100 100"`,
		`fill="url(#shine)"`, `stroke="#333"`, `stop-color="#fff"`, `stop-opacity="0.5"`,
		`<use href="#body">`, `font-family="Droid Sans"`, `R &amp; D`,
	} {
		if !strings.Contains(text, kept) {
			t.Errorf("cleaned drawing lost %s\n%s", kept, text)
		}
	}
	for _, dropped := range []string{
		"DOCTYPE", "metadata", "script", "alert", "onload", "inkscape", "baseProfile", "gorn", "filter", "blur",
		"behavior", "evil", "example.com", "image", "#gone", "xlink",
	} {
		if strings.Contains(text, dropped) {
			t.Errorf("cleaned drawing still holds %s\n%s", dropped, text)
		}
	}
	if strings.Count(text, `id="body"`) != 1 {
		t.Errorf("a repeated ID was kept\n%s", text)
	}
}

func TestCleanPassiveSVGLeavesNothingOfAFileThatIsNotSVG(t *testing.T) {
	cleaned, err := CleanPassiveSVG([]byte(`<html><body><svg xmlns="http://www.w3.org/2000/svg"/></body></html>`))
	if err != nil {
		t.Fatal(err)
	}
	if len(cleaned) != 0 {
		t.Fatalf("kept %s", cleaned)
	}
	if ValidatePassiveSVG(cleaned) == nil {
		t.Fatal("an empty drawing was accepted")
	}
}
