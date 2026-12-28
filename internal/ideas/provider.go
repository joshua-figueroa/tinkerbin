package ideas

import (
	"context"
	"errors"
	"net"
	"net/http"

	"github.com/joshua-figueroa/tinkerbin/internal/config"
)

func New(cfg config.Ideas, stock StockReader) ProjectSuggester {
	if cfg.MissingSetting != "" {
		return unavailable{status: Status{Provider: cfg.Provider, MissingSetting: cfg.MissingSetting}}
	}
	switch cfg.Provider {
	case "fake":
		return newSuggester(cfg.Provider, stock, fakeAdapter{})
	case "anthropic":
		return newSuggester(cfg.Provider, stock, newClaude(cfg.APIKey, cfg.Model, "https://api.anthropic.com", providerHTTPClient()))
	case "openai":
		return newSuggester(cfg.Provider, stock, newOpenAI(cfg.APIKey, cfg.Model, "https://api.openai.com/v1/", providerHTTPClient()))
	case "gemini":
		selected, err := newGemini(cfg.APIKey, cfg.Model, "https://generativelanguage.googleapis.com/", providerHTTPClient())
		if err != nil {
			// Keep the inventory available if the provider client cannot initialize.
			selected = geminiAdapter{}
		}
		return newSuggester(cfg.Provider, stock, selected)
	default:
		return unavailable{status: Status{MissingSetting: "TINKERBIN_IDEAS_PROVIDER"}}
	}
}

func providerHTTPClient() *http.Client {
	return &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

// Provider errors can contain credentials or prompt text. Return only classified errors.
func classifyFailure(ctx context.Context, err error, status int) error {
	if ctx.Err() == context.Canceled {
		return context.Canceled
	}
	var networkError net.Error
	if ctx.Err() == context.DeadlineExceeded || errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &networkError) && networkError.Timeout()) {
		return ErrTimeout
	}
	switch {
	case status == 401 || status == 403:
		return ErrKeyRejected
	case status == 429:
		return ErrRateLimited
	case status == 408 || status == 504:
		return ErrTimeout
	case status >= 200 && status < 300:
		return ErrUnusableResponse
	default:
		return ErrProviderUnavailable
	}
}

func responseStatus(response *http.Response) int {
	if response == nil {
		return 0
	}
	return response.StatusCode
}
