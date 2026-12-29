# Tinkerbin

A self-hosted inventory for your electronics parts. It keeps track of what you own and suggests projects you can build with it.

- **Components:** quantities, storage locations, specs and fuzzy search.
- **Ideas:** AI project suggestions that use the parts you have, plus up to two you'd need to buy.
- **Projects:** a parts list that takes from and returns to your stock, a [Wokwi](https://wokwi.com) wiring diagram you can rearrange and add parts to on a canvas, code and notes.

Planned: adding parts from a photo, a bench camera, voice, and a dashboard for finished builds. The Python service in `vision/` is a placeholder for the camera and voice work.

## Run it

You need Docker.

```bash
git clone https://github.com/joshua-figueroa/tinkerbin.git
cd tinkerbin
docker compose up -d
```

Open <http://localhost:8080>.

**Tinkerbin has no login.** Anyone who can reach port 8080 can use it, so keep it on a network you trust.

## AI setup

Ideas is optional. To use it, add your own Anthropic, OpenAI or Google Gemini API key in **Settings**. None of the three has been verified against its live API yet.

- Generating ideas sends your prompt and the names, categories, part numbers and quantities of up to 80 in-stock components to that provider. Nothing is sent until you click the button, and there is no telemetry.
- Keys are stored unencrypted in Postgres, so treat database backups as secrets.

## Idea history

Startup migration `00006` assigns stable IDs to existing ideas. Each successful, nonempty generation is stored in Postgres with its timestamp and original part details. History excludes the mood, credentials and raw provider response.

Open **Ideas** to browse past batches even without an AI provider or stocked components. **Save as project** copies an idea into Projects. **Delete idea** permanently removes the selected idea from history after confirmation. Saved projects and stock are unaffected.

History entries include an ID for each idea. `DELETE /api/ideas/history/{generationId}/ideas/{ideaId}` returns 204 even if the idea is already absent, or 400 for malformed UUIDs. Empty batches remain as pagination anchors and are hidden from history.

## Development

You need Go 1.25+, Node 24+ with pnpm, Python 3.12+ with [uv](https://docs.astral.sh/uv/), and Docker for the tests.

Build the web UI once first, because the Go server embeds it and won't compile without it:

```bash
pnpm --dir web install
make build-web
```

On macOS with Homebrew, `make dev` then starts Postgres, the Go server and Vite. Otherwise:

```bash
cp .env.example .env
make db-up         # Postgres in Docker
make dev-server    # Go API on :8080
make dev-web       # web UI on :5173, in a second terminal
```

`make test` runs all the tests. Set `TINKERBIN_FAKE_AI=true` in `.env` to get sample ideas without an API key.

## Licence

[AGPL-3.0-only](LICENSE), © 2026 Joshua Figueroa.
