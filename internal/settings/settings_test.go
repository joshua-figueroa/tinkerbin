package settings

import (
	"errors"
	"strings"
	"testing"
)

func TestAIInputValidation(t *testing.T) {
	for _, testCase := range []struct {
		name      string
		input     AIInput
		wantField string
	}{
		{"off", AIInput{}, ""},
		{"provider with key and model", AIInput{Provider: ProviderAnthropic, APIKey: "sk-ant-synthetic_1", Model: "claude-sonnet-5-6"}, ""},
		{"blank key and model", AIInput{Provider: ProviderGemini}, ""},
		{"surrounding spaces are trimmed", AIInput{Provider: ProviderOpenAI, APIKey: " key\n", Model: " gpt-6-luna "}, ""},
		{"unknown provider", AIInput{Provider: "fake"}, "provider"},
		{"key without a provider", AIInput{APIKey: "key"}, "provider"},
		{"model without a provider", AIInput{Model: "gpt"}, "provider"},
		{"key with a space inside", AIInput{Provider: ProviderOpenAI, APIKey: "two words"}, "api_key"},
		{"key with a line break inside", AIInput{Provider: ProviderOpenAI, APIKey: "two\nlines"}, "api_key"},
		{"key with non-ASCII characters", AIInput{Provider: ProviderOpenAI, APIKey: "••••"}, "api_key"},
		{"oversized key", AIInput{Provider: ProviderOpenAI, APIKey: strings.Repeat("k", 501)}, "api_key"},
		{"unlisted model", AIInput{Provider: ProviderOpenAI, Model: "gpt-custom"}, "model"},
		{"another provider's model", AIInput{Provider: ProviderOpenAI, Model: "claude-haiku-5-5"}, "model"},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			err := testCase.input.Normalized().Validate()
			if testCase.wantField == "" {
				if err != nil {
					t.Fatalf("Validate() error = %v, want none", err)
				}
				return
			}
			var validationError *ValidationError
			if !errors.As(err, &validationError) || validationError.Fields[testCase.wantField] == "" {
				t.Fatalf("Validate() error = %#v, want one for %q", err, testCase.wantField)
			}
		})
	}
}

func TestMaskKey(t *testing.T) {
	for _, testCase := range []struct{ name, key, want string }{
		{"no key", "", ""},
		{"long key shows its last four characters", "sk-ant-synthetic-wxyz", "••••••••wxyz"},
		{"shortest key that shows any characters", "abcdefghwxyz", "••••••••wxyz"},
		{"short key shows nothing", "abcdefgwxyz", "••••••••"},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			if got := maskKey(testCase.key); got != testCase.want {
				t.Fatalf("maskKey() = %q, want %q", got, testCase.want)
			}
		})
	}
}

func TestActiveForRequestModel(t *testing.T) {
	for _, testCase := range []struct{ name, model, want string }{
		{"blank uses the default", "", "gemini-3.5-flash-lite"},
		{"listed model", "gemini-4-neon", "gemini-4-neon"},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			got, err := AIInput{Provider: ProviderGemini, APIKey: "key", Model: testCase.model}.ActiveForRequest()
			if err != nil || got.Model != testCase.want {
				t.Fatalf("ActiveForRequest() = %q, %v, want %q", got.Model, err, testCase.want)
			}
		})
	}
	_, err := AIInput{Provider: ProviderGemini, APIKey: "key", Model: "gemini-custom"}.ActiveForRequest()
	var validationError *ValidationError
	if !errors.As(err, &validationError) || validationError.Fields["model"] == "" {
		t.Fatalf("ActiveForRequest() with an unlisted model error = %v", err)
	}
}
