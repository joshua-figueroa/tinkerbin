package web

import (
	"bytes"
	"embed"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

//go:embed all:dist
var embeddedFiles embed.FS

func Handler() http.Handler {
	dist, err := fs.Sub(embeddedFiles, "dist")
	if err != nil {
		return http.HandlerFunc(webUnavailable)
	}
	return handlerFor(dist)
}

func handlerFor(files fs.FS) http.Handler {
	fileServer := http.FileServer(http.FS(files))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestedPath := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if requestedPath != "" && fs.ValidPath(requestedPath) {
			if info, err := fs.Stat(files, requestedPath); err == nil && !info.IsDir() {
				fileServer.ServeHTTP(w, r)
				return
			}
		}
		indexInfo, err := fs.Stat(files, "index.html")
		if err != nil {
			webUnavailable(w, r)
			return
		}
		indexHTML, err := fs.ReadFile(files, "index.html")
		if err != nil {
			webUnavailable(w, r)
			return
		}
		http.ServeContent(w, r, "index.html", indexInfo.ModTime(), bytes.NewReader(indexHTML))
	})
}

func webUnavailable(w http.ResponseWriter, _ *http.Request) {
	http.Error(w, "Web UI not built. Run `make build-web`.", http.StatusServiceUnavailable)
}
