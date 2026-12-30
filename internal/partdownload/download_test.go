package partdownload

import (
	"archive/zip"
	"bytes"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/fritzing"
)

func partFile(t *testing.T, title string) string {
	t.Helper()
	var buffer bytes.Buffer
	archive := zip.NewWriter(&buffer)
	for name, contents := range map[string]string{
		"part.a.fzp":           `<module><title>` + title + `</title><views><breadboardView><layers image="breadboard/a.svg"/></breadboardView></views><connectors><connector id="c0" name="GND"><views><breadboardView><p svgId="p0"/></breadboardView></views></connector></connectors></module>`,
		"svg.breadboard.a.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="1in" height="1in" viewBox="0 0 96 96"><circle id="p0" cx="5" cy="5" r="2"/></svg>`,
	} {
		entry, err := archive.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := entry.Write([]byte(contents)); err != nil {
			t.Fatal(err)
		}
	}
	if err := archive.Close(); err != nil {
		t.Fatal(err)
	}
	return buffer.String()
}

func TestDownload(t *testing.T) {
	pages := map[string]string{
		"/direct.fzpz":           partFile(t, "Direct"),
		"/files/other.fzpz":      partFile(t, "Other"),
		"/files/touch-v2.fzpz":   partFile(t, "Touch"),
		"/thread":                `<a href="/files/other.fzpz">a</a> <a class="attachment" href="files/touch-v2.fzpz?dl=1&amp;x=2">b</a>`,
		"/broken-thread":         `<a href="/files/broken.fzpz">a</a><a href="/files/other.fzpz">b</a>`,
		"/files/broken.fzpz":     "not a zip",
		"/no-files":              `<p>Coming soon</p>`,
		"/insecure-link":         `<a href="http://example.com/a.fzpz">a</a>`,
		"/files/enormous.fzpz":   strings.Repeat("x", fritzing.MaxArchiveBytes+1),
		"/o/r/raw/main/hub.fzpz": partFile(t, "Hub"),
	}
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/to-http" {
			http.Redirect(w, r, "http://"+r.Host+"/direct.fzpz", http.StatusFound)
			return
		}
		body, found := pages[r.URL.Path]
		if !found {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(body))
	}))
	defer server.Close()
	downloader := &Downloader{client: server.Client()}

	cases := []struct{ name, page, file, want string }{
		{"the file itself", "/thread", "/direct.fzpz", "Direct"},
		{"the best named file on the page", "/thread", "", "Touch"},
		{"the page when the file link is wrong", "/thread", "/gone.fzpz", "Touch"},
		{"a page address that is the file", "/direct.fzpz", "", "Direct"},
		{"the next file when one is broken", "/broken-thread", "", "Other"},
		{"no file on the page", "/no-files", "", ""},
		{"no page", "/gone", "", ""},
		{"an insecure link", "/insecure-link", "", ""},
		{"an insecure redirect", "/to-http", "", ""},
		{"an enormous file", "/files/enormous.fzpz", "", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fileURL := ""
			if tc.file != "" {
				fileURL = server.URL + tc.file
			}
			file, err := downloader.Download(t.Context(), server.URL+tc.page, fileURL, "Touch Sensor")
			if tc.want == "" {
				if !errors.Is(err, ErrNotFound) {
					t.Errorf("got %v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if part, err := fritzing.ReadArchive(file.Contents); err != nil || part.Title != tc.want {
				t.Errorf("got %q from %s (%v), want %q", part.Title, file.URL, err, tc.want)
			}
		})
	}
}

func TestDownload_RefusesTheLocalNetwork(t *testing.T) {
	reached := false
	server := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { reached = true }))
	defer server.Close()
	_, err := New().Download(t.Context(), server.URL, server.URL+"/a.fzpz", "")
	if !errors.Is(err, errAddressRefused) || reached {
		t.Errorf("got %v, reached %v", err, reached)
	}
}

func TestIsPublic(t *testing.T) {
	for address, want := range map[string]bool{
		"93.184.216.34": true, "2606:4700::1111": true,
		"127.0.0.1": false, "10.0.0.1": false, "192.168.1.1": false, "172.16.0.1": false, "169.254.169.254": false,
		"100.64.0.1": false, "0.0.0.0": false, "::1": false, "fe80::1": false, "fd00::1": false,
		"::ffff:192.168.1.1": false, "64:ff9b::c0a8:101": false,
	} {
		if got := isPublic(netip.MustParseAddr(address)); got != want {
			t.Errorf("%s: %v", address, got)
		}
	}
}
