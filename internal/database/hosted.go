package database

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const WorkshopVersion = 12

func OpenHosted(ctx context.Context, databaseURL, purpose string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, errors.New("invalid hosted database configuration")
	}
	cfg.MaxConns = 12
	if purpose != "serve" {
		cfg.MaxConns = 2
	}
	cfg.ConnConfig.ConnectTimeout = 5 * time.Second
	cfg.ConnConfig.RuntimeParams["search_path"] = "public"
	cfg.ConnConfig.RuntimeParams["statement_timeout"] = "10s"
	cfg.ConnConfig.RuntimeParams["lock_timeout"] = "4s"
	cfg.ConnConfig.RuntimeParams["idle_in_transaction_session_timeout"] = "45s"
	if purpose == "migrate" {
		cfg.ConnConfig.RuntimeParams["statement_timeout"] = "5min"
		cfg.AfterConnect = func(ctx context.Context, conn *pgx.Conn) error {
			// Managed proxies may discard custom startup parameters.
			_, err := conn.Exec(ctx, "set role tinkerbin_host_owner; set tinkerbin.installation_mode = 'hosted'")
			return err
		}
	} else {
		cfg.AfterConnect = func(ctx context.Context, conn *pgx.Conn) error {
			if !emptyScope(ctx, conn) {
				return errors.New("unexpected hosted connection scope")
			}
			return nil
		}
		cfg.PrepareConn = func(ctx context.Context, conn *pgx.Conn) (bool, error) {
			if !emptyScope(ctx, conn) {
				return false, errors.New("unexpected pooled workshop scope")
			}
			return true, nil
		}
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err == nil {
		err = pool.Ping(ctx)
	}
	if err != nil {
		if pool != nil {
			pool.Close()
		}
		return nil, errors.New("hosted database is unavailable for this service")
	}
	return pool, nil
}

func emptyScope(ctx context.Context, conn *pgx.Conn) bool {
	var empty bool
	err := conn.QueryRow(ctx, "select nullif(current_setting('tinkerbin.workshop_id', true), '') is null").Scan(&empty)
	return err == nil && empty
}

func InstallationMode(ctx context.Context, pool *pgxpool.Pool) (string, error) {
	var mode string
	err := pool.QueryRow(ctx, "select mode from public.workshop_installation").Scan(&mode)
	return mode, err
}

func VerifySelfHosted(ctx context.Context, pool *pgxpool.Pool) error {
	mode, err := InstallationMode(ctx, pool)
	if err != nil || mode != "self_hosted" {
		return errors.New("a migrated self-hosted database is required")
	}
	var version int
	err = pool.QueryRow(ctx, "select coalesce(max(version_id) filter (where is_applied), 0) from public.goose_db_version").Scan(&version)
	if err != nil || version != WorkshopVersion {
		return fmt.Errorf("workshop schema version %d is required", WorkshopVersion)
	}
	return nil
}

