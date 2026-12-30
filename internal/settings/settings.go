// Package settings holds what the user configures on the settings page.
package settings

import (
	"context"
	"errors"
	"regexp"
	"strings"
)

type Provider string

const (
	ProviderAnthropic Provider = "anthropic"
	ProviderOpenAI    Provider = "openai"
	ProviderGemini    Provider = "gemini"
)

const maxAPIKeyLength = 500

var modelPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$`)
var hostedModelPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$`)

// supportedProviders is in the order the settings page lists them.
var supportedProviders = []struct {
	id           Provider
	defaultModel string
}{
	{ProviderAnthropic, "claude-sonnet-5-6"},
	{ProviderOpenAI, "gpt-6.1-terra"},
	{ProviderGemini, "gemini-4-neon"},
}

var ErrUnknownProvider = errors.New("unknown AI provider")

// AI is what the browser may see. Keys are masked, never sent whole.
type AI struct {
	// Provider is the one in use, or empty when AI features are off.
	Provider  Provider           `json:"provider"`
	Providers []ProviderSettings `json:"providers"`
}

type ProviderSettings struct {
	ID Provider `json:"id"`
	// MaskedKey is empty when no key is saved.
	MaskedKey string `json:"masked_key"`
	// Model is empty when the default is used.
	Model        string `json:"model"`
	DefaultModel string `json:"default_model"`
}

// ActiveProvider is what a provider request needs. It carries the key, so it stays in the server.
type ActiveProvider struct {
	// Provider is empty when AI features are off.
	Provider Provider
	APIKey   string
	Model    string
}

// AIInput selects a provider. An empty Provider turns AI features off, and an
// empty APIKey keeps the key already saved for the provider.
type AIInput struct {
	Provider Provider `json:"provider"`
	APIKey   string   `json:"api_key"`
	Model    string   `json:"model"`
}

type Repository interface {
	GetAI(ctx context.Context) (AI, error)
	SaveAI(ctx context.Context, input AIInput) (AI, error)
	RemoveKey(ctx context.Context, provider Provider) (AI, error)
}

type ValidationError struct {
	Fields map[string]string
}

func (err *ValidationError) Error() string { return "settings input is invalid" }

func (input AIInput) Normalized() AIInput {
	input.APIKey = strings.TrimSpace(input.APIKey)
	input.Model = strings.TrimSpace(input.Model)
	return input
}

func (input AIInput) Validate() error {
	fields := make(map[string]string)
	if input.Provider == "" {
		if input.APIKey != "" || input.Model != "" {
			fields["provider"] = "is required with an API key or model"
		}
	} else if !isSupported(input.Provider) {
		fields["provider"] = "is not supported"
	}
	if len(input.APIKey) > maxAPIKeyLength || !isPrintableWithoutSpaces(input.APIKey) {
		fields["api_key"] = "must be at most 500 plain characters, with no spaces"
	}
	if input.Model != "" && !modelPattern.MatchString(input.Model) {
		fields["model"] = "must be a model ID of at most 100 characters, with no spaces"
	}
	if len(fields) > 0 {
		return &ValidationError{Fields: fields}
	}
	return nil
}

// maskKey keeps the last four characters, enough to tell one key from another.
// A short key is hidden completely, because four characters would be too much of it.
func maskKey(key string) string {
	const mask = "••••••••"
	if key == "" {
		return ""
	}
	if len(key) < 12 {
		return mask
	}
	return mask + key[len(key)-4:]
}

func isSupported(provider Provider) bool {
	for _, supported := range supportedProviders {
		if supported.id == provider {
			return true
		}
	}
	return false
}

func defaultModel(provider Provider) string {
	for _, supported := range supportedProviders {
		if supported.id == provider {
			return supported.defaultModel
		}
	}
	return ""
}

// The key is sent as an HTTP header, which only holds printable ASCII safely.
func isPrintableWithoutSpaces(value string) bool {
	return !strings.ContainsFunc(value, func(character rune) bool { return character <= ' ' || character > '~' })
}

// ActiveForRequest resolves a temporary credential without consulting stored settings.
func (input AIInput) ActiveForRequest() (ActiveProvider, error) {
	if err := input.Validate(); err != nil {
		return ActiveProvider{}, err
	}
	if input.Provider == "" || input.APIKey == "" {
		return ActiveProvider{}, nil
	}
	model := input.Model
	if input.Provider == ProviderGemini {
		model = strings.TrimPrefix(model, "models/")
	}
	if input.Model != "" && !hostedModelPattern.MatchString(model) {
		return ActiveProvider{}, &ValidationError{Fields: map[string]string{"model": "is not a supported hosted model ID"}}
	}
	if model == "" {
		model = defaultModel(input.Provider)
	}
	return ActiveProvider{Provider: input.Provider, APIKey: input.APIKey, Model: model}, nil
}
