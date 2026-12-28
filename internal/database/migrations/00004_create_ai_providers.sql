-- +goose Up
-- One row per AI provider that has been set up. Keys are stored as plain text,
-- so a database backup contains them.
create table ai_providers (
    provider    text primary key check (provider in ('anthropic', 'openai', 'gemini')),
    api_key     text not null default '' check (char_length(api_key) <= 500),
    -- Empty means the provider's default model.
    model       text not null default '' check (char_length(model) <= 100),
    is_selected boolean not null default false,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);

-- At most one provider is in use. None selected means AI features are off.
create unique index ai_providers_one_selected_idx on ai_providers (is_selected) where is_selected;

-- +goose Down
drop table if exists ai_providers;
