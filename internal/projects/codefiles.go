package projects

import (
	"fmt"
	"strings"
	"unicode/utf8"
)

// CodeFile is one file of a project's code folder. Path uses "/" between folders.
type CodeFile struct {
	Path    string `json:"path"`
	Content string `json:"content"`
	IsMain  bool   `json:"is_main"`
}

type CodeFileInput struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

const (
	maxCodeFiles        = 50
	maxCodeTotalBytes   = 1 << 20
	maxCodePathSegments = 4
	maxDraftCodeFiles   = 10
)

const codePathRule = "must be 1 to 4 names joined by \"/\", each 1 to 64 letters, digits, dots, dashes or underscores, starting with a letter or digit"

// validateCodeFiles writes problems into fields, keyed "files", "files[i].path",
// "files[i].content" and "main_path".
func validateCodeFiles(fields map[string]string, files []CodeFileInput, mainPath string) {
	if len(files) > maxCodeFiles {
		fields["files"] = fmt.Sprintf("must have at most %d files", maxCodeFiles)
		return
	}
	// Compared in lower case, because the folder is unpacked on file systems that ignore case.
	filePaths := make(map[string]bool, len(files))
	folderPaths := make(map[string]bool)
	totalBytes := 0
	hasTopLevelFile, mainIsListed := false, false
	for index, file := range files {
		pathField := fmt.Sprintf("files[%d].path", index)
		contentField := fmt.Sprintf("files[%d].content", index)
		totalBytes += len(file.Content)
		if len(file.Content) > maxCodeBytes {
			fields[contentField] = "must be at most 200 KiB"
		}
		if !utf8.ValidString(file.Content) || strings.ContainsRune(file.Content, 0) {
			fields[contentField] = "must be plain text"
		}
		segments := strings.Split(file.Path, "/")
		if !validCodePathSegments(segments) {
			fields[pathField] = codePathRule
			continue
		}
		lowerPath := strings.ToLower(file.Path)
		switch {
		case filePaths[lowerPath]:
			fields[pathField] = "is already used by another file"
		case folderPaths[lowerPath]:
			fields[pathField] = "is already used by a folder"
		}
		for depth := 1; depth < len(segments); depth++ {
			folder := strings.ToLower(strings.Join(segments[:depth], "/"))
			if filePaths[folder] {
				fields[pathField] = "is inside a folder that has the name of a file"
			}
			folderPaths[folder] = true
		}
		filePaths[lowerPath] = true
		if len(segments) == 1 {
			hasTopLevelFile = true
			mainIsListed = mainIsListed || file.Path == mainPath
		}
	}
	if totalBytes > maxCodeTotalBytes {
		fields["files"] = "must be at most 1 MiB in total"
	}
	switch {
	case hasTopLevelFile && mainPath == "":
		fields["main_path"] = "is required when a file is at the top level"
	case mainPath != "" && !mainIsListed:
		fields["main_path"] = "must be one of the files at the top level"
	}
}

func validCodePathSegments(segments []string) bool {
	if len(segments) > maxCodePathSegments {
		return false
	}
	for _, segment := range segments {
		if !codeFilenamePattern.MatchString(segment) {
			return false
		}
	}
	return true
}
