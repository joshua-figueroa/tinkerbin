# Tinkerbin

**What can I build with what's already in my parts bin?**

Tinkerbin is a self-hosted portal for hardware tinkerers. Catalogue the components you own (Arduino boards, sensors, modules, passives), and let AI suggest projects built from parts you actually have. Plan each project with a parts list, wiring diagram and code, and eventually point a camera at your workbench and ask it what it sees.

> **Status:** component inventory is available; project ideas, workspace planning and bench vision are still in development.

## Features

Available and planned features:

- [x] **Inventory:** components with quantities, categories, locations, specs and fuzzy search
- [ ] **Project ideas:** AI suggestions limited to your inventory, or needing only one or two extra parts
- [ ] **Project workspace:** a parts list that deducts from inventory, a Wokwi-compatible wiring diagram, code and notes
- [ ] **Snap to add:** photograph a part, or a pile of parts, to identify and catalogue them
- [ ] **Device dashboard:** your finished builds report back over MQTT
- [ ] **Bench camera:** live detection of the parts on your workbench
- [ ] **Voice assistant:** "Hey Tinkerbin, do I have a relay module?"

## Principles

- **Self-hosted.** It runs on your own machine, a Raspberry Pi or a home server. There's no hosted service.
- **Private.** No analytics or telemetry, and no account needed.
- **Bring your own key.** AI features use your own API key. Your inventory only leaves your machine in the requests you choose to make.
- **Optional extras.** The camera and voice features are a separate, optional service. The core app works without them.

## Architecture

```
Browser (React) ──▶ tinkerbin (Go) ──▶ PostgreSQL
                         │
                         └──gRPC──▶ tinkerbin-vision (Python, optional)
```

- **Go server:** the API, AI reasoning, data, and the web UI embedded in a single binary.
- **PostgreSQL:** inventory and projects. Uses `pg_trgm` for fuzzy search, with `pgvector` planned for semantic search.
- **Vision service (Python):** camera, object detection, OCR and voice. It holds no state and connects over a shared protobuf contract.

## Running it

Requires Docker.

```bash
docker compose up -d                       # core app + Postgres
TINKERBIN_VISION_ADDR=vision:50051 docker compose --profile vision up -d  # also start the vision service
```

Then open <http://localhost:8080>.

## Development

Requirements: Go 1.25+, Node 24+ with pnpm, Python 3.12+ with [uv](https://docs.astral.sh/uv/), and Docker.

```bash
make db-up        # Postgres in Docker
make generate     # sqlc + protobuf code generation
make dev-server   # Go API on :8080
make dev-web      # Vite on :5173 (proxies /api)
make test         # all test suites
```

On macOS with Homebrew you can develop without the Docker database. One command installs and starts Postgres if needed, creates the database, and runs both dev servers:

```bash
make dev            # Postgres + Go API on :8080 + Vite on :5173
make db-down-local  # stop the Homebrew Postgres
```

The two servers run side by side in [mprocs](https://github.com/pvolok/dekit) (installed with Homebrew if missing). Use `j`/`k` to switch between them, `r` to restart the selected one, and `q` or Ctrl-C to stop both.

`make test` still needs Docker, because the database tests start a throwaway Postgres container.

Code-generation tools (`sqlc`, `goose`, `buf`) are pinned in `go.mod` and run with `go tool`, so there's nothing extra to install globally.

## Project ideas

Open **Settings**, choose an AI provider and paste its API key. Changes apply straight away. Leave the model blank to use the default, or choose **Off** to disable Ideas.

| Provider | Default model | Live verification |
| --- | --- | --- |
| Anthropic Claude | `claude-sonnet-5-6` | Untested |
| OpenAI | `gpt-6.1-terra` | Untested |
| Google Gemini | `gemini-4-neon` | Untested |

Keys are stored unencrypted in the Tinkerbin database, so treat database backups as secrets. After saving, the server only sends the browser a masked key showing the last four characters. Tinkerbin has no login, so anyone who can reach it on your network can use, replace or remove the key.

For development, set `TINKERBIN_FAKE_AI=true` and restart the server to get deterministic sample ideas with no key or provider traffic.

Open **Ideas**, optionally add a mood, and choose a purchase allowance of zero, one or two units. Generation sends the mood, allowance and a category-balanced selection of in-stock component names, categories, part numbers and quantities to the selected provider. The selection uses temporary references and is capped at 80 rows and 24 KiB of inventory. Results are valid against the stock at submission. Each card describes an alternative project and does not reserve stock.

## Licence

Tinkerbin is free software under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only), © 2026 Joshua Figueroa.

You can use, change and share it. If you distribute a changed version, or let other people use one over a network, you must offer them its source code under the same licence.
