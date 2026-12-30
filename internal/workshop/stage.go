package workshop

import (
	"bufio"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/fritzing"
	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
	"github.com/joshua-figueroa/tinkerbin/internal/projects"
	"modernc.org/sqlite"
)

const (
	kindComponent = 1 + iota
	kindDrawing
	kindProject
	kindPart
	kindGeneration
	kindIdea
)

type Summary struct {
	ExportedAt  time.Time `json:"exported_at"`
	Components  int       `json:"components"`
	Drawings    int       `json:"drawings"`
	Projects    int       `json:"projects"`
	Ideas       int       `json:"ideas"`
	Generations int       `json:"-"`
	Parts       int       `json:"-"`
}

type Stage struct {
	Summary   Summary
	Digest    [32]byte
	db        *sql.DB
	directory string
}

type stageLoader struct {
	*Stage
	tx            *sql.Tx
	hosted        bool
	sequence      uint32
	prefix        uuid.UUID
	historyPrefix uuid.UUID
}

type componentRecord struct {
	ID           uuid.UUID          `json:"id"`
	Name         string             `json:"name"`
	Category     inventory.Category `json:"category"`
	Manufacturer string             `json:"manufacturer"`
	PartNumber   string             `json:"part_number"`
	Quantity     int32              `json:"quantity"`
	Location     string             `json:"location,omitempty"`
	Specs        json.RawMessage    `json:"specs"`
	Notes        string             `json:"notes"`
	CreatedAt    time.Time          `json:"created_at"`
	UpdatedAt    time.Time          `json:"updated_at"`
}
type stockRecord struct {
	Location  string    `json:"location"`
	Quantity  int32     `json:"quantity"`
	CreatedAt time.Time `json:"created_at,omitzero"`
}

type drawingRecord struct {
	ComponentID uuid.UUID      `json:"component_id"`
	Source      string         `json:"source"`
	Title       string         `json:"title"`
	SourceNotes string         `json:"source_notes,omitempty"`
	SVG         []byte         `json:"svg"`
	Width       float64        `json:"width"`
	Height      float64        `json:"height"`
	Pins        []fritzing.Pin `json:"pins"`
	CreatedAt   time.Time      `json:"created_at"`
}
type projectRecord struct {
	ID           uuid.UUID           `json:"id"`
	Title        string              `json:"title"`
	Description  string              `json:"description"`
	Difficulty   projects.Difficulty `json:"difficulty"`
	Status       projects.Status     `json:"status"`
	Notes        string              `json:"notes"`
	Diagram      *string             `json:"diagram"`
	Code         []projects.CodeFile `json:"code"`
	WiringFromAI bool                `json:"wiring_from_ai_draft"`
	CodeFromAI   bool                `json:"code_from_ai_draft"`
	CreatedAt    time.Time           `json:"created_at"`
	UpdatedAt    time.Time           `json:"updated_at"`
}
type partRecord struct {
	ID             uuid.UUID  `json:"id"`
	ComponentID    *uuid.UUID `json:"component_id"`
	Name           string     `json:"name"`
	QuantityNeeded int32      `json:"quantity_needed"`
	QuantityTaken  int32      `json:"quantity_taken"`
	CreatedAt      time.Time  `json:"created_at"`
}

func (s *Stage) Close() {
	if s.db != nil {
		_ = s.db.Close()
	}
	if s.directory != "" {
		_ = os.RemoveAll(s.directory)
	}
}

