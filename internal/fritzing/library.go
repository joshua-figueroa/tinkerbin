package fritzing

import (
	"cmp"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"os"
	"path"
	"slices"
	"strings"
	"sync"
	"unicode"
)

// ErrNoLibrary means Fritzing's part library has not been copied to this machine.
var ErrNoLibrary = errors.New("fritzing part library is not set up")

// ErrPartNotFound means the library has no part with that ID.
var ErrPartNotFound = errors.New("fritzing part not found")

const maxSearchResults = 30

// The folders with current parts. "obsolete" holds superseded ones, whose pictures newer parts
// may still use.
var (
	partFolders    = []string{"core", "contrib"}
	pictureFolders = []string{"core", "contrib", "obsolete"}
)

// LibraryPart is one search result. Its ID is only ever looked up, never used as a path.
type LibraryPart struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	PinCount int    `json:"pin_count"`
}

type libraryEntry struct {
	LibraryPart
	// Lower case, for searching.
	title, tags          string
	titleWords, tagWords []string
	// picture is the path of the breadboard drawing.
	picture string
}

// Library is a local copy of https://github.com/fritzing/fritzing-parts. It is read the first time
// it is needed.
type Library struct {
	directory string
	mutex     sync.Mutex
	entries   []libraryEntry
}

// NewLibrary makes a library from a folder. The folder may be missing, now or for good.
func NewLibrary(directory string) *Library {
	return &Library{directory: directory}
}

// Search returns the parts that fit the query best. The query is often a component's own name, such
// as "Breadboard (half size)", so a part need not hold every word: rare words count for more than
// common ones, and only parts that fit at least half as well as the best one are kept.
func (library *Library) Search(query string) ([]LibraryPart, error) {
	entries, err := library.load()
	if err != nil {
		return nil, err
	}
	scores := make([]float64, len(entries))
	words := searchWords(query)
	slices.Sort(words)
	for _, word := range slices.Compact(words) {
		fits := make([]float64, len(entries))
		found := 0
		for index, entry := range entries {
			fits[index] = entry.fit(word)
			if fits[index] > 0 {
				found++
			}
		}
		if found == 0 {
			continue
		}
		rarity := math.Log(1 + float64(len(entries))/float64(found))
		for index, fit := range fits {
			scores[index] += fit * rarity
		}
	}

	type match struct {
		part  LibraryPart
		score float64
	}
	var matches []match
	for index, entry := range entries {
		if scores[index] > 0 {
			matches = append(matches, match{part: entry.LibraryPart, score: scores[index]})
		}
	}
	slices.SortFunc(matches, func(a, b match) int {
		return cmp.Or(
			cmp.Compare(b.score, a.score),
			// A short title is mostly the words that were searched for.
			cmp.Compare(len(a.part.Title), len(b.part.Title)),
			strings.Compare(a.part.ID, b.part.ID),
		)
	})
	results := []LibraryPart{}
	for _, found := range matches[:min(len(matches), maxSearchResults)] {
		if found.score < matches[0].score/2 {
			break
		}
		results = append(results, found.part)
	}
	return results, nil
}

// fit says how well one word of a query suits a part. A title says what a part is, while tags are
// often loose. Words of one or two letters turn up inside too many others to match in part.
func (entry libraryEntry) fit(word string) float64 {
	partial := len(word) > 2
	switch {
	case slices.Contains(entry.titleWords, word):
		return 3
	case partial && strings.Contains(entry.title, word):
		return 2
	case slices.Contains(entry.tagWords, word), partial && strings.Contains(entry.tags, word):
		return 1
	default:
		return 0
	}
}

// searchWords splits text into lower-case words and numbers, without punctuation.
func searchWords(text string) []string {
	return strings.FieldsFunc(strings.ToLower(text), func(letter rune) bool {
		return !unicode.IsLetter(letter) && !unicode.IsNumber(letter)
	})
}

