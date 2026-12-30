.PHONY: dev db-up db-down db-up-local db-down-local generate dev-server dev-web dev-vision fritzing-parts test test-go test-web test-vision build-web build
.PHONY: dev-hosted dev-hosted-down dev-hosted-logs prod prod-down prod-logs prod-backup prod-update

POSTGRES_FORMULA := postgresql@18

# One command for local development without Docker (macOS + Homebrew):
# Postgres, then the Go server and the Vite dev server side by side in mprocs
# (see mprocs.yaml). Press q or Ctrl-C to stop both servers; Postgres keeps
# running until `make db-down-local`.
dev: .env db-up-local
	@command -v mprocs >/dev/null || brew install dekit
	@mprocs

dev-hosted dev-hosted-down dev-hosted-logs prod prod-down prod-logs prod-backup prod-update:
	@python3 deploy/hosted/manage.py $@

# Only runs when .env is missing, so it never overwrites an existing one.
.env:
	cp .env.example .env

db-up:
	docker compose up -d postgres

db-down:
	docker compose down

# Installs and starts Postgres with Homebrew, then creates the role and database.
# Safe to re-run: every step is skipped if it's already done.
db-up-local:
	@brew list $(POSTGRES_FORMULA) >/dev/null 2>&1 || brew install $(POSTGRES_FORMULA)
	@if lsof -nP -iTCP:5432 -sTCP:LISTEN -Fc | grep '^c' | grep -qv '^cpostgres'; then \
		echo "Port 5432 is in use by something else. If it's the Docker database, run 'make db-down' first."; \
		exit 1; \
	fi
	@brew services start $(POSTGRES_FORMULA)
	@set -e; \
	export PATH="$$(brew --prefix $(POSTGRES_FORMULA))/bin:$$PATH" PGHOST=localhost PGPORT=5432; \
	attempts=0; \
	until pg_isready -q; do \
		attempts=$$((attempts + 1)); \
		if [ $$attempts -ge 30 ]; then echo "Postgres did not start within 30 seconds."; exit 1; fi; \
		sleep 1; \
	done; \
	psql -d postgres -tAc "select 1 from pg_roles where rolname = 'tinkerbin'" | grep -q 1 \
		|| psql -d postgres -qc "create role tinkerbin login password 'tinkerbin'"; \
	psql -d postgres -tAc "select 1 from pg_database where datname = 'tinkerbin'" | grep -q 1 \
		|| createdb -O tinkerbin tinkerbin; \
	echo "Postgres is ready on localhost:5432."

db-down-local:
	brew services stop $(POSTGRES_FORMULA)

generate:
	go tool sqlc generate -f internal/database/sqlc.yaml
	go tool buf generate

dev-server:
	set -a; [ ! -f .env ] || . ./.env; set +a; TINKERBIN_LOG_FORMAT=$${TINKERBIN_LOG_FORMAT:-text} go run ./cmd/tinkerbin

dev-web:
	pnpm --dir web dev

dev-vision:
	cd vision && PYTHONPATH=gen uv run python -m tinkerbin_vision

# Optional: copies Fritzing's part library (about 30 MB to download, 370 MB on disk) so component
# drawings can be searched on this machine. Run it again to update. The artwork is CC BY-SA 3.0.
FRITZING_PARTS_DIR := data/fritzing-parts

fritzing-parts:
	@if [ -d $(FRITZING_PARTS_DIR)/.git ]; then \
		git -C $(FRITZING_PARTS_DIR) fetch --depth 1 origin HEAD && git -C $(FRITZING_PARTS_DIR) reset -q --hard FETCH_HEAD; \
	else \
		git clone --depth 1 https://github.com/fritzing/fritzing-parts.git $(FRITZING_PARTS_DIR); \
	fi
	@echo "Fritzing parts are ready in $(FRITZING_PARTS_DIR). Restart the server if it is running."

test-go:
	go test ./...

test-web:
	pnpm --dir web test -- --run

test-vision:
	cd vision && uv run pytest

test: test-go test-web test-vision

build-web:
	pnpm --dir web build

build: build-web
	go build -o bin/tinkerbin ./cmd/tinkerbin
