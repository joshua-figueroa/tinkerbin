package projects

import (
	"strings"
	"testing"
)

func TestValidateCodeFiles(t *testing.T) {
	file := func(path string) CodeFileInput { return CodeFileInput{Path: path, Content: "x"} }
	manyFiles := make([]CodeFileInput, 51)
	for index := range manyFiles {
		manyFiles[index] = file("f" + strings.Repeat("a", index) + ".h")
	}
	fiveBigFiles := make([]CodeFileInput, 6)
	for index := range fiveBigFiles {
		fiveBigFiles[index] = CodeFileInput{Path: string(rune('a'+index)) + ".h", Content: strings.Repeat("x", 204800)}
	}
	for _, testCase := range []struct {
		name      string
		files     []CodeFileInput
		mainPath  string
		badFields []string
	}{
		{"no files", nil, "", nil},
		{"one main file", []CodeFileInput{file("sketch.ino")}, "sketch.ino", nil},
		{"four segments", []CodeFileInput{file("sketch.ino"), file("src/a/b/c.h")}, "sketch.ino", nil},
		{"only nested files", []CodeFileInput{file("src/a.h")}, "", nil},
		{"file at the size limit", []CodeFileInput{{Path: "a.h", Content: strings.Repeat("x", 204800)}}, "a.h", nil},
		{"five files at the size limit", fiveBigFiles[:5], "a.h", nil},
		{"fifty files", manyFiles[:50], "f.h", nil},

		{"empty path", []CodeFileInput{file("")}, "", []string{"files[0].path"}},
		{"five segments", []CodeFileInput{file("a/b/c/d/e.h")}, "", []string{"files[0].path"}},
		{"parent folder", []CodeFileInput{file("../x")}, "", []string{"files[0].path"}},
		{"leading slash", []CodeFileInput{file("/x")}, "", []string{"files[0].path"}},
		{"empty segment", []CodeFileInput{file("a//b")}, "", []string{"files[0].path"}},
		{"backslash", []CodeFileInput{file(`a\b`)}, "", []string{"files[0].path"}},
		{"hidden file", []CodeFileInput{file(".hidden")}, "", []string{"files[0].path"}},
		{"long segment", []CodeFileInput{file(strings.Repeat("a", 65))}, "", []string{"files[0].path"}},
		{"same path in another case", []CodeFileInput{file("config.h"), file("Config.h")}, "config.h", []string{"files[1].path"}},
		{"file and folder", []CodeFileInput{file("main.ino"), file("lib"), file("lib/a.h")}, "main.ino", []string{"files[2].path"}},
		{"file and folder in another case", []CodeFileInput{file("main.ino"), file("lib"), file("Lib/a.h")}, "main.ino", []string{"files[2].path"}},
		{"folder then file", []CodeFileInput{file("main.ino"), file("lib/a.h"), file("LIB")}, "main.ino", []string{"files[2].path"}},
		{"oversized content", []CodeFileInput{{Path: "a.h", Content: strings.Repeat("x", 204801)}}, "a.h", []string{"files[0].content"}},
		{"null character", []CodeFileInput{{Path: "a.h", Content: "a\x00b"}}, "a.h", []string{"files[0].content"}},
		{"invalid UTF-8", []CodeFileInput{{Path: "a.h", Content: "a\xffb"}}, "a.h", []string{"files[0].content"}},
		{"too many files", manyFiles, "f.h", []string{"files"}},
		{"too much in total", fiveBigFiles, "a.h", []string{"files"}},
		{"main file not listed", []CodeFileInput{file("a.ino")}, "b.ino", []string{"main_path"}},
		{"nested main file", []CodeFileInput{file("a.ino"), file("src/b.ino")}, "src/b.ino", []string{"main_path"}},
		{"missing main file", []CodeFileInput{file("a.ino")}, "", []string{"main_path"}},
		{"main file without files", nil, "a.ino", []string{"main_path"}},
		{"main file in another case", []CodeFileInput{file("a.ino")}, "A.ino", []string{"main_path"}},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			fields := make(map[string]string)
			validateCodeFiles(fields, testCase.files, testCase.mainPath)
			assertFields(t, validationResult(fields), testCase.badFields)
		})
	}
}