// Drawing reads one part.
func (library *Library) Drawing(id string) (Drawing, error) {
	entries, err := library.load()
	if err != nil {
		return Drawing{}, err
	}
	index := slices.IndexFunc(entries, func(entry libraryEntry) bool { return entry.ID == id })
	if index == -1 {
		return Drawing{}, ErrPartNotFound
	}
	root, err := os.OpenRoot(library.directory)
	if err != nil {
		return Drawing{}, fmt.Errorf("open Fritzing library: %w", err)
	}
	defer func() { _ = root.Close() }()
	contents, err := readFile(root, id, maxPartXMLBytes)
	if err != nil {
		return Drawing{}, err
	}
	part, err := parsePartFile(contents)
	if err != nil {
		return Drawing{}, err
	}
	svg, err := readFile(root, entries[index].picture, MaxSVGBytes)
	if err != nil {
		return Drawing{}, err
	}
	return readDrawing(part, svg)
}

// findPicture returns the path of a part's breadboard drawing, or nothing if the library lacks it.
func findPicture(root *os.Root, partFolder, picture string) string {
	if picture == "" {
		return ""
	}
	for _, folder := range append([]string{partFolder}, pictureFolders...) {
		name := path.Join("svg", folder, picture)
		if info, err := root.Stat(name); err == nil && info.Mode().IsRegular() {
			return name
		}
	}
	return ""
}

// readFile reads a file inside the library. os.Root refuses a path that leads out of it, which a
// part file could otherwise name.
func readFile(root *os.Root, name string, limit int64) ([]byte, error) {
	file, err := root.Open(name)
	if err != nil {
		return nil, fmt.Errorf("open Fritzing library file: %w", err)
	}
	defer func() { _ = file.Close() }()
	contents, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil {
		return nil, fmt.Errorf("read Fritzing library file: %w", err)
	}
	if int64(len(contents)) > limit {
		return nil, invalid("%s is too large", path.Base(name))
	}
	return contents, nil
}

// load reads every part's title, tags and pins once. The pictures wait until one is asked for. A
// missing folder is checked again next time, so the library can be added while the server runs.
func (library *Library) load() ([]libraryEntry, error) {
	library.mutex.Lock()
	defer library.mutex.Unlock()
	if library.entries != nil {
		return library.entries, nil
	}
	if library.directory == "" {
		return nil, ErrNoLibrary
	}
	root, err := os.OpenRoot(library.directory)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, ErrNoLibrary
	}
	if err != nil {
		return nil, fmt.Errorf("open Fritzing library: %w", err)
	}
	defer func() { _ = root.Close() }()

	var entries []libraryEntry
	for _, folder := range partFolders {
		files, err := fs.ReadDir(root.FS(), folder)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("list Fritzing library: %w", err)
		}
		for _, file := range files {
			if path.Ext(file.Name()) != ".fzp" {
				continue
			}
			id := path.Join(folder, file.Name())
			contents, err := readFile(root, id, maxPartXMLBytes)
			if err != nil {
				continue
			}
			part, err := parsePartFile(contents)
			// Parts that could never be drawn would only clutter the results.
			if err != nil || part.Title == "" || len(part.Connectors) == 0 || len(part.Connectors) > maxPins {
				continue
			}
			picture := findPicture(root, folder, part.Image.Path)
			if picture == "" {
				continue
			}
			tags := strings.Join(part.Tags, " ")
			entries = append(entries, libraryEntry{
				LibraryPart: LibraryPart{ID: id, Title: part.Title, PinCount: len(part.Connectors)},
				title:       strings.ToLower(part.Title),
				tags:        strings.ToLower(tags),
				titleWords:  searchWords(part.Title),
				tagWords:    searchWords(tags),
				picture:     picture,
			})
		}
	}
	if len(entries) == 0 {
		return nil, ErrNoLibrary
	}
	library.entries = entries
	return entries, nil
}
