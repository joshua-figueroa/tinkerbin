// Package drawingdraft has the configured AI provider research a component and draw it, as a
// Fritzing part for the user to review. Nothing is saved here.
package drawingdraft

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/joshua-figueroa/tinkerbin/internal/fritzing"
	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
	"github.com/joshua-figueroa/tinkerbin/internal/partdownload"
)

const (
	maxFieldRunes       = 120
	maxInputNotesRunes  = 4000
	maxStoredNotesRunes = 8000
	maxPins             = 200
	maxListedFindings   = 20
	maxFindingRunes     = 300
	draftOutputTokens   = 32_000
	draftTimeout        = 6 * time.Minute
	minSideMM           = 2
	maxSideMM           = 500
)

var (
	ErrInvalidInput  = errors.New("drawing draft input is invalid")
	ErrNoPins        = errors.New("drawing draft has no pins")
	ErrUnusableDraft = errors.New("drawing draft response is unusable")
)

type Generator interface {
	Status(context.Context) (ideas.Status, error)
	Generate(context.Context, ideas.StructuredRequest) (string, error)
}

type Drafter interface {
	Status(context.Context) (Status, error)
	Generate(context.Context, Input) (Candidate, error)
}

type Status struct {
	ideas.Status
	// WebResearch is false when the provider can only use what the user supplies.
	WebResearch bool `json:"web_research"`
}

// Downloader fetches a published part file from the web.
type Downloader interface {
	Download(ctx context.Context, pageURL, fileURL, partName string) (partdownload.File, error)
}

type Input struct {
	Name             string
	Manufacturer     string
	PartNumber       string
	SourceNotes      string
	ExpectedProvider string
	Photo            ideas.ImageInput
	// IgnoreExisting has the AI draw the part even if someone has published one.
	IgnoreExisting bool
}

// Drawing is a proposed part. SVG and Archive are base64 in the JSON.
type Drawing struct {
	Title    string         `json:"title"`
	Width    float64        `json:"width"`
	Height   float64        `json:"height"`
	WidthMM  float64        `json:"width_mm"`
	HeightMM float64        `json:"height_mm"`
	Pins     []fritzing.Pin `json:"pins"`
	SVG      []byte         `json:"svg"`
	Archive  []byte         `json:"archive"`
}

// The values of Candidate.Kind.
const (
	KindPublished = "published"
	KindDrawn     = "drawn"
)

type Candidate struct {
	// Kind says whether this is a part someone published or the AI's own drawing.
	Kind string `json:"kind"`
	Drawing
	// SizeConfirmed is false when the size is the AI's estimate.
	SizeConfirmed bool `json:"size_confirmed"`
	// Unconfirmed lists what the user should check against the real part.
	Unconfirmed []string `json:"unconfirmed"`
	Sources     []Source `json:"sources"`
	// ExistingPart is where a published part came from or, for the AI's own drawing, a published
	// part that could not be downloaded.
	ExistingPart *Source `json:"existing_part,omitempty"`
	SourceNotes  string  `json:"source_notes"`
}

type Source struct {
	Title string `json:"title"`
	URL   string `json:"url"`
}

// ExistingPart is what the AI says about a published part.
type ExistingPart struct {
	Title   string `json:"title"`
	URL     string `json:"url"`
	FileURL string `json:"file_url"`
}

type drafter struct {
	generator  Generator
	downloader Downloader
}

func New(generator Generator, downloader Downloader) Drafter {
	return drafter{generator: generator, downloader: downloader}
}

func (service drafter) Status(ctx context.Context) (Status, error) {
	status, err := service.generator.Status(ctx)
	if err != nil {
		return Status{}, err
	}
	return Status{Status: status, WebResearch: status.Available && ideas.CanResearch(status.Provider)}, nil
}

