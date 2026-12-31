# Tinkerbin

A self-hosted portal for hardware tinkerers. Catalogue the electronics components you own (Arduino boards, sensors, modules, passives), get AI-suggested projects built from what's actually in your bin, plan each project with a wiring diagram, and — later — point a camera at your bench and talk to it.

Open source. Self-hosted. Bring your own AI key. Nobody's inventory leaves their own machine except the requests they choose to send to their own AI provider.

---

## Shared values

- **Self-hosted by default.** A normal install runs one login-free workshop on a trusted network. Hosted workshops explicitly opt in to isolated browser sessions, expiring data and a separately provisioned database. Neither mode has accounts.
- **Privacy-first.** No analytics, no telemetry, no third-party crash reporting. If a dependency phones home, disable it or don't adopt it.
- **Bring your own key.** Self-hosted keys are configured in Settings and stored unencrypted in Postgres. Hosted keys live in tab memory and travel only with idea and project draft requests. Never hard-code or log keys. Return only masked values from self-hosted settings.
- **Optional features stay optional.** The vision service, camera and voice are add-ons. The core app must work with them switched off.
- **Readable code over clever code.** Verbose names beat terse ones. Future-me is the primary audience.
- **Test what breaks.** Unit tests for logic, integration tests against a real Postgres. Table-driven where it fits. No tests for boilerplate.

---

## Architecture

```
Browser (React SPA) ──HTTP/JSON + WebSocket──▶ tinkerbin (Go) ──pgx──▶ PostgreSQL
                                                    │
                                                    └──gRPC (Connect client)──▶ tinkerbin-vision (Python, optional)
```

| Component | Owns | Never does |
|---|---|---|
| **Go server** (`cmd/`, `internal/`) | Postgres, HTTP API, AI reasoning + tool calls, WebSockets, MQTT broker (later), serving the embedded web UI | ML inference |
| **Web UI** (`web/`) | Presentation and interaction | Business rules that must hold — validate again in Go |
| **Vision service** (`vision/`) | Camera/mic capture, detection, OCR, speech-to-text, text-to-speech | Touching Postgres, calling the LLM for reasoning, holding state |
| **Contract** (`proto/`) | The only interface between Go and Python | — |

Rules that follow from this:

- **Go is the single source of truth.** Python is stateless perception: pixels/audio in, structured data out.
- **Every swappable service sits behind a Go interface** (`VisionClient`, later `Assistant`, `ProjectSuggester`). Real, fake and "unavailable" implementations are chosen at startup from config. Tests and local dev use the fakes.
- **The `.proto` file is the contract.** Change it first, regenerate both sides with `make generate`, then implement. Never hand-edit generated code.
- **If the vision service is down, the app degrades, it doesn't fail.** Vision-dependent UI shows an offline state; everything else keeps working.

---

## Repository layout

```
tinkerbin/
├── cmd/tinkerbin/            ← Go entry point
├── internal/
│   ├── config/               ← env-var config
│   ├── database/             ← pgx pool, embedded goose migrations, sqlc queries + generated code
│   ├── inventory/            ← components domain: types, validation, repository
│   ├── drawings/             ← component drawings (SVG + pins) shown on wiring diagrams
│   ├── fritzing/             ← reads Fritzing parts: .fzpz files and the local part library
│   ├── httpapi/              ← HTTP handlers, JSON encoding, error mapping
│   ├── settings/             ← AI provider, API keys and model chosen on the Settings page
│   ├── logging/              ← slog setup: format, level and request IDs
│   ├── buildinfo/            ← app version and copyright (set the version here when releasing)
│   ├── vision/               ← VisionClient interface + gRPC/unavailable implementations
│   └── gen/                  ← generated protobuf/Connect Go code (do not edit)
├── web/                      ← React + Vite + TypeScript; web/embed.go embeds web/dist into the binary
├── proto/vision/v1/          ← gRPC contract shared by Go and Python
├── vision/                   ← Python vision service (uv project; generated code in vision/gen)
├── docs/                     ← design notes and implementation plans
├── docker-compose.yml
└── Makefile
```

One Go module at the repo root: `github.com/joshua-figueroa/tinkerbin`.

---

## Tech stack

