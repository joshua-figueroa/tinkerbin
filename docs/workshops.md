# Workshop copies and hosted workshops

## Save or open a copy

Use **Save a copy** in the hosted workshop banner or in **Settings → Workshop copies** on a self-hosted installation. Open the file through **Open a saved copy**. The preview shows when it was made and the number of components, drawings, projects and ideas it contains. Opening a copy in a current workshop replaces its saved content. Choose **Save current workshop first** to download that revision before replacing it.

A `.tinkerbin` file is UTF-8 JSON. Keep it private if your inventory, notes or project code contain private information. The file contains location stock, project parts and the stock they hold, wiring, project code folders, drawings and historical ideas. Imported records receive new IDs. Self-hosted AI settings stay in the destination database. A browser records when it received the complete download and handed it off. Verify that the file is where you expect it.

Hosted workshops accept copies up to 16 MiB and check drawings for passive SVG. Open larger copies or copies with legacy drawings on a self-hosted installation. On self-host the HTTP limit defaults to 256 MiB. Set `TINKERBIN_HTTP_FILE_BYTES` and `TINKERBIN_EXPORT_TIMEOUT` on the app if you need a different HTTP cap or download deadline. Configure any reverse proxy with compatible upload size, buffering space and timeouts. The lowest limit applies.

### Local backups and restores

These commands use an already migrated self-hosted database. The web service can be stopped. Run one local transfer per installation.

```sh
tinkerbin workshop backup --output /private/backups/bench.tinkerbin
tinkerbin workshop restore --input /private/backups/bench.tinkerbin
```

Restore validates a private staged copy before showing the counts, SHA-256 digest and destination revision. Type `RESTORE` to replace that revision. If the destination changes while you review, the command requires a new invocation. A failed restore rolls back its database changes.

In Compose, use an operator-owned private directory writable by the app container's UID and set the mount path for your installation.

```sh
docker compose run --rm -v /private/backups:/backups tinkerbin workshop backup --output /backups/bench.tinkerbin
docker compose run --rm -v /private/backups:/backups tinkerbin workshop restore --input /backups/bench.tinkerbin
```

The local file budget defaults to 8 GiB (`TINKERBIN_LOCAL_FILE_BYTES`), staged database space to 24 GiB (`TINKERBIN_LOCAL_SCRATCH_BYTES`), and runtime to two hours (`TINKERBIN_LOCAL_TIMEOUT`). Set `TINKERBIN_SCRATCH_DIR` to an operator-owned directory on a filesystem with enough disk space. Mount it in a one-off container if needed. Leave room for the incoming file, its staging indexes, both old and new workshop data, and PostgreSQL WAL. After verifying that no transfer is running, you can remove crash leftovers named `tinkerbin-restore-*`, `tinkerbin-export-*.partial` and `.tinkerbin-backup-*.partial` in the relevant private directories. A backup publishes a new file and refuses to overwrite an existing path.

## Self-hosted upgrade and rollback

1. Stop writes to a database you plan to copy. Save an operator-only PostgreSQL dump using `pg_dump -Fc` with the installation's connection configuration. That database dump includes self-hosted AI credentials.
2. Restore the dump with `pg_restore --no-owner` into a separate PostgreSQL 18 database. Point a separate app instance at the copy. Use a different Compose project and port, or launch the candidate binary with a temporary `DATABASE_URL` and `TINKERBIN_LISTEN_ADDR`. Keep its database, listener and backup paths distinct from the existing installation.
3. Start the candidate against only that copy. Migration 11 creates the permanent workshop and backfills ownership while retaining the existing IDs and AI settings. Compare inventory, location stock and held stock, drawings, projects, code folders and the current AI provider with the old installation. Exercise save and open on this isolated copy before upgrading production.
4. Schedule a maintenance window for the live upgrade, take a fresh dump with application writes stopped, and start the new image against the live database. Keep the pre-upgrade image and dump until you have checked the result.
5. To roll back, stop the new app. Restore the pre-upgrade dump into a separate clean database and point the pre-upgrade image at it. Do not run the old image against migration 11 or use Goose down for this rollback. Keep the migrated database available offline if you need to recover changes made since the upgrade.

Upgrades that still have the legacy single-file columns carry forward custom-named zero-byte sketches. If an earlier release already ran migration 9 and dropped those columns, recover any names lost then from a backup made before that migration.

## Local hosted development