func (service drafter) Generate(ctx context.Context, input Input) (Candidate, error) {
	input = normalize(input)
	if err := input.validate(); err != nil {
		return Candidate{}, err
	}
	status, err := service.Status(ctx)
	if err != nil {
		return Candidate{}, err
	}
	if !status.Available {
		return Candidate{}, ideas.ErrNotConfigured
	}
	if input.ExpectedProvider != status.Provider {
		return Candidate{}, ideas.ErrProviderChanged
	}

	data, err := json.Marshal(struct {
		Name         string `json:"name"`
		Manufacturer string `json:"manufacturer,omitempty"`
		PartNumber   string `json:"part_number,omitempty"`
		Notes        string `json:"notes,omitempty"`
	}{input.Name, input.Manufacturer, input.PartNumber, input.SourceNotes})
	if err != nil {
		return Candidate{}, fmt.Errorf("encode drawing draft input: %w", err)
	}
	var images []ideas.ImageInput
	if len(input.Photo.Data) > 0 {
		images = []ideas.ImageInput{input.Photo}
	}

	request := ideas.StructuredRequest{
		Data:             string(data),
		Images:           images,
		SchemaName:       "component_breadboard_drawing",
		Schema:           responseSchema(),
		OutputTokens:     draftOutputTokens,
		ExpectedProvider: status.Provider,
		WebResearch:      status.WebResearch,
	}
	var published ExistingPart
	if status.WebResearch && !input.IgnoreExisting {
		output, err := service.ask(ctx, request, findOrDraw)
		if err != nil {
			return Candidate{}, err
		}
		published = cleanExisting(output.ExistingPart)
		if published.URL == "" {
			return buildCandidate(input, output, published)
		}
		candidate, err := service.downloadExisting(ctx, input, output, published)
		if err == nil {
			return candidate, nil
		}
		if ctx.Err() != nil {
			return Candidate{}, ctx.Err()
		}
		slog.WarnContext(ctx, "published Fritzing part could not be used, drawing it instead", "error", err)
	}
	way := researchAndDraw
	if !status.WebResearch {
		way = drawOffline
	}
	output, err := service.ask(ctx, request, way)
	if err != nil {
		return Candidate{}, err
	}
	return buildCandidate(input, output, published)
}

func (service drafter) ask(ctx context.Context, request ideas.StructuredRequest, way approach) (draftOutput, error) {
	ctx, cancel := context.WithTimeout(ctx, draftTimeout)
	defer cancel()
	request.Instructions = instructions(way)
	response, err := service.generator.Generate(ctx, request)
	if err != nil {
		return draftOutput{}, err
	}
	return readOutput(response, way == findOrDraw)
}

func (service drafter) downloadExisting(ctx context.Context, input Input, output draftOutput, published ExistingPart) (Candidate, error) {
	file, err := service.downloader.Download(ctx, published.URL, published.FileURL, strings.Join([]string{input.Manufacturer, input.Name, input.PartNumber}, " "))
	if err != nil {
		return Candidate{}, err
	}
	drawing, err := readProposal(file.Contents)
	if err != nil {
		return Candidate{}, err
	}
	if drawing.Title == "" {
		drawing.Title = input.Name
	}
	candidate := Candidate{
		Kind: KindPublished, Drawing: drawing, SizeConfirmed: true,
		Unconfirmed: cleanFindings(output.Unconfirmed), Sources: []Source{},
		ExistingPart: &Source{Title: published.Title, URL: published.URL},
	}
	origin := "Fritzing part from " + published.Title + ": " + published.URL
	if file.URL != published.URL {
		origin += "\nFile: " + file.URL
	}
	candidate.SourceNotes = storedNotes(strings.TrimSpace(input.SourceNotes+"\n\n"+origin), candidate)
	return candidate, nil
}

func normalize(input Input) Input {
	input.Name = strings.TrimSpace(input.Name)
	input.Manufacturer = strings.TrimSpace(input.Manufacturer)
	input.PartNumber = strings.TrimSpace(input.PartNumber)
	input.SourceNotes = strings.TrimSpace(input.SourceNotes)
	input.ExpectedProvider = strings.TrimSpace(input.ExpectedProvider)
	return input
}

func (input Input) validate() error {
	if input.Name == "" || utf8.RuneCountInString(input.Name) > maxFieldRunes ||
		utf8.RuneCountInString(input.Manufacturer) > maxFieldRunes || utf8.RuneCountInString(input.PartNumber) > maxFieldRunes ||
		utf8.RuneCountInString(input.SourceNotes) > maxInputNotesRunes {
		return ErrInvalidInput
	}
	if len(input.Photo.Data) > 4<<20 || (len(input.Photo.Data) > 0 && input.Photo.MediaType != "image/jpeg" && input.Photo.MediaType != "image/png") {
		return ErrInvalidInput
	}
	return nil
}

type draftOutput struct {
	WidthMM       float64      `json:"width_mm"`
	HeightMM      float64      `json:"height_mm"`
	SizeConfirmed bool         `json:"size_confirmed"`
	Artwork       string       `json:"artwork"`
	Pins          []draftPin   `json:"pins"`
	Unconfirmed   []string     `json:"unconfirmed"`
	Sources       []Source     `json:"sources"`
	ExistingPart  ExistingPart `json:"existing_part"`
}

type draftPin struct {
	Name string  `json:"name"`
	X    float64 `json:"x"`
	Y    float64 `json:"y"`
}

