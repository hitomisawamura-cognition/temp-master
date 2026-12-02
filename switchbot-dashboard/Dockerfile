# ---- Stage 1: build the React/Vite frontend ----
FROM node:20-alpine AS frontend
WORKDIR /frontend

# Empty = same-origin API (served by this FastAPI app). Override per deploy, e.g. in fly.toml [build.args].
ARG VITE_API_URL=""
ARG VITE_DISPLAY_NAMES=""
ENV VITE_API_URL=$VITE_API_URL \
    VITE_DISPLAY_NAMES=$VITE_DISPLAY_NAMES

COPY switchbot-frontend/package.json switchbot-frontend/package-lock.json ./
RUN npm ci

COPY switchbot-frontend/ ./
RUN npm run build

# ---- Stage 2: backend runtime (serves the built frontend) ----
FROM python:3.12-slim
WORKDIR /app

ARG VITE_API_URL=""
ENV VITE_API_URL=$VITE_API_URL

# Install poetry
RUN pip install --no-cache-dir poetry==1.8.5

# Copy and install backend dependencies
COPY switchbot-backend/pyproject.toml switchbot-backend/poetry.lock ./
RUN poetry config virtualenvs.create false && \
    poetry install --only main --no-root --no-interaction --no-ansi

# Copy backend application code
COPY switchbot-backend/app/ ./app/

# Vite dist/ output served at /
COPY --from=frontend /frontend/dist/ ./static/

RUN useradd --uid 10001 --create-home appuser && \
    mkdir -p /data && chown appuser:appuser /data
USER appuser

EXPOSE 8000

CMD ["fastapi", "run", "app/main.py", "--host", "0.0.0.0", "--port", "8000"]