Use Make, Python 3.10 or newer and Docker Compose 2.24.4 or newer on macOS or Linux. Local development requires a local Docker Engine 28 or newer for loopback-only publishing. [Compose overrides](https://docs.docker.com/reference/compose-file/merge/#replace-value) · [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/)

```sh
make dev-hosted
make dev-hosted-logs
make dev-hosted-down
```

`make dev-hosted` builds the checkout and starts the `tinkerbin-dev-hosted` Compose project at <https://localhost:18443>. Caddy publishes TCP 18443 on IPv4 loopback. If another hosted stack already uses that port, stop it before starting this stack. The development project has its own PostgreSQL and Caddy volumes and a dedicated proxy subnet (`172.29.173.0/28`). PostgreSQL, the application and the expiry worker have no published ports.

The first start generates an operator-only environment file at `~/.local/state/tinkerbin/dev-hosted/env`. Down removes the containers and networks while keeping the volumes and environment file. Keep the environment file with the database volume because Postgres provisions its role passwords only on the first start of a fresh volume.

Caddy issues the localhost certificate from its own local CA. After the first start, copy the public root certificate and import it into the trust store used by your development browser. The CA persists in the development Caddy volume.

```sh
docker cp tinkerbin-dev-hosted-caddy-1:/data/caddy/pki/authorities/local/root.crt \
  "$HOME/.local/state/tinkerbin/dev-hosted/root.crt"
```

## Hosted operations

Hosted workshops have no accounts or recovery links. A 14-day browser session renews on recorded visits and user actions. Expired workshops become unavailable immediately and are removed by the expiry worker. Deletion is logical and PostgreSQL vacuum and WAL recycling reclaim disk space. Operator maintenance dumps cover the whole database and serve deployment recovery. The service offers no individual workshop recovery. Host or volume loss can lose all hosted workshops. Save a copy to keep your work. [PostgreSQL vacuuming](https://www.postgresql.org/docs/18/routine-vacuuming.html)

### Private staging

- Start with one app replica, 2 vCPU, 4 GiB RAM and 40 GiB disk. Choose a dedicated staging hostname, point its DNS at Caddy and allow inbound TCP 80 and 443. Configure an ACME contact. Caddy obtains and renews TLS certificates and redirects HTTP. [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https)
- Use the production commands below with a staging hostname on a separate Docker host. The production Compose project is named `tinkerbin-trial`. The init script provisions fresh role credentials on its dedicated volume. Migration runs as the schema owner via its separate login. The runtime and expiry worker each connect with their own restricted login. App readiness must pass before Caddy starts proxying.
- An optional vetted Fritzing library may be mounted using `TINKERBIN_HOSTED_FRITZING_DIR`. Keep it read-only and preserve its CC BY-SA 3.0 attribution. Hosted mode disables vision and AI drawing research. Idea generation and project drafting use a provider key kept in the active tab, and the provider may charge the visitor for requests.
- Exercise the focused launch checks in the hosted workshop design on the private hostname before linking to it publicly. Check invalid and expired sessions, scope isolation, save-first and restore, credential redaction, restart, purge and slow exports through Caddy. Keep a maintenance response available while the app is stopped for incompatible migrations. Roll back an app image only against a schema it supports.

### Production commands

Run these commands from the selected checkout on the Docker host. Use Make, Python 3.10 or newer and Docker Compose 2.24.4 or newer. Fill in an operator-owned environment file with mode `600` outside the checkout using the [hosted environment template](../deploy/hosted/env.example). The default path is `/private/hosted.env`. Set `PROD_ENV_FILE` on each command to use a different path.

Set `TINKERBIN_HOSTED_IMAGE` to a dedicated, buildable image tag and `TINKERBIN_SOURCE_URL` to the HTTPS source URL for that revision. Use a bare hostname for `TINKERBIN_TRIAL_HOST`, an ACME contact, and four distinct database passwords. For an existing deployment, use the credentials already provisioned on its database volume.

| Command | Effect |
| --- | --- |
| `make prod` | Build the checkout, including working-tree changes, and deploy. Use it for the first deployment. |
| `make prod-down` | Take the production stack down and preserve its named volumes, including `tinkerbin-trial_hosted-postgres`. |
| `make prod-logs` | Stream recent and live logs for the hosted stack. Ctrl-C stops following. |
| `make prod-backup` | Dump the running hosted PostgreSQL database in custom format. |
| `make prod-update` | Take a backup, then build and redeploy the current checkout. A failed backup stops the update before the build. Select the desired revision before running this command. |

```sh
make prod-update PROD_ENV_FILE=/srv/private/tinkerbin/hosted.env \
  PROD_BACKUP_DIR=/srv/private/tinkerbin/backups
```

The deploy waits for PostgreSQL, a successful migration, the app and Caddy's proxy health check. After deploying, verify `https://<hostname>/api/health` through the public hostname to check DNS and the ACME certificate. Use a maintenance window for incompatible schema changes and stop writes before taking the pre-upgrade dump if rollback must capture the latest writes.

Backups default to `~/.local/state/tinkerbin/hosted-backups`. An override must name an operator-owned directory with mode `700` outside the checkout. Each successful dump has a unique name and mode `600`. Treat the archives as private workshop data and retain them only as long as deployment recovery requires. A database dump includes the data and schema of `tinkerbin_trial`. Restore into a separate PostgreSQL 18 instance with the hosted roles provisioned first, then check the restored database before switching traffic.

### Limits and monitoring

| Surface | Limit |
| --- | --- |
| Retained workshops | 500 including expired workshops awaiting deletion |
| Content per workshop | 500 components, 100 projects, 2,000 project parts, 200 idea generations, 100 drawings, and a 16 MiB encoded file |
| New workshops | 5/hour per source IP and 50/hour app-wide |
| Ordinary API | 120/minute per workshop and 300/minute per source IP |
| File transfers | 6/minute per workshop and 24/minute per source IP, including previews before signup |
| AI | 1 concurrent and 6/hour per workshop, 4 concurrent app-wide and 20/hour per IP |
| App resources | 12 database connections, 2 file parses and 2 exports, with a 60-second export write deadline |

Use the aggregate application and expiry logs to watch failures, provider responses, purge lag and remaining slots. Watch disk, WAL and connection pressure on the host. Keep operator logs short-lived and reserve room for vacuum and WAL recycling under sustained churn. If disk pressure rises, set `TINKERBIN_WORKSHOP_READ_ONLY=true` for the app and recreate it. Existing workshops can still download copies and make changes that do not increase their encoded storage. Keep the named database volume across ordinary restarts.

Caddy overwrites the forwarding header used for rate limiting and the app trusts it from the fixed proxy address only. If you need to change the private proxy subnet, update the Caddy address and trusted proxy setting together. The serving process remains in the trust boundary because it binds the workshop scope for each transaction. [PostgreSQL row security](https://www.postgresql.org/docs/18/ddl-rowsecurity.html)