func Parse(ctx context.Context, source io.Reader, maxBytes, scratchBytes int64, scratch string, hosted bool) (*Stage, error) {
	stage := &Stage{}
	complete := false
	defer func() {
		if !complete {
			stage.Close()
		}
	}()
	location := ":memory:"
	if !hosted {
		directory, err := os.MkdirTemp(scratch, "tinkerbin-restore-")
		if err != nil {
			return nil, fmt.Errorf("create private restore directory: %w", err)
		}
		stage.directory = directory
		location = (&url.URL{Scheme: "file", Path: filepath.Join(directory, "workshop.sqlite")}).String()
	}
	var err error
	stage.db, err = sql.Open("sqlite", location)
	if err != nil {
		return nil, err
	}
	stage.db.SetMaxOpenConns(1)
	_, err = stage.db.ExecContext(ctx, fmt.Sprintf(`pragma journal_mode = OFF; pragma cache_size = -8192;
        pragma temp_store = MEMORY; pragma max_page_count = %d;
        create table records (
            kind integer not null, old_id text not null, new_id text not null,
            parent_index integer, component_id text, data blob, sequence integer not null,
            primary key (kind,old_id)
        ) without rowid;
        create unique index entity_ids on records (old_id) where kind <> %d;
        create unique index owned_parts on records (parent_index,component_id) where kind = %d;
        create index records_order on records (kind,sequence);
        create index records_parent on records (kind,parent_index);
        create table stock_locations (
            record_number integer not null, location text not null, quantity integer not null, created_at text,
            primary key (record_number,location)
        ) without rowid;
        create table names (name text primary key) without rowid;
        create table ghosts (old_id text primary key, new_id text not null) without rowid;`,
		max(1, scratchBytes/4096), kindDrawing, kindPart))
	if err != nil {
		return nil, fmt.Errorf("initialize restore staging: %w", err)
	}
	tx, err := stage.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	prefix, err := uuid.NewRandom()
	if err != nil {
		return nil, err
	}
	historyPrefix, err := uuid.NewRandom()
	if err != nil {
		return nil, err
	}
	loader := stageLoader{Stage: stage, tx: tx, hosted: hosted, prefix: prefix, historyPrefix: historyPrefix}
	digest := sha256.New()
	limited := &io.LimitedReader{R: source, N: maxBytes + 1}
	reader := fileReader{ctx: ctx, reader: bufio.NewReaderSize(io.TeeReader(limited, digest), 64<<10)}
	err = loader.parse(ctx, reader)
	if limited.N == 0 {
		return nil, ErrTooLarge
	}
	if err != nil {
		return nil, atField("file", err)
	}
	if err := loader.references(ctx); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	copy(stage.Digest[:], digest.Sum(nil))
	complete = true
	return stage, nil
}

func (s *stageLoader) parse(ctx context.Context, r fileReader) error {
	var format string
	var version int
	var content bool
	err := r.object(func(key string) error {
		switch key {
		case "format":
			return r.decode(100, &format)
		case "version":
			return r.decode(20, &version)
		case "exported_at":
			return r.decode(100, &s.Summary.ExportedAt)
		case "workshop":
			content = true
			return s.readCollections(ctx, r)
		default:
			return invalid("file", "contains an unknown envelope field")
		}
	})
	if err != nil {
		return err
	}
	if version != 1 {
		return invalid("file version", fmt.Sprintf("%d is unsupported", version))
	}
	_, offset := s.Summary.ExportedAt.Zone()
	if format != Format || !content || !validDate(s.Summary.ExportedAt) || offset != 0 {
		return invalid("file", "is missing its format, workshop or export date")
	}
	if _, err := r.next(); !errors.Is(err, io.EOF) {
		if err != nil {
			return err
		}
		return invalid("file", "contains trailing data")
	}
	return nil
}

func (s *stageLoader) readCollections(ctx context.Context, r fileReader) error {
	seen := 0
	err := r.object(func(key string) error {
		var parse func(int) error
		limit := 0
		switch key {
		case "components":
			parse = func(index int) error { return s.readComponent(ctx, r) }
			limit = 500
		case "drawings":
			parse = func(index int) error { return s.readDrawing(ctx, r) }
			limit = 100
		case "projects":
			parse = func(index int) error { return s.readProject(ctx, r, index) }
			limit = 100
		case "idea_generations":
			parse = func(index int) error { return s.readGeneration(ctx, r) }
			limit = 200
		default:
			return invalid("workshop", "contains an unknown collection")
		}
		seen++
		return r.list('[', ']', func(index int) error {
			if s.hosted && index >= limit {
				return ErrQuota
			}
			return atField(indexField(key, index), parse(index))
		})
	})
	if err != nil {
		return err
	}
	if seen != len(collections) {
		return invalid("workshop", "must contain all four collections")
	}
	return nil
}

