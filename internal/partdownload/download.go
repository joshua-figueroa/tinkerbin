// Package partdownload fetches a Fritzing part that someone has published on the web. The links
// come from an AI that has been reading web pages, so none of them is trusted.
package partdownload

import (
	"context"
	"errors"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/joshua-figueroa/tinkerbin/internal/fritzing"
)

const (
	downloadTimeout = 45 * time.Second
	maxRedirects    = 5
	maxFilesTried   = 5
)

var (
	ErrNotFound = errors.New("no usable Fritzing part file at that address")

	errAddressRefused = errors.New("address is not on the public internet")

	linkedFile = regexp.MustCompile(`(?i)href\s*=\s*["']([^"'<>]+\.fzpz(?:\?[^"'<>]*)?)["']`)
	nameWord   = regexp.MustCompile(`[a-z0-9]{2,}`)
)

// File is a part file that has been read successfully.
type File struct {
	URL      string
	Contents []byte
}

type Downloader struct{ client *http.Client }

func New() *Downloader {
	dialer := &net.Dialer{Timeout: 10 * time.Second, Control: refusePrivateAddresses}
	return &Downloader{client: &http.Client{
		// No proxy: it would make the connection itself, past the address check.
		Transport: &http.Transport{DialContext: dialer.DialContext, TLSHandshakeTimeout: 10 * time.Second, ForceAttemptHTTP2: true},
	}}
}

// Download gets the part at fileURL or, failing that, one linked from pageURL. Where the page
// links to several, those named most like partName are tried first.
func (downloader *Downloader) Download(ctx context.Context, pageURL, fileURL, partName string) (File, error) {
	ctx, cancel := context.WithTimeout(ctx, downloadTimeout)
	defer cancel()

	if fileURL != "" {
		if file, _, err := downloader.fetch(ctx, fileURL); err == nil && isPart(file) {
			return file, nil
		}
	}
	page, finalURL, err := downloader.fetch(ctx, pageURL)
	if err != nil {
		return File{}, fmt.Errorf("%w: %w", ErrNotFound, err)
	}
	if isPart(page) {
		return page, nil
	}
	for _, link := range partLinks(page.Contents, finalURL, partName) {
		if file, _, err := downloader.fetch(ctx, link); err == nil && isPart(file) {
			return file, nil
		}
	}
	return File{}, ErrNotFound
}

func isPart(file File) bool {
	_, err := fritzing.ReadArchive(file.Contents)
	return err == nil
}

func (downloader *Downloader) fetch(ctx context.Context, address string) (File, *url.URL, error) {
	target, err := url.Parse(address)
	if err != nil || !allowed(target) {
		return File{}, nil, errAddressRefused
	}
	// GitHub's page about a file differs from the file only in this part of the address.
	if target.Host == "github.com" && strings.EqualFold(path.Ext(target.Path), ".fzpz") {
		target.Path = strings.Replace(target.Path, "/blob/", "/raw/", 1)
		target.RawPath = ""
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
	if err != nil {
		return File{}, nil, fmt.Errorf("build request: %w", err)
	}
	request.Header.Set("User-Agent", "fritzing-part-download/1.0")

	client := *downloader.client
	client.CheckRedirect = func(next *http.Request, previous []*http.Request) error {
		if len(previous) > maxRedirects || !allowed(next.URL) {
			return errAddressRefused
		}
		return nil
	}
	response, err := client.Do(request)
	if err != nil {
		return File{}, nil, fmt.Errorf("fetch: %w", err)
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return File{}, nil, fmt.Errorf("fetch: HTTP status %d", response.StatusCode)
	}
	contents, err := io.ReadAll(io.LimitReader(response.Body, fritzing.MaxArchiveBytes+1))
	if err != nil {
		return File{}, nil, fmt.Errorf("read: %w", err)
	}
	if len(contents) > fritzing.MaxArchiveBytes {
		return File{}, nil, errors.New("file is too large")
	}
	return File{URL: target.String(), Contents: contents}, response.Request.URL, nil
}

func allowed(target *url.URL) bool {
	return target.Scheme == "https" && target.Host != "" && target.User == nil
}

func partLinks(page []byte, base *url.URL, partName string) []string {
	var links []string
	for _, match := range linkedFile.FindAllSubmatch(page, -1) {
		link, err := base.Parse(html.UnescapeString(string(match[1])))
		if err == nil && allowed(link) && !slices.Contains(links, link.String()) {
			links = append(links, link.String())
		}
	}
	words := nameWord.FindAllString(strings.ToLower(partName), -1)
	likeness := func(link string) int {
		name, count := strings.ToLower(path.Base(link)), 0
		for _, word := range words {
			if strings.Contains(name, word) {
				count++
			}
		}
		return count
	}
	slices.SortStableFunc(links, func(a, b string) int { return likeness(b) - likeness(a) })
	return links[:min(len(links), maxFilesTried)]
}

// refusePrivateAddresses runs after the name is resolved, so a public name that points at the home
// network is refused too.
func refusePrivateAddresses(_, address string, _ syscall.RawConn) error {
	target, err := netip.ParseAddrPort(address)
	if err != nil || !isPublic(target.Addr()) {
		return errAddressRefused
	}
	return nil
}

var reservedRanges = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("240.0.0.0/4"),
	// These carry an IPv4 address inside, which could be a private one.
	netip.MustParsePrefix("64:ff9b::/96"),
	netip.MustParsePrefix("64:ff9b:1::/48"),
	netip.MustParsePrefix("2002::/16"),
	netip.MustParsePrefix("2001::/32"),
}

func isPublic(address netip.Addr) bool {
	address = address.Unmap()
	if !address.IsGlobalUnicast() || address.IsPrivate() {
		return false
	}
	return !slices.ContainsFunc(reservedRanges, func(reserved netip.Prefix) bool { return reserved.Contains(address) })
}
