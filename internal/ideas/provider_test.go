package ideas

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/settings"
)

type providerFixture struct {
	active settings.ActiveProvider
	err    error
}

func (f *providerFixture) ActiveProvider(context.Context) (settings.ActiveProvider, error) {
	return f.active, f.err
}

func TestAdapterForEachProvider(t *testing.T) {
	for _, testCase := range []struct {
		provider settings.Provider
		want     adapter
	}{
		{settings.ProviderAnthropic, claudeAdapter{}},
		{settings.ProviderOpenAI, openAIAdapter{}},
		{settings.ProviderGemini, geminiAdapter{}},
	} {
		t.Run(string(testCase.provider), func(t *testing.T) {
			got, err := newAdapter(settings.ActiveProvider{Provider: testCase.provider, APIKey: "synthetic", Model: "fixture"})
			if err != nil {
				t.Fatal(err)
			}
			logged, ok := got.(loggedAdapter)
			if !ok || logged.provider != string(testCase.provider) || logged.model != "fixture" {
				t.Fatalf("adapter = %#v, want one that logs the provider and model", got)
			}
			if reflect.TypeOf(logged.next) != reflect.TypeOf(testCase.want) {
				t.Fatalf("adapter %T, want %T", logged.next, testCase.want)
			}
		})
	}
	if _, err := newAdapter(settings.ActiveProvider{Provider: "unknown", APIKey: "synthetic"}); err == nil {
		t.Fatal("unknown provider should be an error")
	}
}

func TestSettingsChangesApplyWithoutARestart(t *testing.T) {
	source := &providerFixture{}
	service := New(source, fixtureStock)

	assertStatus := func(want Status) {
		t.Helper()
		got, err := service.Status(t.Context())
		if err != nil || got.Available != want.Available || got.Provider != want.Provider || got.MissingSetting != want.MissingSetting || (got.HasStock != nil) != want.Available {
			t.Fatalf("Status() = %+v, %v, want %+v", got, err, want)
		}
	}
	assertStatus(Status{MissingSetting: MissingProvider})
	if _, err := service.Generate(t.Context(), Input{}); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("Generate() without a provider: %v", err)
	}

	source.active = settings.ActiveProvider{Provider: settings.ProviderOpenAI, Model: "fixture"}
	assertStatus(Status{Provider: "openai", MissingSetting: MissingAPIKey})
	if _, err := service.Generate(t.Context(), Input{}); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("Generate() without a key: %v", err)
	}

	source.active.APIKey = "synthetic"
	assertStatus(Status{Available: true, Provider: "openai"})

	source.active = settings.ActiveProvider{Provider: settings.ProviderAnthropic, APIKey: "synthetic", Model: "fixture"}
	assertStatus(Status{Available: true, Provider: "anthropic"})

	source.err = errors.New("synthetic database failure")
	if _, err := service.Status(t.Context()); err == nil {
		t.Fatal("Status() should report a settings read failure")
	}
	if _, err := service.Generate(t.Context(), Input{}); err == nil || errors.Is(err, ErrNotConfigured) {
		t.Fatalf("Generate() on a settings read failure: %v", err)
	}
}
