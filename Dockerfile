# Stage 1: build
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
# Install production deps + minimal build tools only (skips wrangler/workerd devDeps)
RUN npm ci --omit=dev --no-audit --no-fund \
  && npm install --no-save --no-audit --no-fund tsup typescript

COPY tsconfig.json ./
COPY src ./src
RUN npm run build \
  && npm prune --omit=dev

# Stage 2: runtime
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8787
ENV DATABASE_URL=file:/data/health.db

# Create non-root user and persistent data dir
RUN addgroup -S healthhub && adduser -S healthhub -G healthhub \
  && mkdir -p /data \
  && chown -R healthhub:healthhub /data /app

COPY --from=builder --chown=healthhub:healthhub /app/package.json ./
COPY --from=builder --chown=healthhub:healthhub /app/node_modules ./node_modules
COPY --from=builder --chown=healthhub:healthhub /app/dist ./dist
COPY --from=builder --chown=healthhub:healthhub /app/src/db/migrations ./src/db/migrations

USER healthhub

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/health || exit 1

CMD ["node", "dist/docker.js"]
