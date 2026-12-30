package httpapi

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"runtime/debug"
	"strings"
	"time"

	"github.com/joshua-figueroa/tinkerbin/internal/logging"
)

// statusClientClosedRequest is only ever logged. It is nginx's code for a client that left before the response.
const statusClientClosedRequest = 499

// logRequests logs one line per request and gives the request an ID that every line logged with
// its context carries. The browser gets the same ID in X-Request-ID. Query strings are left out
// because they hold what the user searched for.
func logRequests(next http.Handler) http.Handler { return logRequestsMode(next, false) }

func logRequestsMode(next http.Handler, hosted bool) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		requestID := rand.Text()
		w.Header().Set("X-Request-ID", requestID)
		ctx := logging.WithRequestID(r.Context(), requestID)
		recorder := &responseRecorder{ResponseWriter: w}

		defer func() {
			recovered := recover()
			if recovered != nil && recovered != http.ErrAbortHandler {
				if hosted {
					slog.ErrorContext(ctx, "hosted request panicked")
				} else {
					slog.ErrorContext(ctx, "request panicked", "panic", recovered, "stack", string(debug.Stack()))
				}
			}
			status := recorder.finalStatus(ctx, recovered != nil)
			path := r.URL.Path
			if hosted {
				path = r.Pattern
			}
			slog.Log(ctx, requestLogLevel(r.URL.Path, status), "request completed",
				"method", r.Method,
				"path", path,
				"status", status,
				"bytes", recorder.bytesWritten,
				"duration_ms", time.Since(start).Milliseconds(),
			)
			if recovered != nil {
				// Still drops the connection, but net/http doesn't log the panic a second time.
				panic(http.ErrAbortHandler)
			}
		}()
		next.ServeHTTP(recorder, r.WithContext(ctx))
	})
}

func requestLogLevel(path string, status int) slog.Level {
	switch {
	case status >= http.StatusInternalServerError:
		return slog.LevelWarn
	case path == "/api/health", !strings.HasPrefix(path, "/api"):
		return slog.LevelDebug
	default:
		return slog.LevelInfo
	}
}

type responseRecorder struct {
	http.ResponseWriter
	status       int
	bytesWritten int
}

func (recorder *responseRecorder) WriteHeader(status int) {
	// 1xx responses are followed by the real one.
	if recorder.status == 0 && status >= http.StatusOK {
		recorder.status = status
	}
	recorder.ResponseWriter.WriteHeader(status)
}

func (recorder *responseRecorder) Write(body []byte) (int, error) {
	if recorder.status == 0 {
		recorder.status = http.StatusOK
	}
	written, err := recorder.ResponseWriter.Write(body)
	recorder.bytesWritten += written
	return written, err
}

// Unwrap lets http.ResponseController reach the server's own writer.
func (recorder *responseRecorder) Unwrap() http.ResponseWriter { return recorder.ResponseWriter }

func (recorder *responseRecorder) finalStatus(ctx context.Context, panicked bool) int {
	switch {
	case recorder.status != 0:
		return recorder.status
	case panicked:
		return http.StatusInternalServerError
	case errors.Is(ctx.Err(), context.Canceled):
		return statusClientClosedRequest
	default:
		return http.StatusOK
	}
}

func requestLogError(ctx context.Context, err error) any {
	if hosted, _ := ctx.Value(hostedRequestKey{}).(bool); hosted {
		return fmt.Sprintf("%T", err)
	}
	return err
}
