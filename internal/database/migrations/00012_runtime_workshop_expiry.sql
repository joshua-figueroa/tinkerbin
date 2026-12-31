-- +goose Up
-- The function takes no arguments and deletes only trials that have already expired, so a single
-- Machine can remove them with its restricted runtime login.
-- +goose StatementBegin
do $$
begin
    if (select mode from public.workshop_installation) = 'hosted' then
        grant execute on function public.tinkerbin_purge() to tinkerbin_host_runtime;
    end if;
end
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
do $$
begin
    if (select mode from public.workshop_installation) = 'hosted' then
        revoke execute on function public.tinkerbin_purge() from tinkerbin_host_runtime;
    end if;
end
$$;
-- +goose StatementEnd
