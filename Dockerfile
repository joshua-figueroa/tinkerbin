FROM node:24-alpine AS web-build
WORKDIR /src
RUN corepack enable && corepack prepare pnpm@10.33.4 --activate
COPY web/package.json web/pnpm-lock.yaml ./web/
RUN pnpm --dir web install --frozen-lockfile
COPY web ./web
RUN pnpm --dir web build

FROM golang:1.25-alpine AS go-build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=web-build /src/web/dist ./web/dist
RUN CGO_ENABLED=0 go build -o /tinkerbin ./cmd/tinkerbin

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=go-build /tinkerbin /tinkerbin
# Fritzing's part library is mounted at data/fritzing-parts in here.
WORKDIR /app
EXPOSE 8080
ENTRYPOINT ["/tinkerbin"]