func (s *stageLoader) freshID(kind int) uuid.UUID {
	s.sequence++
	id, sequence := s.prefix, s.sequence
	if kind == kindGeneration {
		id, sequence = s.historyPrefix, ^sequence
	}
	binary.BigEndian.PutUint32(id[12:], sequence)
	return id
}

func (s *stageLoader) insert(ctx context.Context, kind int, old uuid.UUID, parent int, component *uuid.UUID, value any) error {
	if old == uuid.Nil {
		return invalid("ID", "is required")
	}
	var data []byte
	if value != nil {
		var err error
		data, err = json.Marshal(value)
		if err != nil {
			return err
		}
	}
	var reference *string
	if component != nil {
		formatted := component.String()
		reference = &formatted
	}
	fresh := s.freshID(kind)
	_, err := s.tx.ExecContext(ctx, "insert into records values (?,?,?,?,?,?,?)", kind, old.String(), fresh.String(), parent, reference, data, s.sequence)
	return stagingError(err)
}

func stagingError(err error) error {
	var sqliteErr *sqlite.Error
	if errors.As(err, &sqliteErr) && sqliteErr.Code()&255 == 19 {
		return invalid("record", "duplicates an ID, inventory name or project component")
	}
	return err
}

func (s *stageLoader) references(ctx context.Context) error {
	var dangling bool
	err := s.tx.QueryRowContext(ctx, `select exists (
        select from_dummy.kind from records from_dummy left join records c on c.kind=? and c.old_id=from_dummy.component_id
        where from_dummy.component_id is not null and c.old_id is null)`, kindComponent).Scan(&dangling)
	if err != nil {
		return err
	}
	if dangling {
		return invalid("drawing or project part", "refers to a component missing from the file")
	}
	return nil
}

func (s *stageLoader) readComponent(ctx context.Context, r fileReader) error {
	var c componentRecord
	var quantity int64
	stockCount, err := s.decodeWithStock(ctx, r, "stock", true, &c, &quantity)
	if err != nil {
		return err
	}
	var specs map[string]any
	if len(c.Specs) > 16<<10 || decodeRecord(c.Specs, &specs) != nil || specs == nil {
		return invalid("specs", "must be a JSON object of at most 16 KiB")
	}
	input := inventory.ComponentInput{Name: c.Name, Category: c.Category, Manufacturer: c.Manufacturer, PartNumber: c.PartNumber, Notes: c.Notes, Specs: specs}
	if input.Validate() != nil || !validDate(c.CreatedAt) || !validDate(c.UpdatedAt) {
		return invalid("component", "has invalid inventory fields or dates")
	}
	if stockCount == -1 {
		if c.Quantity < 0 || c.Quantity > inventory.MaxQuantity || inventory.ValidateLocation(c.Location) != nil {
			return invalid("stock", "has an invalid location or quantity")
		}
		if err := s.stageLocation(ctx, c.Location, c.Quantity, nil); err != nil {
			return err
		}
		stockCount = 1
		quantity = int64(c.Quantity)
	}
	if stockCount == 0 || quantity != int64(c.Quantity) {
		return invalid("stock", "must contain stock locations that add up to the component quantity")
	}
	if _, err := s.tx.ExecContext(ctx, "insert into names values (?)", strings.ToLower(c.Name)); err != nil {
		return stagingError(err)
	}
	s.Summary.Components++
	return s.insert(ctx, kindComponent, c.ID, 0, nil, c)
}

