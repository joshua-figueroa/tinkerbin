FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.11.19 /uv /uvx /bin/
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
COPY gen ./gen
RUN uv sync --frozen --no-dev
ENV PYTHONPATH=/app/gen
EXPOSE 50051
CMD ["uv", "run", "python", "-m", "tinkerbin_vision"]
