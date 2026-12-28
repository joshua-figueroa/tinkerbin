package config

import (
	"strings"
	"testing"
)

func TestIdeasConfig(t *testing.T) {
	for _, tc := range []struct {
		name    string
		env     map[string]string
		want    Ideas
		invalid bool
	}{
		{"unset", nil, Ideas{MissingSetting: "TINKERBIN_IDEAS_PROVIDER"}, false},
		{"missing selected key", map[string]string{"TINKERBIN_IDEAS_PROVIDER": "anthropic", "OPENAI_API_KEY": "synthetic"}, Ideas{Provider: "anthropic", MissingSetting: "ANTHROPIC_API_KEY", Model: "claude-sonnet-5-6"}, false},
		{"default", map[string]string{"TINKERBIN_IDEAS_PROVIDER": "anthropic", "ANTHROPIC_API_KEY": "synthetic"}, Ideas{Provider: "anthropic", APIKey: "synthetic", Model: "claude-sonnet-5-6"}, false},
		{"override", map[string]string{"TINKERBIN_IDEAS_PROVIDER": "anthropic", "ANTHROPIC_API_KEY": "synthetic", "ANTHROPIC_MODEL": "fixture"}, Ideas{Provider: "anthropic", APIKey: "synthetic", Model: "fixture"}, false},
		{"openai default", map[string]string{"TINKERBIN_IDEAS_PROVIDER": "openai", "OPENAI_API_KEY": "synthetic"}, Ideas{Provider: "openai", APIKey: "synthetic", Model: "gpt-6.1-terra"}, false},
		{"openai override", map[string]string{"TINKERBIN_IDEAS_PROVIDER": "openai", "OPENAI_API_KEY": "synthetic", "OPENAI_MODEL": "fixture"}, Ideas{Provider: "openai", APIKey: "synthetic", Model: "fixture"}, false},
		{"openai missing selected key", map[string]string{"TINKERBIN_IDEAS_PROVIDER": "openai", "ANTHROPIC_API_KEY": "synthetic"}, Ideas{Provider: "openai", MissingSetting: "OPENAI_API_KEY", Model: "gpt-6.1-terra"}, false},
		{"gemini default", map[string]string{"TINKERBIN_IDEAS_PROVIDER": "gemini", "GEMINI_API_KEY": "synthetic"}, Ideas{Provider: "gemini", APIKey: "synthetic", Model: "gemini-4-neon"}, false},
		{"gemini override", map[string]string{"TINKERBIN_IDEAS_PROVIDER": "gemini", "GEMINI_API_KEY": "synthetic", "GEMINI_MODEL": "fixture"}, Ideas{Provider: "gemini", APIKey: "synthetic", Model: "fixture"}, false},
		{"gemini missing selected key", map[string]string{"TINKERBIN_IDEAS_PROVIDER": "gemini", "GOOGLE_API_KEY": "synthetic"}, Ideas{Provider: "gemini", MissingSetting: "GEMINI_API_KEY", Model: "gemini-4-neon"}, false},
		{"fake", map[string]string{"TINKERBIN_IDEAS_PROVIDER": "fake"}, Ideas{Provider: "fake"}, false},
		{"unknown", map[string]string{"TINKERBIN_IDEAS_PROVIDER": "untrusted-value"}, Ideas{}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg, err := Load(func(key string) string {
				if key == "DATABASE_URL" {
					return "synthetic-db"
				}
				return tc.env[key]
			})
			if tc.invalid {
				if err == nil || !strings.Contains(err.Error(), "TINKERBIN_IDEAS_PROVIDER") || strings.Contains(err.Error(), "untrusted-value") {
					t.Fatalf("unsafe or missing error: %v", err)
				}
				return
			}
			if err != nil || cfg.Ideas != tc.want {
				t.Fatalf("ideas config mismatch: %v", err)
			}
		})
	}
}
