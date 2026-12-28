package ideas

import (
	"errors"
	"reflect"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/config"
)

func TestSuggesterStartup(t *testing.T) {
	for _, tc := range []struct {
		cfg  config.Ideas
		want adapter
	}{
		{config.Ideas{Provider: "fake"}, fakeAdapter{}},
		{config.Ideas{Provider: "anthropic", APIKey: "synthetic", Model: "fixture"}, claudeAdapter{}},
		{config.Ideas{Provider: "openai", APIKey: "synthetic", Model: "fixture"}, openAIAdapter{}},
		{config.Ideas{Provider: "gemini", APIKey: "synthetic", Model: "fixture"}, geminiAdapter{}},
	} {
		t.Run(tc.cfg.Provider, func(t *testing.T) {
			service, ok := New(tc.cfg, fixtureStock).(suggester)
			if !ok {
				t.Fatal("expected an available suggester")
			}
			if reflect.TypeOf(service.adapter) != reflect.TypeOf(tc.want) {
				t.Fatalf("adapter %T, want %T", service.adapter, tc.want)
			}
			status, err := service.Status(t.Context())
			if err != nil || !status.Available || status.Provider != tc.cfg.Provider || status.HasStock == nil || !*status.HasStock {
				t.Fatalf("startup status: %+v, %v", status, err)
			}
		})
	}
	disabled := New(config.Ideas{Provider: "openai", MissingSetting: "OPENAI_API_KEY"}, nil)
	status, err := disabled.Status(t.Context())
	if err != nil || status.Available || status.HasStock != nil || status.MissingSetting != "OPENAI_API_KEY" {
		t.Fatalf("disabled status: %+v, %v", status, err)
	}
	if _, err := disabled.Generate(t.Context(), Input{}); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("disabled generation: %v", err)
	}
}
