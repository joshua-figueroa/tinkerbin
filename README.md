# Tinkerbin

A self-hosted inventory for your electronics parts. It keeps track of what you own and suggests projects you can build with it.

- **Components:** quantities, storage locations, specs and fuzzy search.
- **Ideas:** AI project suggestions that use the parts you have, plus up to two you'd need to buy.
- **Projects:** a parts list that takes from and returns to your stock, a [Wokwi](https://wokwi.com) wiring diagram you can rearrange and add parts to on a canvas, code and notes.

Planned: adding parts from a photo, a bench camera, voice, and a dashboard for finished builds. The Python service in `vision/` is a placeholder for the camera and voice work.

## Run it

You need Docker and a PostgreSQL 18 database.

```bash
git clone https://github.com/joshua-figueroa/tinkerbin.git
cd tinkerbin
cp .env.example .env    # then set DATABASE_URL to your database
docker compose up -d
```

If Postgres runs on the same machine under Docker Desktop, use `host.docker.internal` instead of `localhost` in `DATABASE_URL`.

**Upgrading from a version that included Postgres?** Before you pull, save your data with `docker compose exec -T postgres pg_dump -U tinkerbin -Fc tinkerbin > tinkerbin.dump`, then load it into the new database with `pg_restore --no-owner -d "<your DATABASE_URL>" tinkerbin.dump`.

Open <http://localhost:8080>.

**Self-hosted Tinkerbin has no login.** Anyone who can reach port 8080 can use it, so keep it on a network you trust.

In **Settings → Workshop copies**, save or open a `.tinkerbin` file with inventory, drawings, projects and idea history. [Workshop transfer, upgrade and recovery guide](docs/workshops.md)

The optional hosted mode uses a separate database and gives each browser its own private workshop, deleted after 14 days without a visit. Use `make dev-hosted` to try it locally over HTTPS. [Local HTTPS setup](docs/workshops.md#local-hosted-development) · [Production commands and operating limits](docs/workshops.md#hosted-operations)

## AI setup

Ideas is optional. To use it, add your own Anthropic, OpenAI or Google Gemini API key in **Settings**.

- Generating ideas sends your prompt and the names, categories, part numbers and quantities of up to 80 in-stock components to that provider. Nothing is sent until you click the button, and there is no telemetry.
- Keys are stored unencrypted in Postgres, so treat database backups as secrets.

## Part drawings

Wiring diagrams can show your parts as they really look, with their real pins, using drawings from [Fritzing](https://fritzing.org)'s part library. It's optional. To download the library (about 30 MB, 370 MB on disk):

```bash
make fritzing-parts
```

With Docker, run it before `docker compose up -d`; on Linux, Docker otherwise creates the folder owned by root.

Open a component and search under **Drawing**. If the library doesn't have your part, import a `.fzpz` file instead, such as one shared on the [Fritzing forum](https://forum.fritzing.org). To use the drawing on an existing diagram, edit the wiring, select a box and pick the component it stands for. New AI drafts use your drawings and their pin names, so those pin names are sent to your AI provider along with the parts list.

Searches stay on your machine. Check the pins against your actual part before wiring it. Fritzing's drawings are licensed [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) and aren't included in this repository.

## Idea history

Startup migration `00006` assigns stable IDs to existing ideas. Each successful, nonempty generation is stored in Postgres with its timestamp and original part details. History excludes the mood, credentials and raw provider response.

Open **Ideas** to browse past batches even without an AI provider or stocked components. **Save as project** copies an idea into Projects. **Delete idea** permanently removes the selected idea from history after confirmation. Saved projects and stock are unaffected.

History entries include an ID for each idea. `DELETE /api/ideas/history/{generationId}/ideas/{ideaId}` returns 204 even if the idea is already absent, or 400 for malformed UUIDs. Empty batches remain as pagination anchors and are hidden from history.

## Development

You need Go 1.25+, Node 24+ with pnpm, Python 3.12+ with [uv](https://docs.astral.sh/uv/), and PostgreSQL 18 with its programs (`initdb`, `pg_ctl`) on your `PATH`. The tests start their own temporary Postgres.

Build the web UI once first, because the Go server embeds it and won't compile without it:

```bash
pnpm --dir web install
make build-web
```

On macOS with Homebrew, `make dev` then installs and starts Postgres, the Go server and Vite. Otherwise, start Postgres yourself and:

```bash
cp .env.example .env    # set DATABASE_URL if yours differs
make dev-server    # Go API on :8080
make dev-web       # web UI on :5173, in a second terminal
```

`make test` runs all the tests.

### UI conventions

- **Look like a parts drawer.** Prefer something from the workbench (drawers, paper labels, resistor bands) to a stock control. The project tabs are the example: a row of drawers, each labelled with what it holds.
- **Make a state look deliberate.** If the selected item changes size or position, change it enough that it can't be mistaken for a misalignment. Don't rely on colour alone.
- **Animate wherever something changes.** Opening, closing, selecting, adding and removing should all show what moved.
- **Keep animation lightweight.** Use CSS transitions of about 200 ms, with no animation library. Prefer `transform` and `opacity`; animate size only on small elements. Never make anyone wait for an animation to finish. Everything must still work with "reduce motion" on, which `web/src/index.css` handles for CSS animations and transitions. Pages, tab panels and messages animate in on their own; for the rest, use the classes in `web/src/lib/motion.ts`.
- **Show the resistor for every wait.** `LoadingStatus` is the only loading indicator: the animated resistor next to text that says what is waiting.
- **Show a pointer cursor** on anything clickable. `web/src/index.css` does this for buttons, tabs and menu items.
- **Give content room.** 32px above a page title, 24px between sections, 16px inside one. A panel's actions go in a header strip on the panel.
- **Use the colour tokens** in `web/src/index.css`, and check both themes and a 360px wide screen.

### Logs

The server logs JSON, or readable text under `make dev`. Set `TINKERBIN_LOG_LEVEL` (`debug`, `info`, `warn` or `error`) and `TINKERBIN_LOG_FORMAT` (`json` or `text`) to change that. `debug` adds health checks, web UI files and the reason the vision service is offline.

Every line logged during a request has a `request_id`, which is also in the response's `X-Request-ID` header. To see everything one request logged:

```bash
docker compose logs tinkerbin | grep <request id>
```

## Licence

[AGPL-3.0-only](LICENSE), © 2026 Joshua Figueroa.