**Go server** (Go 1.25)
- HTTP: standard library `net/http` (method + path patterns). No web framework.
- Database: PostgreSQL via `jackc/pgx/v5` (pgxpool). Queries written in SQL and generated with `sqlc`. Migrations with `goose`, embedded in the binary and run on startup.
- RPC: `connectrpc.com/connect` client speaking the gRPC protocol to the Python service.
- Code-gen tools (`sqlc`, `goose`, `buf`, `protoc-gen-go`, `protoc-gen-connect-go`) are pinned as `tool` directives in `go.mod` and run with `go tool <name>` — no global installs.
- Tests: `testing`, with a throwaway local Postgres from `internal/database/databasetest` for anything touching the database. It needs the PostgreSQL 18 programs on `PATH`, not Docker.

**Web UI**
- React + Vite + TypeScript (strict). pnpm.
- TanStack Router (code-based routes), TanStack Query for server state, Tailwind CSS v4.
- shadcn components live in `web/src/components/ui/`. Add them with the shadcn CLI (`pnpm dlx shadcn@latest add <name>` from `web/`), never by hand; theme them through the CSS variables in `web/src/index.css`.
- Fonts (Archivo, Azeret Mono) are bundled from `@fontsource-variable` packages. Nothing loads from a third party at runtime.
- Tests: Vitest + Testing Library.
- Not Next.js — there is no Node server in production. The built SPA is embedded in the Go binary with `//go:embed`.

**Vision service** (Python 3.12+)
- `uv` for environments and dependencies. `grpcio` + `grpcio-health-checking` server.
- Tests: `pytest`. Lint/format: `ruff`.

**Database**: PostgreSQL 18. Extensions as features need them: `pg_trgm` (fuzzy search, from day one), `pgvector` (semantic search, later), TimescaleDB (device telemetry, maybe later).

**Deployment**: The default Compose file runs self-hosted Tinkerbin against a supplied PostgreSQL 18 database. Vision stays behind its optional profile. The separate hosted Compose file provisions its own PostgreSQL, migrations, a restricted runtime, an expiry worker and Caddy. See [Workshop copies and hosted workshops](docs/workshops.md).

---

## Commands

```bash
make dev            # Homebrew Postgres + Go server + Vite (macOS)
make dev-hosted     # isolated hosted stack on https://localhost:18443
make prod           # build and deploy the hosted production stack
make db-up-local    # start Homebrew Postgres and create the dev database
make generate       # sqlc + buf (Go and Python stubs)
make dev-server     # run the Go server against the dev database
make dev-web        # Vite dev server on :5173, proxies /api to :8080
make dev-vision     # run the Python vision service locally (needs camera access on macOS, so not in Docker)
make fritzing-parts # download Fritzing's part library into data/ (optional; CC BY-SA, never commit it)
make test           # Go + web + Python tests
make build          # build web, then the Go binary with the UI embedded
```

---

## Coding rules

### Comments
- Don't add unnecessary comments. Code full of them reads as AI slop.
- Comment only what the code can't say: why it's done this way, a browser or library quirk, an invariant. Never narrate what the next line does or restate a name.
- Prefer a better name to a comment. Keep the ones that remain to a line where possible.

### Go
- No `panic` in production paths. Return errors; wrap with `fmt.Errorf("doing x: %w", err)`.
- `context.Context` is the first parameter of anything that does I/O.
- Domain errors are sentinel values in the domain package (`inventory.ErrNotFound`, `inventory.ErrInsufficientQuantity`) and are mapped to HTTP status codes in `httpapi` only.
- Handlers stay thin: decode → validate → call domain → encode.
- Use `log/slog` for logging. During a request use the `Context` variants (`slog.ErrorContext(r.Context(), …)`), which add the request ID, and log the cause as `"error", err`. Never log API keys, image bytes, or full request bodies.

### Database
- Primary keys: `uuid` with `default gen_random_uuid()`.
- Timestamps: `timestamptz`, never `timestamp`.
- Enforce invariants in the schema too: `check` constraints and foreign keys, not just Go validation.
- Every schema change is a new goose migration. Never edit a migration that has been committed.
- Write queries in `internal/database/queries/*.sql`; run `make generate`; never hand-edit sqlc output.

### TypeScript
- `strict: true`. No `any`, no non-null assertions (`!`) without a comment explaining the invariant.
- All server calls go through `web/src/api/`. Components don't call `fetch` directly.
- JSON field names are `snake_case` on the wire, matching the Go API.

### Python
- Type hints everywhere. `ruff check` and `ruff format` clean.
- The service must start and pass health checks with no camera attached.

---

