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

# The parts of Fritzing's library that Tinkerbin reads, at a fixed commit: part files and breadboard
# drawings. CC BY-SA 3.0, so its licence and README travel with it.
FROM alpine:3.22 AS fritzing-parts
ARG FRITZING_PARTS_COMMIT=27535f2fd02097be9bed229b75aa8e9be282a4a0
RUN apk add --no-cache git \
    && git init -q /src && cd /src \
    && git remote add origin https://github.com/fritzing/fritzing-parts.git \
    && git fetch -q --depth 1 origin "$FRITZING_PARTS_COMMIT" \
    && git checkout -q FETCH_HEAD \
    && mkdir /library \
    && cp -R core contrib LICENSE.txt README.md /library/ \
    && for folder in core contrib obsolete; do \
         mkdir -p "/library/svg/$folder" && cp -R "svg/$folder/breadboard" "/library/svg/$folder/"; \
       done

# For a host with nowhere to mount the library from, such as Fly.io: `--target with-fritzing-parts`.
FROM gcr.io/distroless/static-debian12:nonroot AS with-fritzing-parts
COPY --from=go-build /tinkerbin /tinkerbin
COPY --from=fritzing-parts /library /app/data/fritzing-parts
WORKDIR /app
EXPOSE 8080
ENTRYPOINT ["/tinkerbin"]

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=go-build /tinkerbin /tinkerbin
# Fritzing's part library is mounted at data/fritzing-parts in here.
WORKDIR /app
EXPOSE 8080
ENTRYPOINT ["/tinkerbin"]
