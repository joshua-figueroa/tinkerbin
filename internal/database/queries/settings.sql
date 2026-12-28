-- name: ListAIProviders :many
select * from ai_providers order by provider;

-- name: GetSelectedAIProvider :one
select * from ai_providers where is_selected;

-- name: DeselectAIProviders :exec
update ai_providers set is_selected = false, updated_at = now() where is_selected;

-- A blank key keeps the saved one, because the browser never has it to send back.
-- name: SelectAIProvider :one
insert into ai_providers (provider, api_key, model, is_selected)
values (@provider, @api_key, @model, true)
on conflict (provider) do update
set api_key     = case when excluded.api_key = '' then ai_providers.api_key else excluded.api_key end,
    model       = excluded.model,
    is_selected = true,
    updated_at  = now()
returning *;

-- name: RemoveAIProviderKey :exec
update ai_providers set api_key = '', updated_at = now() where provider = @provider;