func (s *stageLoader) readDrawing(ctx context.Context, r fileReader) error {
	var d drawingRecord
	if err := r.decode(8<<20, &d); err != nil {
		return err
	}
	if !validText(d.Title, 0, 120) || !validText(d.SourceNotes, 0, 8000) ||
		d.Source != "library" && d.Source != "upload" && d.Source != "generated" || !validDate(d.CreatedAt) ||
		len(d.SVG) < 1 || len(d.SVG) > fritzing.MaxSVGBytes || d.Width <= 0 || d.Width > 8000 || d.Height <= 0 || d.Height > 8000 ||
		len(d.Pins) < 1 || len(d.Pins) > 1000 {
		return invalid("drawing", "has invalid metadata, size, SVG or pins")
	}
	names := make(map[string]bool)
	for _, pin := range d.Pins {
		if !validText(pin.Name, 1, 60) || names[pin.Name] || pin.X < -1000000 || pin.X > 1000000 || pin.Y < -1000000 || pin.Y > 1000000 {
			return invalid("pins", "contain an invalid or duplicate pin")
		}
		names[pin.Name] = true
	}
	if s.hosted {
		if fritzing.ValidatePassiveSVG(d.SVG) != nil {
			return invalid("drawing SVG", "contains unsupported or unsafe markup")
		}
	} else if fritzing.ValidateStoredSVG(d.SVG) != nil {
		return invalid("drawing SVG", "cannot be read as a bounded SVG image")
	}
	s.Summary.Drawings++
	return s.insert(ctx, kindDrawing, d.ComponentID, 0, &d.ComponentID, d)
}

func (s *stageLoader) readProject(ctx context.Context, r fileReader, index int) error {
	fields := make(map[string]json.RawMessage)
	parts := false
	err := r.object(func(key string) error {
		if key == "parts" {
			parts = true
			return r.list('[', ']', func(partIndex int) error {
				if s.hosted && s.Summary.Parts >= 2000 {
					return ErrQuota
				}
				return atField(indexField("parts", partIndex), s.readPart(ctx, r, index))
			})
		}
		limit := 64 << 10
		switch key {
		case "code":
			limit = 7 << 20
		case "diagram":
			limit = 2 << 20
		case "id", "title", "description", "difficulty", "status", "notes", "wiring_from_ai_draft", "code_from_ai_draft", "created_at", "updated_at":
			limit = 128 << 10
		default:
			return invalid("project", "contains an unknown field")
		}
		data, err := r.value(limit)
		if err != nil {
			return err
		}
		fields[key] = data
		return nil
	})
	if err != nil {
		return err
	}
	data, err := json.Marshal(fields)
	if err != nil {
		return invalid("project", "contains invalid fields")
	}
	var project projectRecord
	if err := decodeRecord(data, &project); err != nil {
		return err
	}
	details := projects.DetailsInput{Title: project.Title, Description: project.Description, Difficulty: project.Difficulty, Status: project.Status, Notes: project.Notes}
	if !parts || details.Validate() != nil || !validDate(project.CreatedAt) || !validDate(project.UpdatedAt) || project.Code == nil {
		return invalid("project", "has invalid details, dates, code or parts")
	}
	if project.Diagram != nil {
		raw := []byte(*project.Diagram)
		if err := ValidatePortableDiagram(raw); err != nil {
			return err
		}
	}
	var code projects.CodeInput
	for _, f := range project.Code {
		if f.IsMain && code.MainPath != "" {
			return invalid("code", "contains more than one main file")
		}
		if f.IsMain {
			code.MainPath = f.Path
		}
		code.Files = append(code.Files, projects.CodeFileInput{Path: f.Path, Content: f.Content})
	}
	if code.Validate() != nil {
		return invalid("code", "contains an invalid path, main file or oversized content")
	}
	s.Summary.Projects++
	return s.insert(ctx, kindProject, project.ID, index, nil, project)
}

func (s *stageLoader) readPart(ctx context.Context, r fileReader, projectIndex int) error {
	var p partRecord
	var quantity int64
	sources, err := s.decodeWithStock(ctx, r, "sources", false, &p, &quantity)
	if err != nil {
		return err
	}
	if !validText(p.Name, 1, 120) || !validDate(p.CreatedAt) || p.QuantityNeeded < 1 || p.QuantityNeeded > 100000 ||
		p.QuantityTaken < 0 || p.QuantityTaken > p.QuantityNeeded || p.ComponentID == nil && p.QuantityTaken != 0 {
		return invalid("part", "has an invalid date, name or quantity")
	}
	if sources == -1 && p.QuantityTaken > 0 {
		if err := s.stageLocation(ctx, "", p.QuantityTaken, nil); err != nil {
			return err
		}
		quantity = int64(p.QuantityTaken)
	}
	if quantity != int64(p.QuantityTaken) {
		return invalid("part sources", "do not add up to the quantity held")
	}
	s.Summary.Parts++
	return s.insert(ctx, kindPart, p.ID, projectIndex, p.ComponentID, p)
}

