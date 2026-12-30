package settings

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
	"github.com/joshua-figueroa/tinkerbin/internal/database/sqlcgen"
)

type PostgresRepository struct {
	pool    database.Beginner
	queries *sqlcgen.Queries
}

func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{pool: database.ScopedPool{Pool: pool}, queries: sqlcgen.New(database.ScopedPool{Pool: pool})}
}

func (repository *PostgresRepository) GetAI(ctx context.Context) (AI, error) {
	rows, err := repository.queries.ListAIProviders(ctx)
	if err != nil {
		return AI{}, fmt.Errorf("list AI providers: %w", err)
	}
	saved := make(map[Provider]sqlcgen.AiProvider, len(rows))
	for _, row := range rows {
		saved[Provider(row.Provider)] = row
	}
	result := AI{Providers: make([]ProviderSettings, 0, len(supportedProviders))}
	for _, supported := range supportedProviders {
		row := saved[supported.id]
		if row.IsSelected {
			result.Provider = supported.id
		}
		result.Providers = append(result.Providers, ProviderSettings{
			ID: supported.id, MaskedKey: maskKey(row.ApiKey), Model: row.Model, DefaultModel: supported.defaultModel,
		})
	}
	return result, nil
}

func (repository *PostgresRepository) SaveAI(ctx context.Context, input AIInput) (AI, error) {
	input = input.Normalized()
	if err := input.Validate(); err != nil {
		return AI{}, err
	}
	if err := repository.selectProvider(ctx, input); err != nil {
		return AI{}, err
	}
	return repository.GetAI(ctx)
}

func (repository *PostgresRepository) selectProvider(ctx context.Context, input AIInput) error {
	transaction, err := repository.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin settings transaction: %w", err)
	}
	// Rollback after a successful commit is a no-op.
	defer func() { _ = transaction.Rollback(context.WithoutCancel(ctx)) }()
	queries := repository.queries.WithTx(transaction)

	if err := queries.DeselectAIProviders(ctx); err != nil {
		return fmt.Errorf("deselect AI providers: %w", err)
	}
	if input.Provider != "" {
		row, err := queries.SelectAIProvider(ctx, sqlcgen.SelectAIProviderParams{
			Provider: string(input.Provider), ApiKey: input.APIKey, Model: input.Model,
		})
		if err != nil {
			return fmt.Errorf("select AI provider: %w", err)
		}
		if row.ApiKey == "" {
			return &ValidationError{Fields: map[string]string{"api_key": "is required"}}
		}
	}
	if err := transaction.Commit(ctx); err != nil {
		return fmt.Errorf("commit settings transaction: %w", err)
	}
	return nil
}

// RemoveKey forgets the provider's key. The provider stays selected, so the
// screens can say that its key is what's missing.
func (repository *PostgresRepository) RemoveKey(ctx context.Context, provider Provider) (AI, error) {
	if !isSupported(provider) {
		return AI{}, ErrUnknownProvider
	}
	if err := repository.queries.RemoveAIProviderKey(ctx, string(provider)); err != nil {
		return AI{}, fmt.Errorf("remove AI provider key: %w", err)
	}
	return repository.GetAI(ctx)
}

// ActiveProvider returns the provider in use with its key, or the zero value when AI is off.
func (repository *PostgresRepository) ActiveProvider(ctx context.Context) (ActiveProvider, error) {
	row, err := repository.queries.GetSelectedAIProvider(ctx)
	if errors.Is(err, pgx.ErrNoRows) {
		return ActiveProvider{}, nil
	}
	if err != nil {
		return ActiveProvider{}, fmt.Errorf("get selected AI provider: %w", err)
	}
	active := ActiveProvider{Provider: Provider(row.Provider), APIKey: row.ApiKey, Model: row.Model}
	if active.Model == "" {
		active.Model = defaultModel(active.Provider)
	}
	return active, nil
}
