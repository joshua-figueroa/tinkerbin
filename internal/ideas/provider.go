package ideas

import (
	"context"
	"errors"
	"net"
	"net/http"

	"github.com/joshua-figueroa/tinkerbin/internal/settings"
)

// The values of Status.MissingSetting.
const (
	MissingProvider = "provider"
	MissingAPIKey   = "api_key"
)

// ProviderSource returns the provider chosen on the settings page.
type ProviderSource interface {
	ActiveProvider(context.Context) (settings.ActiveProvider, error)
}

// configuredSuggester reads the settings on every call, so a change applies without a restart.
type configuredSuggester struct {
	source ProviderSource
	stock  StockReader
}

func New(source ProviderSource, stock StockReader) ProjectSuggester {
	return configuredSuggester{source: source, stock: stock}
}

// NewFake returns sample ideas with no key and no provider traffic.
func NewFake(stock StockReader) ProjectSuggester {
	return newSuggester("fake", stock, fakeAdapter{})
}

func (c configuredSuggester) Status(ctx context.Context) (Status, error) {
	current, err := c.current(ctx)
	if err != nil {
		return Status{}, err
	}
	return current.Status(ctx)
}

func (c configuredSuggester) Generate(ctx context.Context, input Input) (Result, error) {
	current, err := c.current(ctx)
	if err != nil {
		return Result{}, err
	}
	return current.Generate(ctx, input)
}

func (c configuredSuggester) current(ctx context.Context) (ProjectSuggester, error) {
	active, err := c.source.ActiveProvider(ctx)
	if err != nil {
		return nil, err
	}
	if active.Provider == "" {
		return unavailable{status: Status{MissingSetting: MissingProvider}}, nil
	}
	if active.APIKey == "" {
		return unavailable{status: Status{Provider: string(active.Provider), MissingSetting: MissingAPIKey}}, nil
	}
	selected, err := newAdapter(active)
	if err != nil {
		return nil, err
	}
	return newSuggester(string(active.Provider), c.stock, selected), nil
}

func newAdapter(active settings.ActiveProvider) (adapter, error) {
	switch active.Provider {
	case settings.ProviderAnthropic:
		return newClaude(active.APIKey, active.Model, "https://api.anthropic.com", providerHTTPClient()), nil
	case settings.ProviderOpenAI:
		return newOpenAI(active.APIKey, active.Model, "https://api.openai.com/v1/", providerHTTPClient()), nil
	case settings.ProviderGemini:
		return newGemini(active.APIKey, active.Model, "https://generativelanguage.googleapis.com/", providerHTTPClient())
	default:
		return nil, settings.ErrUnknownProvider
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
