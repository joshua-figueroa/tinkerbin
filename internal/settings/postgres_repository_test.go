package settings

import (
	"context"
	"errors"
	"fmt"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database/databasetest"
)

var testPool *pgxpool.Pool

func TestMain(m *testing.M) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	pool, cleanup, err := databasetest.StartShared(ctx)
	cancel()
	if err != nil {
		fmt.Fprintf(os.Stderr, "start settings test database: %v\n", err)
		os.Exit(1)
	}
	testPool = pool
	exitCode := m.Run()
	if err := cleanup(); err != nil {
		fmt.Fprintf(os.Stderr, "clean up settings test database: %v\n", err)
		exitCode = 1
	}
	os.Exit(exitCode)
}

func newRepository(t *testing.T) *PostgresRepository {
	t.Helper()
	databasetest.Truncate(t, testPool)
	return NewPostgresRepository(testPool)
}

func save(t *testing.T, repository *PostgresRepository, input AIInput) AI {
	t.Helper()
	saved, err := repository.SaveAI(t.Context(), input)
	if err != nil {
		t.Fatalf("SaveAI(%s) error = %v", input.Provider, err)
	}
	return saved
}

func active(t *testing.T, repository *PostgresRepository) ActiveProvider {
	t.Helper()
	provider, err := repository.ActiveProvider(t.Context())
	if err != nil {
		t.Fatalf("ActiveProvider() error = %v", err)
	}
	return provider
}

func TestSettingsStartOff(t *testing.T) {
	repository := newRepository(t)
	got, err := repository.GetAI(t.Context())
	want := AI{Providers: []ProviderSettings{
		{ProviderModels: supportedProviders[0]},
		{ProviderModels: supportedProviders[1]},
		{ProviderModels: supportedProviders[2]},
	}}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("GetAI() = %+v, %v, want %+v", got, err, want)
	}
	if got := active(t, repository); got != (ActiveProvider{}) {
		t.Fatalf("ActiveProvider() = %+v, want none", got)
	}
}

func TestSwitchingProvidersKeepsEachKey(t *testing.T) {
	repository := newRepository(t)
	save(t, repository, AIInput{Provider: ProviderAnthropic, APIKey: " anthropic-key ", Model: "claude-opus-5-6"})
	if got := active(t, repository); got != (ActiveProvider{Provider: ProviderAnthropic, APIKey: "anthropic-key", Model: "claude-opus-5-6"}) {
		t.Fatalf("after Anthropic: %+v", got)
	}

	saved := save(t, repository, AIInput{Provider: ProviderOpenAI, APIKey: "openai-key"})
	if saved.Provider != ProviderOpenAI || saved.Providers[0].MaskedKey != "••••••••-key" || saved.Providers[0].Model != "claude-opus-5-6" || saved.Providers[1].MaskedKey == "" {
		t.Fatalf("after OpenAI: %+v", saved)
	}
	if got := active(t, repository); got != (ActiveProvider{Provider: ProviderOpenAI, APIKey: "openai-key", Model: "gpt-6-luna"}) {
		t.Fatalf("a blank model should use the default: %+v", got)
	}

	// Blank key: the saved one stays. Blank model: back to the default.
	save(t, repository, AIInput{Provider: ProviderAnthropic})
	if got := active(t, repository); got != (ActiveProvider{Provider: ProviderAnthropic, APIKey: "anthropic-key", Model: "claude-haiku-5-5"}) {
		t.Fatalf("back to Anthropic: %+v", got)
	}

	save(t, repository, AIInput{Provider: ProviderAnthropic, APIKey: "replacement"})
	if got := active(t, repository); got.APIKey != "replacement" {
		t.Fatalf("a new key should replace the old one: %+v", got)
	}
}

func TestSavedModelNoLongerOfferedFallsBackToTheDefault(t *testing.T) {
	repository := newRepository(t)
	save(t, repository, AIInput{Provider: ProviderAnthropic, APIKey: "anthropic-key"})
	if _, err := testPool.Exec(t.Context(), "update ai_providers set model = 'claude-retired'"); err != nil {
		t.Fatalf("save a retired model: %v", err)
	}
	if got := active(t, repository); got.Model != "claude-haiku-5-5" {
		t.Fatalf("ActiveProvider() model = %q, want the default", got.Model)
	}
	got, err := repository.GetAI(t.Context())
	if err != nil || got.Providers[0].Model != "" {
		t.Fatalf("GetAI() = %+v, %v, want no saved model", got.Providers, err)
	}
}

func TestTurningAIOffKeepsKeys(t *testing.T) {
	repository := newRepository(t)
	save(t, repository, AIInput{Provider: ProviderGemini, APIKey: "gemini-key"})
	off := save(t, repository, AIInput{})
	if off.Provider != "" || off.Providers[2].MaskedKey == "" {
		t.Fatalf("off = %+v", off)
	}
	if got := active(t, repository); got != (ActiveProvider{}) {
		t.Fatalf("ActiveProvider() = %+v, want none", got)
	}
}

func TestSelectingAProviderNeedsAKey(t *testing.T) {
	repository := newRepository(t)
	save(t, repository, AIInput{Provider: ProviderAnthropic, APIKey: "anthropic-key"})
	_, err := repository.SaveAI(t.Context(), AIInput{Provider: ProviderOpenAI, Model: "gpt-6-luna"})
	var validationError *ValidationError
	if !errors.As(err, &validationError) || validationError.Fields["api_key"] == "" {
		t.Fatalf("SaveAI() without a key error = %v", err)
	}
	// The refused save must not have switched anything.
	if got := active(t, repository); got.Provider != ProviderAnthropic {
		t.Fatalf("ActiveProvider() = %+v, want Anthropic", got)
	}
}

func TestRemoveKey(t *testing.T) {
	repository := newRepository(t)
	save(t, repository, AIInput{Provider: ProviderAnthropic, APIKey: "anthropic-key", Model: "claude-opus-5-6"})
	got, err := repository.RemoveKey(t.Context(), ProviderAnthropic)
	if err != nil || got.Provider != ProviderAnthropic || got.Providers[0].MaskedKey != "" || got.Providers[0].Model != "claude-opus-5-6" {
		t.Fatalf("RemoveKey() = %+v, %v", got, err)
	}
	if got := active(t, repository); got.APIKey != "" || got.Provider != ProviderAnthropic {
		t.Fatalf("ActiveProvider() = %+v, want Anthropic without a key", got)
	}
	if _, err := repository.RemoveKey(t.Context(), ProviderOpenAI); err != nil {
		t.Fatalf("removing a key that was never saved: %v", err)
	}
	if _, err := repository.RemoveKey(t.Context(), "fake"); !errors.Is(err, ErrUnknownProvider) {
		t.Fatalf("RemoveKey(unknown) error = %v", err)
	}
}

func TestSchemaRejectsInvalidRows(t *testing.T) {
	newRepository(t)
	for _, testCase := range []struct{ name, statement, wantCode string }{
		{"unknown provider", "insert into ai_providers (provider) values ('fake')", "23514"},
		{"two selected", "insert into ai_providers (provider, is_selected) values ('openai', true), ('gemini', true)", "23505"},
		{"oversized key", "insert into ai_providers (provider, api_key) values ('openai', repeat('k', 501))", "23514"},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			_, err := testPool.Exec(t.Context(), testCase.statement)
			var postgresError *pgconn.PgError
			if !errors.As(err, &postgresError) || postgresError.Code != testCase.wantCode {
				t.Fatalf("error = %v, want code %s", err, testCase.wantCode)
			}
		})
	}
}
