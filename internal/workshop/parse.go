package workshop

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"reflect"
	"strings"
	"unicode/utf8"
)

type InvalidFile struct{ Field, Problem string }

func (e *InvalidFile) Error() string      { return e.Field + " " + e.Problem }
func invalid(field, problem string) error { return &InvalidFile{field, problem} }

type fileReader struct {
	reader *bufio.Reader
	ctx    context.Context
}

func (r fileReader) next() (byte, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	for {
		b, err := r.reader.ReadByte()
		if err != nil {
			return 0, err
		}
		if !strings.ContainsRune(" \r\n\t", rune(b)) {
			return b, nil
		}
	}
}

func (r fileReader) require(want byte) error {
	b, err := r.next()
	if err != nil {
		return err
	}
	if b != want {
		return invalid("file", "has invalid JSON syntax")
	}
	return nil
}

func (r fileReader) list(open, close byte, each func(int) error) error {
	if err := r.require(open); err != nil {
		return err
	}
	b, err := r.next()
	if err != nil {
		return err
	}
	if b == close {
		return nil
	}
	if err := r.reader.UnreadByte(); err != nil {
		return err
	}
	for index := 0; ; index++ {
		if err := each(index); err != nil {
			return err
		}
		b, err := r.next()
		if err != nil {
			return err
		}
		if b == close {
			return nil
		}
		if b != ',' {
			return invalid("file", "has invalid JSON syntax")
		}
	}
}

func (r fileReader) object(each func(string) error) error {
	seen := make(map[string]bool)
	return r.list('{', '}', func(_ int) error {
		var key string
		if err := r.decode(256, &key); err != nil {
			return err
		}
		if seen[key] || len(seen) >= 32 {
			return invalid("file", "contains a duplicate field or too many fields")
		}
		seen[key] = true
		if err := r.require(':'); err != nil {
			return err
		}
		return each(key)
	})
}

func (r fileReader) decode(maxBytes int, target any) error {
	raw, err := r.value(maxBytes)
	if err != nil {
		return err
	}
	if err := decodeRecord(raw, target); err != nil {
		return err
	}
	return nil
}

// value frames one JSON value with a hard allocation and nesting ceiling.
func (r fileReader) value(maxBytes int) ([]byte, error) {
	first, err := r.next()
	if err != nil {
		return nil, err
	}
	value := []byte{first}
	quoted := first == '"'
	var escaped bool
	depth := 0
	if first == '{' || first == '[' {
		depth = 1
	}
	scalar := !quoted && depth == 0
	for {
		if len(value) > maxBytes || depth > 64 {
			return nil, invalid("file", "contains an oversized or deeply nested value")
		}
		if len(value)&4095 == 0 {
			if err := r.ctx.Err(); err != nil {
				return nil, err
			}
		}
		if !scalar && depth == 0 && !quoted {
			return value, nil
		}
		b, err := r.reader.ReadByte()
		if errors.Is(err, io.EOF) && scalar {
			return value, nil
		}
		if err != nil {
			return nil, err
		}
		if scalar && strings.ContainsRune(",]}:\r\n\t ", rune(b)) {
			if err := r.reader.UnreadByte(); err != nil {
				return nil, err
			}
			return value, nil
		}
		value = append(value, b)
		if quoted {
			switch {
			case escaped:
				escaped = false
			case b == '\\':
				escaped = true
			case b == '"':
				quoted = false
			}
			continue
		}
		switch b {
		case '"':
			quoted = true
		case '[', '{':
			depth++
		case ']', '}':
			depth--
		}
	}
}

func decodeRecord(raw []byte, target any) error {
	if !utf8.Valid(raw) || !json.Valid(raw) {
		return invalid("file", "contains invalid UTF-8 or JSON")
	}
	syntax := json.NewDecoder(bytes.NewReader(raw))
	syntax.UseNumber()
	if err := uniqueJSON(syntax, 0); err != nil {
		return err
	}
	if err := validateRecordFieldNames(raw, reflect.TypeOf(target)); err != nil {
		return err
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	decoder.UseNumber()
	if err := decoder.Decode(target); err != nil {
		return invalid("record", "contains an unknown field or the wrong value type")
	}
	return nil
}

// Decode rejects unknown fields, but encoding/json also accepts case-folded field names.
func validateRecordFieldNames(raw []byte, typ reflect.Type) error {
	for typ.Kind() == reflect.Pointer {
		typ = typ.Elem()
	}
	if typ == reflect.TypeFor[json.RawMessage]() || reflect.PointerTo(typ).Implements(reflect.TypeFor[json.Unmarshaler]()) {
		return nil
	}
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 {
		return nil
	}
	switch {
	case typ.Kind() == reflect.Struct && raw[0] == '{':
		var object map[string]json.RawMessage
		if err := json.Unmarshal(raw, &object); err != nil {
			return invalid("record", "contains invalid JSON")
		}
		fields := make(map[string]reflect.Type)
		recordFieldTypes(typ, fields)
		for key, value := range object {
			child, known := fields[key]
			if !known {
				return invalid("record", "contains an unknown field")
			}
			if err := validateRecordFieldNames(value, child); err != nil {
				return err
			}
		}
	case typ.Kind() == reflect.Slice && raw[0] == '[':
		var list []json.RawMessage
		if err := json.Unmarshal(raw, &list); err != nil {
			return invalid("record", "contains an invalid list")
		}
		for _, value := range list {
			if err := validateRecordFieldNames(value, typ.Elem()); err != nil {
				return err
			}
		}
	}
	return nil
}

func recordFieldTypes(typ reflect.Type, fields map[string]reflect.Type) {
	for _, field := range reflect.VisibleFields(typ) {
		if !field.IsExported() || field.Anonymous {
			continue
		}
		name, _, _ := strings.Cut(field.Tag.Get("json"), ",")
		if name == "-" {
			continue
		}
		if name == "" {
			name = field.Name
		}
		fields[name] = field.Type
	}
}

func uniqueJSON(decoder *json.Decoder, depth int) error {
	if depth > 64 {
		return invalid("file", "contains a deeply nested value")
	}
	token, err := decoder.Token()
	if err != nil {
		return invalid("file", "contains invalid JSON")
	}
	switch token {
	case json.Delim('{'):
		fields := make(map[string]bool)
		for decoder.More() {
			token, err := decoder.Token()
			field, ok := token.(string)
			if err != nil || !ok || fields[field] || len(fields) >= 4096 {
				return invalid("record", "contains duplicate fields or too many object keys")
			}
			fields[field] = true
			if err := uniqueJSON(decoder, depth+1); err != nil {
				return err
			}
		}
	case json.Delim('['):
		for decoder.More() {
			if err := uniqueJSON(decoder, depth+1); err != nil {
				return err
			}
		}
	default:
		if value, ok := token.(string); ok && strings.ContainsRune(value, 0) {
			return invalid("record", "contains a null character")
		}
		return nil
	}
	if _, err := decoder.Token(); err != nil {
		return invalid("file", "contains invalid JSON")
	}
	return nil
}

func atField(field string, err error) error {
	var validation *InvalidFile
	if errors.As(err, &validation) {
		if field == "file" {
			return err
		}
		return invalid(field+"."+validation.Field, validation.Problem)
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return invalid(field, "ended before the record was complete")
	}
	return err
}

func indexField(collection string, index int) string { return fmt.Sprintf("%s[%d]", collection, index) }
