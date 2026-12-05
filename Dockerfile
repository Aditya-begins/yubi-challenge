# syntax=docker/dockerfile:1

# -----------------------------------------------------------------------------
# Stage 1: Install pinned dependencies and compile the React + Vite frontend
# -----------------------------------------------------------------------------
FROM node:22-alpine AS builder

WORKDIR /app

# Copy package manifests & lockfile for deterministic, layer-cached installs
COPY package.json package-lock.json ./
RUN npm ci

# Copy application source and compile frontend assets into /app/dist
COPY index.html tsconfig.json vite.config.ts metadata.json server.ts ./
COPY src ./src
COPY public ./public
COPY data ./data

RUN npm run build

# -----------------------------------------------------------------------------
# Stage 2: Minimal production runtime image serving compiled SPA + REST API
# -----------------------------------------------------------------------------
FROM node:22-alpine AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

# Install only production dependencies from pinned lockfile
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy built frontend bundle, backend TypeScript entry & engine modules, and sample data
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/src ./src
COPY --from=builder /app/data ./data
COPY --from=builder /app/metadata.json ./metadata.json

# Run as non-root node user
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.ts"]
