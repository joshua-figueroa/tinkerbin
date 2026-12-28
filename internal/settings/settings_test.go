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
		{"surrounding spaces are trimmed", AIInput{Provider: ProviderOpenAI, APIKey: " key\n", Model: " gpt "}, ""},
		{"model with a path", AIInput{Provider: ProviderGemini, Model: "models/gemini-4-neon"}, ""},
		{"unknown provider", AIInput{Provider: "fake"}, "provider"},
		{"key without a provider", AIInput{APIKey: "key"}, "provider"},
		{"model without a provider", AIInput{Model: "gpt"}, "provider"},
		{"key with a space inside", AIInput{Provider: ProviderOpenAI, APIKey: "two words"}, "api_key"},
		{"key with a line break inside", AIInput{Provider: ProviderOpenAI, APIKey: "two\nlines"}, "api_key"},
		{"key with non-ASCII characters", AIInput{Provider: ProviderOpenAI, APIKey: "••••"}, "api_key"},
		{"oversized key", AIInput{Provider: ProviderOpenAI, APIKey: strings.Repeat("k", 501)}, "api_key"},
		{"model with a space inside", AIInput{Provider: ProviderOpenAI, Model: "gpt 6"}, "model"},
		{"oversized model", AIInput{Provider: ProviderOpenAI, Model: strings.Repeat("m", 101)}, "model"},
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
