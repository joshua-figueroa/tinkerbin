package drawingdraft

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
)

type generatorFixture struct {
	provider string
	response string
	err      error
	request  ideas.StructuredRequest
}

func (f *generatorFixture) Status(context.Context) (ideas.Status, error) {
	return ideas.Status{Available: f.provider != "", Provider: f.provider}, nil
}
func (f *generatorFixture) Generate(_ context.Context, request ideas.StructuredRequest) (string, error) {
	f.request = request
	return f.response, f.err
}

func holder(change func(*draftOutput)) string {
	output := draftOutput{
		WidthMM: 90, HeightMM: 80,
		Artwork:     `<rect x="0" y="0" width="780" height="800" fill="#222"/><line x1="780" y1="100" x2="900" y2="100" stroke="red"/>`,
		Pins:        []draftPin{{"+", 900, 100}, {"-", 900, 700}},
		Unconfirmed: []string{"The size is estimated from four 18650 cells."},
		Sources:     []Source{{"Listing", "https://example.com/holder"}, {"Bad", "javascript:alert(1)"}},
	}
	if change != nil {
		change(&output)
	}
	encoded, _ := json.Marshal(output)
	return string(encoded)
}

func TestGenerate(t *testing.T) {
	generator := &generatorFixture{provider: "anthropic", response: holder(nil)}
	candidate, err := New(generator).Generate(t.Context(), Input{Name: " 18650 Battery Holder (4 slot) ", SourceNotes: "https://example.com/holder", ExpectedProvider: "anthropic"})
	if err != nil {
		t.Fatal(err)
	}
	if !generator.request.WebResearch || !strings.Contains(generator.request.Instructions, "web search") {
		t.Error("the part was not researched")
	}
	if candidate.Title != "18650 Battery Holder (4 slot)" || candidate.WidthMM != 90 || candidate.HeightMM != 80 || candidate.SizeConfirmed {
		t.Errorf("candidate: %+v", candidate)
	}
	if len(candidate.Pins) != 2 || candidate.Pins[0].Name != "+" || candidate.Pins[0].X != candidate.Width {
		t.Errorf("pins: %+v", candidate.Pins)
	}
	if len(candidate.Sources) != 1 || candidate.ExistingPart != nil {
		t.Errorf("sources: %+v, existing: %+v", candidate.Sources, candidate.ExistingPart)
	}
	for _, kept := range []string{"https://example.com/holder", "Not confirmed:\n- The size is estimated", "Sources:\n- Listing"} {
		if !strings.Contains(candidate.SourceNotes, kept) {
			t.Errorf("notes lack %q: %q", kept, candidate.SourceNotes)
		}
	}

	resized, err := Resize(candidate.Archive, 45, 100)
	if err != nil {
		t.Fatal(err)
	}
	if resized.WidthMM != 45 || resized.HeightMM != 100 || resized.Pins[0].X != resized.Width || resized.Title != candidate.Title {
		t.Errorf("resized: %+v", resized)
	}
	if _, err := Resize(candidate.Archive, 0, 100); !errors.Is(err, ErrInvalidInput) {
		t.Errorf("zero width: %v", err)
	}
}

func TestGenerate_OtherProvidersWorkFromTheNotesAlone(t *testing.T) {
	generator := &generatorFixture{provider: "openai", response: holder(nil)}
	if _, err := New(generator).Generate(t.Context(), Input{Name: "Holder", ExpectedProvider: "openai"}); err != nil {
		t.Fatal(err)
	}
	if generator.request.WebResearch || !strings.Contains(generator.request.Instructions, "cannot look anything up") {
		t.Error("web research was requested from a provider without it")
	}
}

func TestGenerate_Failures(t *testing.T) {
	cases := []struct {
		name     string
		input    Input
		response string
		err      error
		want     error
	}{
		{"no name", Input{ExpectedProvider: "anthropic"}, holder(nil), nil, ErrInvalidInput},
		{"other provider", Input{Name: "Holder", ExpectedProvider: "openai"}, holder(nil), nil, ideas.ErrProviderChanged},
		{"provider failure", Input{Name: "Holder", ExpectedProvider: "anthropic"}, "", ideas.ErrTimeout, ideas.ErrTimeout},
		{"not JSON", Input{Name: "Holder", ExpectedProvider: "anthropic"}, "Here it is", nil, ErrUnusableDraft},
		{"no pins", Input{Name: "Holder", ExpectedProvider: "anthropic"}, holder(func(o *draftOutput) { o.Pins = nil }), nil, ErrNoPins},
		{"pin outside", Input{Name: "Holder", ExpectedProvider: "anthropic"}, holder(func(o *draftOutput) { o.Pins[0].X = 901 }), nil, ErrUnusableDraft},
		{"no size", Input{Name: "Holder", ExpectedProvider: "anthropic"}, holder(func(o *draftOutput) { o.WidthMM = 0 }), nil, ErrUnusableDraft},
		{"nothing drawn", Input{Name: "Holder", ExpectedProvider: "anthropic"}, holder(func(o *draftOutput) { o.Artwork = "<g></g>" }), nil, ErrUnusableDraft},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := New(&generatorFixture{provider: "anthropic", response: tc.response, err: tc.err}).Generate(t.Context(), tc.input)
			if !errors.Is(err, tc.want) {
				t.Errorf("got %v, want %v", err, tc.want)
			}
		})
	}
}

func TestCleanArtwork(t *testing.T) {
	cases := []struct{ name, artwork, want string }{
		{"keeps shapes, text and gradients",
			`<defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><rect width="5" height="5" fill="url(#g)"/><text x="1">A &amp; B</text>`,
			`<defs><linearGradient id="g"><stop offset="0" stop-color="red"></stop></linearGradient></defs><rect width="5" height="5" fill="url(#g)"></rect><text x="1">A &amp; B</text>`},
		{"drops scripts with their contents", `<script>alert(1)</script><rect/>`, `<rect></rect>`},
		{"drops embedded pages and images", `<foreignObject><p>x</p></foreignObject><image href="https://example.com/a.png"/><rect/>`, `<rect></rect>`},
		{"drops handlers, styles and links", `<rect onload="x()" style="fill:url(https://example.com)" class="a" href="#b" r="1"/>`, `<rect r="1"></rect>`},
		{"drops remote paint", `<rect fill="url(https://example.com/a)" stroke="URL(//example.com)" r="1"/>`, `<rect r="1"></rect>`},
		{"drops escaped paint", `<rect fill="\75rl(//example.com)"/>`, `<rect></rect>`},
		{"drops ids that pose as pins", `<rect id="terminal-001"/><defs><linearGradient id="terminal-001"/></defs>`, `<rect></rect><defs><linearGradient></linearGradient></defs>`},
		{"drops comments and instructions", `<!-- x --><?php y ?><rect/>`, `<rect></rect>`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cleaned, err := cleanArtwork(tc.artwork)
			if err != nil || string(cleaned) != tc.want {
				t.Errorf("got %s (%v)\nwant %s", cleaned, err, tc.want)
			}
		})
	}
	for _, broken := range []string{`<rect>`, `</artwork><script/><artwork><rect/>`, strings.Repeat("<g>", 60) + "<rect/>" + strings.Repeat("</g>", 60)} {
		if _, err := cleanArtwork(broken); !errors.Is(err, ErrUnusableDraft) {
			t.Errorf("%.30s: %v", broken, err)
		}
	}
}
