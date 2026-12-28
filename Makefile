.PHONY: db-up db-down generate dev-server dev-web dev-vision test test-go test-web test-vision build-web build

db-up:
	docker compose up -d postgres

db-down:
	docker compose down

generate:
	go tool sqlc generate -f internal/database/sqlc.yaml
	go tool buf generate

dev-server:
	set -a; [ ! -f .env ] || . ./.env; set +a; go run ./cmd/tinkerbin

dev-web:
	pnpm --dir web dev

dev-vision:
	cd vision && PYTHONPATH=gen uv run python -m tinkerbin_vision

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
