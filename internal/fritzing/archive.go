package fritzing

import (
	"archive/zip"
	"bytes"
	"io"
	"path"
	"strings"
)

const (
	// MaxArchiveBytes is the largest .fzpz file accepted.
	MaxArchiveBytes   = 8 << 20
	maxArchiveEntries = 64
)

// ReadArchive reads a .fzpz file: a zip holding one part and its pictures. Nothing is written to
// disk, and only the part and its breadboard picture are unpacked.
func ReadArchive(contents []byte) (Drawing, error) {
	if len(contents) > MaxArchiveBytes {
		return Drawing{}, invalid("the file is larger than 8 MB")
	}
	archive, err := zip.NewReader(bytes.NewReader(contents), int64(len(contents)))
	if err != nil {
		return Drawing{}, invalid("the file is not a .fzpz part")
	}
	if len(archive.File) > maxArchiveEntries {
		return Drawing{}, invalid("the file holds too many files to be one part")
	}
	var partEntry *zip.File
	for _, entry := range archive.File {
		if !strings.EqualFold(path.Ext(entry.Name), ".fzp") {
			continue
		}
		if partEntry != nil {
			return Drawing{}, invalid("the file holds more than one part")
		}
		partEntry = entry
	}
	if partEntry == nil {
		return Drawing{}, invalid("the file has no .fzp part in it")
	}
	partXML, err := readEntry(partEntry, maxPartXMLBytes)
	if err != nil {
		return Drawing{}, err
	}
	part, err := parsePartFile(partXML)
	if err != nil {
		return Drawing{}, err
	}
	// The part names "breadboard/name.svg". The zip flattens that to "svg.breadboard.name.svg".
	pictureName := "svg." + strings.ReplaceAll(part.Image.Path, "/", ".")
	for _, entry := range archive.File {
		if part.Image.Path == "" || !strings.EqualFold(path.Base(entry.Name), pictureName) {
			continue
		}
		svg, err := readEntry(entry, MaxSVGBytes)
		if err != nil {
			return Drawing{}, err
		}
		return readDrawing(part, svg)
	}
	return Drawing{}, invalid("it has no breadboard drawing")
}

// readEntry unpacks one file. The limit is on what comes out, because the size a zip claims for
// itself can't be trusted.
func readEntry(entry *zip.File, limit int64) ([]byte, error) {
	reader, err := entry.Open()
	if err != nil {
		return nil, invalid("the file is damaged")
	}
	defer func() { _ = reader.Close() }()
	contents, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if err != nil {
		return nil, invalid("the file is damaged")
	}
	if int64(len(contents)) > limit {
		return nil, invalid("%s is too large", path.Base(entry.Name))
	}
	return contents, nil
}