func VerifyHosted(ctx context.Context, pool *pgxpool.Pool, cleanup bool) error {
	expected := "tinkerbin_host_runtime"
	if cleanup {
		expected = "tinkerbin_host_cleanup"
	}
	var safe bool
	err := pool.QueryRow(ctx, `
        select current_user = $1 and session_user = current_user and
            not (rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls) and
            not exists (select from pg_auth_members where member = roles.oid) and
            not exists (select from pg_shdepend where refobjid = roles.oid and deptype = 'o') and
            not has_schema_privilege(current_user, 'public', 'CREATE') and
            not has_database_privilege(current_user, current_database(), 'CREATE,TEMP') and
            current_setting('row_security') = 'on'
        from pg_roles roles where rolname = current_user`, expected).Scan(&safe)
	if err != nil || !safe {
		return errors.New("hosted database login does not match the restricted role")
	}
	if cleanup {
		err = pool.QueryRow(ctx, `select has_function_privilege(current_user, 'public.tinkerbin_purge()', 'EXECUTE')
            and not exists (select from information_schema.table_privileges where grantee = current_user and table_schema = 'public')
            and not exists (select from information_schema.column_privileges where grantee = current_user and table_schema = 'public')
            and exists (select from pg_proc p where p.oid='public.tinkerbin_purge()'::regprocedure
                and p.prosecdef and pg_get_userbyid(p.proowner)='tinkerbin_host_expiry'
                and p.proconfig=array['search_path=pg_catalog'])
            and not exists (select from pg_proc p join pg_namespace n on p.pronamespace=n.oid
                where n.nspname='public' and has_function_privilege(p.oid,'EXECUTE')
                    and p.oid<>'public.tinkerbin_purge()'::regprocedure
                    and not exists (select from pg_depend d join pg_extension e on e.oid=d.refobjid
                        where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e' and e.extname='pg_trgm'))`).Scan(&safe)
		if err != nil || !safe {
			return errors.New("hosted cleanup grants do not match the manifest")
		}
		return nil
	}
	mode, err := InstallationMode(ctx, pool)
	if err != nil || mode != "hosted" {
		return errors.New("hosted serving requires a provisioned hosted database")
	}
	var version int
	if err := pool.QueryRow(ctx, "select coalesce(max(version_id) filter (where is_applied), 0) from public.goose_db_version").Scan(&version); err != nil || version != WorkshopVersion {
		return fmt.Errorf("hosted workshop schema version %d is required", WorkshopVersion)
	}
	tables := []string{"components", "component_stock", "component_drawings", "projects", "project_parts",
		"project_part_sources", "project_files", "idea_generations", "workshop_dirty_roots", "workshop_content_usage"}
	for _, table := range tables {
		var using, check string
		err := pool.QueryRow(ctx, `
            select c.relrowsecurity and c.relforcerowsecurity and p.polpermissive
                and pg_get_userbyid(c.relowner) = 'tinkerbin_host_owner'
                and (select count(*) from pg_policy where polrelid = c.oid) = 1
                and p.polcmd = '*' and p.polroles = array[0::oid]
                and has_table_privilege(c.oid, 'SELECT') and has_table_privilege(c.oid, 'DELETE')
                and not has_table_privilege(c.oid, 'TRUNCATE,TRIGGER,REFERENCES,UPDATE,INSERT')
                and not exists (select from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                    and (has_column_privilege(c.oid, a.attnum, 'UPDATE') <> (case c.relname
                         when 'workshop_dirty_roots' then false
                         when 'workshop_content_usage' then a.attname in ('encoded_bytes','part_count')
                         else a.attname <> 'workshop_id' end)
                      or has_column_privilege(c.oid, a.attnum, 'INSERT') <> (a.attname <> 'workshop_id'))),
                pg_get_expr(p.polqual, c.oid), pg_get_expr(p.polwithcheck, c.oid)
            from pg_class c join pg_policy p on p.polrelid = c.oid
            where c.oid = to_regclass('public.' || $1) and p.polname = 'workshop_scope'`, table).Scan(&safe, &using, &check)
		const policy = "(workshop_id=(SELECTtinkerbin_scope()AStinkerbin_scope))"
		normalize := func(value string) string {
			value = strings.ReplaceAll(value, "public.tinkerbin_scope", "tinkerbin_scope")
			value = strings.ReplaceAll(value, table+".workshop_id", "workshop_id")
			return strings.Join(strings.Fields(value), "")
		}
		if err != nil || !safe || normalize(using) != policy || normalize(check) != policy {
			return fmt.Errorf("hosted workshop policy or grants do not match for %s", table)
		}
	}
	err = pool.QueryRow(ctx, `
        select not exists (
            select from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind in ('r','v','m','p','f')
                and c.relname <> all($1::text[]) and
                (case c.relname
                   when 'goose_db_version' then exists (select from pg_attribute a where a.attrelid = c.oid and a.attnum > 0
                     and has_column_privilege(c.oid, a.attnum, 'SELECT') <> (a.attname in ('id', 'version_id', 'is_applied')))
                   when 'workshop_installation' then exists (select from pg_attribute a where a.attrelid = c.oid and a.attnum > 0
                     and has_column_privilege(c.oid, a.attnum, 'SELECT') <> (a.attname = 'mode'))
                   else has_any_column_privilege(c.oid, 'SELECT')
                 end or has_table_privilege(c.oid, 'DELETE,TRUNCATE,TRIGGER')
                   or has_any_column_privilege(c.oid, 'UPDATE,INSERT,REFERENCES'))
        )
        and exists (select from pg_proc p where p.oid='public.tinkerbin_purge()'::regprocedure
            and has_function_privilege(p.oid, 'EXECUTE')
            and p.prosecdef and pg_get_userbyid(p.proowner)='tinkerbin_host_expiry'
            and p.proconfig=array['search_path=pg_catalog']
            and not exists (select from aclexplode(p.proacl) acl where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'))
        and not exists (select from pg_proc p join pg_namespace n on p.pronamespace=n.oid
            where n.nspname='public' and has_function_privilege(p.oid,'EXECUTE')
                and p.proname not in ('tinkerbin_scope','tinkerbin_session','tinkerbin_admit','tinkerbin_visit','tinkerbin_written','tinkerbin_purge')
                and not exists (select from pg_depend d join pg_extension e on e.oid=d.refobjid
                    where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e' and e.extname='pg_trgm'))
        and (select count(*) from pg_proc p join pg_namespace n on p.pronamespace = n.oid
            where n.nspname = 'public' and p.proname in
                ('tinkerbin_scope','tinkerbin_session','tinkerbin_admit','tinkerbin_visit','tinkerbin_written')
                and p.prosecdef and p.proconfig = array['search_path=pg_catalog']
                and pg_get_userbyid(p.proowner) = 'tinkerbin_host_metadata'
                and has_function_privilege(p.oid, 'EXECUTE')
                and not exists (select from aclexplode(p.proacl) acl where acl.grantee = 0 and acl.privilege_type = 'EXECUTE')) = 5`,
		tables).Scan(&safe)
	if err != nil || !safe {
		return errors.New("hosted database grants or helper functions do not match the manifest")
	}
	return nil
}
