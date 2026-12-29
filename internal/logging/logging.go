// Package logging builds the server's structured logger.
package logging

import (
	"context"
	"io"
	"log/slog"

	"github.com/joshua-figueroa/tinkerbin/internal/buildinfo"
)

type Format string

const (
	FormatJSON Format = "json"
	FormatText Format = "text"
)

// New returns a logger that adds the request ID to every line logged with a request's context.
// Only JSON lines carry the service and version, which would clutter a terminal.
func New(output io.Writer, format Format, level slog.Level) *slog.Logger {
	options := &slog.HandlerOptions{Level: level}
	if format == FormatText {
		options.ReplaceAttr = shortenTime
		return slog.New(requestIDHandler{slog.NewTextHandler(output, options)})
	}
	return slog.New(requestIDHandler{slog.NewJSONHandler(output, options)}).With(
		"service", "tinkerbin",
		"version", buildinfo.Version,
	)
}

func shortenTime(groups []string, attribute slog.Attr) slog.Attr {
	if len(groups) == 0 && attribute.Key == slog.TimeKey {
		return slog.String(slog.TimeKey, attribute.Value.Time().Format("15:04:05.000"))
	}
	return attribute
}

type requestIDKey struct{}

func WithRequestID(ctx context.Context, requestID string) context.Context {
	return context.WithValue(ctx, requestIDKey{}, requestID)
}

type requestIDHandler struct{ slog.Handler }

func (handler requestIDHandler) Handle(ctx context.Context, record slog.Record) error {
	if requestID, ok := ctx.Value(requestIDKey{}).(string); ok {
		record.AddAttrs(slog.String("request_id", requestID))
	}
	return handler.Handler.Handle(ctx, record)
}

// WithAttrs and WithGroup rewrap, or loggers made with With would lose the request ID.
func (handler requestIDHandler) WithAttrs(attributes []slog.Attr) slog.Handler {
	return requestIDHandler{handler.Handler.WithAttrs(attributes)}
}

func (handler requestIDHandler) WithGroup(name string) slog.Handler {
	return requestIDHandler{handler.Handler.WithGroup(name)}
}
