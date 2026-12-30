package ideas

import (
	"context"
	"errors"
	"log/slog"
	"time"
)

// loggedAdapter records how each AI request went. It never logs the prompt or the response.
type loggedAdapter struct {
	provider string
	model    string
	next     adapter
}

func (logged loggedAdapter) generate(ctx context.Context, request providerRequest) (string, error) {
	start := time.Now()
	request.usage = &tokenUsage{}
	response, err := logged.next.generate(ctx, request)
	logger := slog.With(
		"provider", logged.provider,
		"model", logged.model,
		"operation", request.schemaName,
		"duration_ms", time.Since(start).Milliseconds(),
	).With(request.usage.logFields()...)
	switch {
	case err == nil:
		logger.InfoContext(ctx, "AI request completed")
	case errors.Is(err, context.Canceled):
		logger.InfoContext(ctx, "AI request cancelled")
	default:
		// Safe to log: adapters return only the errors classifyFailure allows.
		logger.WarnContext(ctx, "AI request failed", "error", err)
	}
	return response, err
}