## Visual design

The UI follows the "parts drawer" direction: a light bench-mat background, label-paper surfaces, resistor colour bands as the category system, Archivo for text and Azeret Mono for part numbers, locations, quantities and specification values. Sentence case, 4px corners, borders instead of shadows.

There is a light and a dark theme, switched from the header and remembered in the browser (`web/src/lib/theme.ts`); with no choice made it follows the operating system. Both palettes are in `web/src/index.css`. Part drawings and wiring diagrams sit on a `.drawing-paper` surface, which stays pale in the dark theme because the drawings are made for a white page. Use the tokens, never `text-white` or a fixed colour, so a new screen works in both themes.

### Motion and loading

- **The resistor is the app's one loading animation.** Every wait shows `LoadingStatus` (`web/src/components/LoadingStatus.tsx`), which pairs the animated resistor with text that says what is waiting. No spinners, skeletons or bare "Loading…" text. Use `size="inline"` inside a button, `"hero"` for a wait that fills a panel.
- **A quick wait shows nothing.** Most saves finish in a few milliseconds, and showing each one makes the page flicker. `LoadingStatus` stays hidden for its first 250 ms and disabled controls wait as long before they dim, so don't add your own "saving" flags that flip the UI for a moment. In a button, pass the usual label as `instead` so the text doesn't swap.
- **Animate wherever something changes**, and keep it lightweight: CSS only, about 200 ms, `transform` and `opacity` where possible, no animation library, and nothing anyone has to wait for.
- `web/src/index.css` already animates pages, tab panels and `role="alert"`/`role="status"` messages as they appear, eases hover and focus changes, and gives everything clickable a pointer cursor. Don't repeat those per component.
- For anything else that appears, use the classes in `web/src/lib/motion.ts`: `appear` for new content, `fadeIn` for table and list rows, `overlayMotion` and `dialogMotion` for Radix dialogs.
- "Reduce motion" switches all of it off in `index.css`; nothing may depend on an animation finishing.
- A selected or changed state must look deliberate: change it enough that it can't be mistaken for a misalignment, and never by colour alone.

### Spacing

Give content room: 32px between the header and a page title, 24px between the sections of a page, 16px inside a section. Toolbars for a panel (the diagram's "Edit diagram", the code panel's "Files") sit in a header strip on the panel, not floating above it.

The exact colours, type, copy and breakpoints are in `docs/superpowers/specs/2026-12-28-ui-design-pass-design.md` (a local working note, not committed). The tokens themselves are in `web/src/index.css`, and the category-to-band mapping is in `web/src/lib/categoryBands.ts`. New screens reuse those rather than introducing new colours.

---

## Commit conventions

[Commitizen](https://commitizen-tools.github.io/commitizen/) style (Conventional Commits): `type(scope): subject`. Keep the subject short, in the imperative mood and lower case, with no full stop.

**Types**

- `feat`: a new feature
- `fix`: a bug fix
- `docs`: documentation only
- `style`: formatting that doesn't change behaviour (a visual change to the UI is `feat` or `fix`)
- `refactor`: a code change that neither fixes a bug nor adds a feature
- `perf`: a performance improvement
- `test`: adding or correcting tests
- `build`: dependencies, Docker or the Makefile
- `ci`: GitHub Actions
- `chore`: anything else that doesn't touch the app's code

**Scopes:** `server`, `web`, `vision`, `proto`. Leave the scope out for cross-cutting work.

Mark a breaking change with `!` before the colon and explain it in a `BREAKING CHANGE:` footer.

Examples: `feat(server): add component quantity adjustment endpoint`, `fix(web): keep unsaved text when a refresh fails`, `build: add docker compose for the vision service`.

Don't commit without the user's go-ahead unless they've explicitly said you can. Never add a `Co-Authored-By: Claude` trailer.

---

## Licence

Tinkerbin is **AGPL-3.0-only** (`LICENSE`). Dependencies and models must be compatible with it: MIT, BSD, Apache-2.0, MPL-2.0, GPL-3.0 and AGPL-3.0 (e.g. Ultralytics YOLO) are fine. GPL-2.0-only, non-commercial and source-available licences are not. Check a model's weights as well as its code.

---

## When in doubt

- Prefer the smallest change that solves the problem.
- Ask rather than guess if a requirement is ambiguous.
- Implementation plans live in `docs/superpowers/plans/`. Follow the active plan; don't expand its scope.
