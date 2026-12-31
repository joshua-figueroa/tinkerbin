// Package settings holds what the user configures on the settings page.
package settings

import (
	"context"
	"errors"
	"slices"
	"strings"
)

type Provider string

const (
	ProviderAnthropic Provider = "anthropic"
	ProviderOpenAI    Provider = "openai"
	ProviderGemini    Provider = "gemini"
)

const maxAPIKeyLength = 500

// ProviderModels lists the models that can be chosen for a provider.
type ProviderModels struct {
	ID Provider `json:"id"`
	// Models runs from the lowest-cost model, which is the default, to the most capable.
	Models []string `json:"models"`
}

// supportedProviders is in the order the settings page lists them.
var supportedProviders = []ProviderModels{
	{ProviderAnthropic, []string{"claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-6", "claude-fable-5-2"}},
	{ProviderOpenAI, []string{"gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra"}},
	{ProviderGemini, []string{"gemini-3.5-flash-lite", "gemini-helium", "gemini-4-neon", "gemini-4-carbon"}},
}

// SupportedProviders returns the providers and models offered on the settings page.
func SupportedProviders() []ProviderModels {
	return supportedProviders
}

var ErrUnknownProvider = errors.New("unknown AI provider")

// AI is what the browser may see. Keys are masked, never sent whole.
type AI struct {
	// Provider is the one in use, or empty when AI features are off.
	Provider  Provider           `json:"provider"`
	Providers []ProviderSettings `json:"providers"`
}

type ProviderSettings struct {
	ProviderModels
	// MaskedKey is empty when no key is saved.
	MaskedKey string `json:"masked_key"`
	// Model is empty when the default is used.
	Model string `json:"model"`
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
	if isSupported(input.Provider) && input.Model != "" && !offersModel(input.Provider, input.Model) {
		fields["model"] = "is not one of the provider's available models"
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
	return len(modelsFor(provider)) > 0
}

func offersModel(provider Provider, model string) bool {
	return slices.Contains(modelsFor(provider), model)
}

// modelInUse falls back to the default for a blank model, and for one saved
// before it was dropped from the list.
func modelInUse(provider Provider, saved string) string {
	models := modelsFor(provider)
	if len(models) == 0 || slices.Contains(models, saved) {
		return saved
	}
	return models[0]
}

func modelsFor(provider Provider) []string {
	for _, supported := range supportedProviders {
		if supported.ID == provider {
			return supported.Models
		}
	}
	return nil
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
	return ActiveProvider{Provider: input.Provider, APIKey: input.APIKey, Model: modelInUse(input.Provider, input.Model)}, nil
}