func readOutput(response string, mayBePublished bool) (draftOutput, error) {
	var output *draftOutput
	decoder := json.NewDecoder(strings.NewReader(response))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&output) != nil || output == nil || decoder.Decode(&struct{}{}) != io.EOF {
		return draftOutput{}, ErrUnusableDraft
	}
	if mayBePublished && cleanExisting(output.ExistingPart).URL != "" {
		// Nothing is drawn when a published part was found.
		return *output, nil
	}
	if len(output.Pins) == 0 {
		return draftOutput{}, ErrNoPins
	}
	if !validSide(output.WidthMM) || !validSide(output.HeightMM) || len(output.Pins) > maxPins {
		return draftOutput{}, ErrUnusableDraft
	}
	for _, pin := range output.Pins {
		if strings.TrimSpace(pin.Name) == "" || pin.X < 0 || pin.Y < 0 ||
			pin.X > output.WidthMM*unitsPerMM || pin.Y > output.HeightMM*unitsPerMM {
			return draftOutput{}, ErrUnusableDraft
		}
	}
	return *output, nil
}

func validSide(millimetres float64) bool {
	return millimetres >= minSideMM && millimetres <= maxSideMM
}

func buildCandidate(input Input, output draftOutput, unavailable ExistingPart) (Candidate, error) {
	artwork, err := cleanArtwork(output.Artwork)
	if err != nil {
		return Candidate{}, err
	}
	archive, err := buildArchive(input.Name, output, artwork)
	if err != nil {
		return Candidate{}, err
	}
	drawing, err := readProposal(archive)
	if err != nil {
		return Candidate{}, fmt.Errorf("%w: %v", ErrUnusableDraft, err)
	}
	candidate := Candidate{
		Kind: KindDrawn, Drawing: drawing, SizeConfirmed: output.SizeConfirmed,
		Unconfirmed: cleanFindings(output.Unconfirmed), Sources: cleanSources(output.Sources),
	}
	if unavailable.URL != "" {
		candidate.ExistingPart = &Source{Title: unavailable.Title, URL: unavailable.URL}
	}
	candidate.SourceNotes = storedNotes(input.SourceNotes, candidate)
	return candidate, nil
}

func readProposal(archive []byte) (Drawing, error) {
	imported, err := fritzing.ReadArchive(archive)
	if err != nil {
		return Drawing{}, err
	}
	return Drawing{
		Title: imported.Title, Width: imported.Width, Height: imported.Height,
		WidthMM: millimetres(imported.Width), HeightMM: millimetres(imported.Height),
		Pins: imported.Pins, SVG: imported.SVG, Archive: archive,
	}, nil
}

func cleanFindings(findings []string) []string {
	cleaned := []string{}
	for _, finding := range findings {
		finding = shorten(finding)
		if finding != "" && len(cleaned) < maxListedFindings {
			cleaned = append(cleaned, finding)
		}
	}
	return cleaned
}

// cleanSources keeps only web links, because the page turns these into something to click.
func cleanSources(sources []Source) []Source {
	cleaned := []Source{}
	seen := make(map[string]bool)
	for _, source := range sources {
		link, err := url.Parse(strings.TrimSpace(source.URL))
		if err != nil || (link.Scheme != "https" && link.Scheme != "http") || link.Host == "" || link.User != nil ||
			len(link.String()) > 1000 || seen[link.String()] || len(cleaned) == maxListedFindings {
			continue
		}
		seen[link.String()] = true
		title := shorten(source.Title)
		if title == "" {
			title = link.Host
		}
		cleaned = append(cleaned, Source{Title: title, URL: link.String()})
	}
	return cleaned
}

func cleanExisting(part ExistingPart) ExistingPart {
	page := cleanSources([]Source{{Title: part.Title, URL: part.URL}})
	file := cleanSources([]Source{{URL: part.FileURL}})
	if len(page) == 0 {
		page = cleanSources([]Source{{Title: part.Title, URL: part.FileURL}})
	}
	if len(page) == 0 {
		return ExistingPart{}
	}
	cleaned := ExistingPart{Title: page[0].Title, URL: page[0].URL}
	if len(file) == 1 {
		cleaned.FileURL = file[0].URL
	}
	return cleaned
}

func shorten(text string) string {
	runes := []rune(strings.Join(strings.Fields(text), " "))
	return string(runes[:min(len(runes), maxFindingRunes)])
}

// storedNotes is what stays with the drawing: the user's notes, then what the AI used and doubted.
func storedNotes(userNotes string, candidate Candidate) string {
	var lines []string
	if userNotes != "" {
		lines = append(lines, userNotes, "")
	}
	if len(candidate.Unconfirmed) > 0 {
		lines = append(lines, "Not confirmed:")
		for _, finding := range candidate.Unconfirmed {
			lines = append(lines, "- "+finding)
		}
		lines = append(lines, "")
	}
	if len(candidate.Sources) > 0 {
		lines = append(lines, "Sources:")
		for _, source := range candidate.Sources {
			lines = append(lines, "- "+source.Title+": "+source.URL)
		}
	}
	notes := ""
	for _, line := range lines {
		if utf8.RuneCountInString(notes)+utf8.RuneCountInString(line)+1 > maxStoredNotesRunes {
			break
		}
		notes += line + "\n"
	}
	return strings.TrimSpace(notes)
}
