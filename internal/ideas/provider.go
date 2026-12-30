package ideas

import (
	"context"
	"errors"
	"fmt"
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

// StructuredRequest supplies an operation-specific prompt and strict output schema.
type StructuredRequest struct {
	Instructions     string
	Data             string
	Images           []ImageInput
	SchemaName       string
	Schema           map[string]any
	OutputTokens     int
	ExpectedProvider string
	// WebResearch lets the provider search the web and read pages first. Check CanResearch.
	WebResearch bool
}

// CanResearch reports whether a provider's adapter supports StructuredRequest.WebResearch.
func CanResearch(provider string) bool {
	return provider == string(settings.ProviderAnthropic)
}

// ImageInput is a short-lived image supplied to a structured generation request.
type ImageInput struct {
	MediaType string
	Data      []byte
}

// StructuredGenerator lets another domain reuse the configured provider adapters.
type StructuredGenerator interface {
	Status(context.Context) (Status, error)
	Generate(context.Context, StructuredRequest) (string, error)
}

type configuredGenerator struct{ source ProviderSource }

// NewStructuredGenerator returns a generator that reads the active provider for each request.
func NewStructuredGenerator(source ProviderSource) StructuredGenerator {
	return configuredGenerator{source: source}
}

func (generator configuredGenerator) Status(ctx context.Context) (Status, error) {
	active, err := generator.source.ActiveProvider(ctx)
	if err != nil {
		return Status{}, err
	}
	if active.Provider == "" {
		return Status{MissingSetting: MissingProvider}, nil
	}
	if active.APIKey == "" {
		return Status{Provider: string(active.Provider), MissingSetting: MissingAPIKey}, nil
	}
	return Status{Available: true, Provider: string(active.Provider)}, nil
}

func (generator configuredGenerator) Generate(ctx context.Context, input StructuredRequest) (string, error) {
	active, err := generator.source.ActiveProvider(ctx)
	if err != nil {
		return "", err
	}
	if active.Provider == "" || active.APIKey == "" {
		return "", ErrNotConfigured
	}
	if input.ExpectedProvider != "" && string(active.Provider) != input.ExpectedProvider {
		return "", ErrProviderChanged
	}
	if input.WebResearch && !CanResearch(string(active.Provider)) {
		return "", ErrNoWebResearch
	}
	selected, err := newAdapterFor(ctx, active)
	if err != nil {
		return "", err
	}
	response, err := selected.generate(ctx, providerRequest{
		data: input.Data, instructions: input.Instructions, schemaName: input.SchemaName,
		schema: input.Schema, outputTokens: input.OutputTokens, images: input.Images,
		webResearch: input.WebResearch,
	})
	return response, err
}

// ErrNoWebResearch means the request needs web research the provider's adapter can't do.
var ErrNoWebResearch = errors.New("configured AI provider has no web research")

// ErrProviderChanged means the selected provider changed after its preflight display.
var ErrProviderChanged = errors.New("configured AI provider changed")

// configuredSuggester reads the settings on every call, so a change applies without a restart.
type configuredSuggester struct {
	source ProviderSource
	stock  StockReader
}

func New(source ProviderSource, stock StockReader) ProjectSuggester {
	return configuredSuggester{source: source, stock: stock}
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
	selected, err := newAdapterFor(ctx, active)
	if err != nil {
		return nil, err
	}
	return newSuggester(string(active.Provider), c.stock, selected), nil
}

func newAdapter(active settings.ActiveProvider) (adapter, error) {
	return newAdapterFor(context.Background(), active)
}

func newAdapterFor(ctx context.Context, active settings.ActiveProvider) (adapter, error) {
	selected, err := newProviderAdapterFor(ctx, active)
	if err != nil {
		return nil, err
	}
	model := active.Model
	if HostedRequest(ctx) {
		model = ""
	}
	return loggedAdapter{provider: string(active.Provider), model: model, next: selected}, nil
}

func newProviderAdapterFor(ctx context.Context, active settings.ActiveProvider) (adapter, error) {
	switch active.Provider {
	case settings.ProviderAnthropic:
		return newClaude(active.APIKey, active.Model, "https://api.anthropic.com", providerClientFor(ctx, "api.anthropic.com")), nil
	case settings.ProviderOpenAI:
		return newOpenAI(active.APIKey, active.Model, "https://api.openai.com/v1/", providerClientFor(ctx, "api.openai.com")), nil
	case settings.ProviderGemini:
		return newGemini(active.APIKey, active.Model, "https://generativelanguage.googleapis.com/", providerClientFor(ctx, "generativelanguage.googleapis.com"))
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
	case status == 0:
		return fmt.Errorf("%w: no response", ErrProviderUnavailable)
	default:
		return fmt.Errorf("%w: HTTP status %d", ErrProviderUnavailable, status)
	}
}

func responseStatus(response *http.Response) int {
	if response == nil {
		return 0
	}
	return response.StatusCode
}
