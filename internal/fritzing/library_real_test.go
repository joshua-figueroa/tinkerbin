package fritzing

import (
	"errors"
	"os"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

// TestRealLibrary reads every part of Fritzing's own library, when `make fritzing-parts` has
// copied it here. It is skipped otherwise, because the artwork is not part of this repository.
func TestRealLibrary(t *testing.T) {
	const directory = "../../data/fritzing-parts"
	if _, err := os.Stat(directory); err != nil {
		t.Skip("the Fritzing library is not on this machine")
	}
	library := NewLibrary(directory)
	entries, err := library.load()
	if err != nil {
		t.Fatalf("load() error = %v", err)
	}
	var usable atomic.Int64
	var workers sync.WaitGroup
	next := make(chan libraryEntry)
	for range min(runtime.GOMAXPROCS(0), 4) {
		workers.Go(func() {
			for entry := range next {
				if checkRealPart(t, library, entry) {
					usable.Add(1)
				}
			}
		})
	}
	for _, entry := range entries {
		next <- entry
	}
	close(next)
	workers.Wait()
	t.Logf("%d of %d parts can be drawn", usable.Load(), len(entries))
	if usable.Load()*100 < int64(len(entries))*99 {
		t.Errorf("only %d of %d parts can be drawn", usable.Load(), len(entries))
	}
}

func checkRealPart(t *testing.T, library *Library, entry libraryEntry) bool {
	drawing, err := library.Drawing(entry.ID)
	if err != nil {
		if !errors.Is(err, ErrInvalidPart) {
			t.Errorf("%s: %v", entry.ID, err)
		}
		return false
	}
	names := map[string]bool{}
	for _, pin := range drawing.Pins {
		if pin.Name == "" || strings.ContainsAny(pin.Name, ":,") || names[pin.Name] {
			t.Errorf("%s: pin name %q is empty, repeated or unusable", entry.ID, pin.Name)
		}
		names[pin.Name] = true
	}
	return true
}
