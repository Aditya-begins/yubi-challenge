# syntax=docker/dockerfile:1

# -----------------------------------------------------------------------------
# Stage 1: Reproducible dependency install & React/Vite production bundle build
# -----------------------------------------------------------------------------
FROM node:22.23.5-alpine AS builder

WORKDIR /app

# Install exact pinned dependencies from package-lock.json
COPY package.json package-lock.json ./
RUN npm ci

# Copy application source, static assets, sample market data, and benchmark artifacts
COPY index.html tsconfig.json vite.config.ts metadata.json server.ts ./
COPY src ./src
COPY public ./public
COPY data ./data
COPY benchmarks ./benchmarks

# Build production frontend assets into /app/dist
RUN npm run build

# -----------------------------------------------------------------------------
# Stage 2: Minimal hardened production runtime image
# -----------------------------------------------------------------------------
FROM node:22.23.5-alpine AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV LOAD_SAMPLE_DATA_ON_STARTUP=true
ENV SAMPLE_DATA_PATH=data/sample_market_data.json
ENV SAMPLE_SCENARIO=TOXIC_FLOW

# Reproducibly install only production runtime dependencies from pinned lockfile
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy compiled frontend bundle, backend server/engine modules, sample data, and benchmarks
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/src ./src
COPY --from=builder /app/data ./data
COPY --from=builder /app/benchmarks ./benchmarks
COPY --from=builder /app/metadata.json ./metadata.json

# Run as non-root node user
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "const p=process.env.PORT||3000;fetch('http://127.0.0.1:'+p+'/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.ts"]
