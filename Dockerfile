# GharSaathi: one container serving the website and the API (FastAPI + Gemini Live bridge).

# ---------- website ----------
FROM node:23-slim AS web
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.ts tsconfig.json ./
COPY public ./public
COPY src ./src
RUN npm run build

# ---------- runtime ----------
FROM python:3.13-slim
RUN pip install --no-cache-dir --disable-pip-version-check uv==0.11.29
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy
WORKDIR /app
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
# Headless Chromium for the browser agent, in a path the non-root user can read.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 \
 && /app/.venv/bin/playwright install --with-deps --only-shell chromium \
 && rm -rf /var/lib/apt/lists/*
COPY backend/app ./app
COPY extension ./extension
COPY --from=web /web/dist ./static
RUN useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin gharsaathi \
 && mkdir -p /app/data && chown 10001:10001 /app/data

ENV PATH=/app/.venv/bin:$PATH \
    PORT=8080 \
    GHARSAATHI_STATIC_DIR=/app/static \
    GHARSAATHI_HELPER_DIR=/app/extension \
    GHARSAATHI_DB=/app/data/gharsaathi.db \
    GHARSAATHI_AGENT_PROFILE_DIR=/app/data/browser-profiles
USER 10001
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen(f\"http://127.0.0.1:{os.environ.get('PORT', '8080')}/api/health\", timeout=2)"]
CMD ["sh", "-c", "exec uvicorn app.main:create_app --factory --host 0.0.0.0 --port \"$PORT\" --proxy-headers --forwarded-allow-ips '*'"]