func (s *stageLoader) decodeWithStock(ctx context.Context, r fileReader, stockKey string, available bool, target any, total *int64) (int, error) {
	fields := make(map[string]json.RawMessage)
	count := -1
	err := r.object(func(key string) error {
		if key != stockKey {
			value, err := r.value(128 << 10)
			if err != nil {
				return err
			}
			fields[key] = value
			return nil
		}
		count = 0
		return r.list('[', ']', func(index int) error {
			if index >= 100000 {
				return invalid(stockKey, "has too many stock locations")
			}
			var line stockRecord
			if err := r.decode(4096, &line); err != nil {
				return err
			}
			if (!available && (line.Quantity == 0 || !line.CreatedAt.IsZero())) ||
				line.Quantity < 0 || line.Quantity > 100000 || inventory.ValidateLocation(line.Location) != nil {
				return invalid(stockKey, "has an invalid location or quantity")
			}
			var timestamp *string
			if !line.CreatedAt.IsZero() {
				if !validDate(line.CreatedAt) {
					return invalid(stockKey, "has an invalid date")
				}
				value := line.CreatedAt.Format(time.RFC3339Nano)
				timestamp = &value
			}
			if err := s.stageLocation(ctx, line.Location, line.Quantity, timestamp); err != nil {
				return err
			}
			count++
			*total += int64(line.Quantity)
			return nil
		})
	})
	if err != nil {
		return 0, err
	}
	normalized, err := json.Marshal(fields)
	if err != nil {
		return 0, invalid("stock record", "contains invalid fields")
	}
	return count, decodeRecord(normalized, target)
}

func (s *stageLoader) stageLocation(ctx context.Context, location string, quantity int32, timestamp *string) error {
	_, err := s.tx.ExecContext(ctx, "insert into stock_locations values (?,?,?,?)", s.sequence+1, location, quantity, timestamp)
	return stagingError(err)
}

func (s *stageLoader) readGeneration(ctx context.Context, r fileReader) error {
	var g ideas.Generation
	if err := r.decode(1<<20, &g); err != nil {
		return err
	}
	if !validDate(g.CreatedAt) || g.Ideas == nil || len(g.Ideas) > 3 {
		return invalid("idea generation", "has an invalid date or idea list")
	}
	for _, idea := range g.Ideas {
		id, err := uuid.Parse(idea.ID)
		if err != nil {
			return invalid("idea", "has an invalid ID")
		}
		if err := s.insert(ctx, kindIdea, id, 0, nil, nil); err != nil {
			return err
		}
		for _, part := range idea.OwnedParts {
			if part.ComponentID == uuid.Nil || part.Quantity < 1 || !validText(part.Name, 1, 120) || !part.Category.Valid() {
				return invalid("idea", "has an invalid historical inventory snapshot")
			}
		}
		for _, purchase := range idea.Purchases {
			if purchase.Quantity < 1 || !validText(purchase.Name, 1, 120) {
				return invalid("idea", "has an invalid historical purchase snapshot")
			}
		}
	}
	s.Summary.Ideas += len(g.Ideas)
	s.Summary.Generations++
	return s.insert(ctx, kindGeneration, g.ID, 0, nil, g)
}

func validDate(t time.Time) bool { return !t.IsZero() && t.Year() >= 1 && t.Year() <= 9999 }
func validText(s string, minRunes, maxRunes int) bool {
	n := len([]rune(s))
	return n >= minRunes && n <= maxRunes && !strings.ContainsRune(s, 0)
}

// ValidatePortableDiagram checks the data rules shared by hosted edits and saved copies.
func ValidatePortableDiagram(raw []byte) error {
	if len(projects.ValidateDiagram(raw)) != 0 || decodeRecord(raw, &map[string]any{}) != nil {
		return invalid("diagram", "has invalid wiring data or duplicate fields")
	}
	_, err := mapDiagram(string(raw), nil)
	return err
}
