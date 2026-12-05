# YubiMM — Reproducible Production Execution Makefile
# Single-command target: `make run` (targets <3-minute end-to-end startup with sample data)

PORT ?= 3000
HOST ?= 0.0.0.0
IMAGE_NAME ?= yubimm:1.0.0
SAMPLE_DATA_PATH ?= data/sample_market_data.json
SAMPLE_SCENARIO ?= TOXIC_FLOW

.PHONY: run run-local docker-build docker-run install build test lint benchmark clean

## One-command reproducible build & launch using sample synthetic market data.
## Uses Docker automatically when a Docker daemon is available; otherwise falls back
## to pinned local production execution via `npm ci && npm run build && node server.ts`.
run:
	@if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then \
		echo "[YubiMM] Docker daemon detected — building and launching container on 0.0.0.0:$(PORT)..."; \
		$(MAKE) docker-build IMAGE_NAME=$(IMAGE_NAME); \
		$(MAKE) docker-run IMAGE_NAME=$(IMAGE_NAME) PORT=$(PORT) SAMPLE_DATA_PATH=$(SAMPLE_DATA_PATH) SAMPLE_SCENARIO=$(SAMPLE_SCENARIO); \
	else \
		echo "[YubiMM] Docker daemon unavailable — launching pinned Node.js production runtime on $(HOST):$(PORT)..."; \
		$(MAKE) run-local HOST=$(HOST) PORT=$(PORT) SAMPLE_DATA_PATH=$(SAMPLE_DATA_PATH) SAMPLE_SCENARIO=$(SAMPLE_SCENARIO); \
	fi

## Reproducible local production install, build, and launch with sample data loaded at startup
run-local:
	@echo "[YubiMM] Installing pinned dependencies from package-lock.json..."
	npm ci
	@echo "[YubiMM] Building production Vite frontend bundle..."
	npm run build
	@echo "[YubiMM] Starting YubiMM production server on http://$(HOST):$(PORT) with $(SAMPLE_DATA_PATH) ($(SAMPLE_SCENARIO))..."
	NODE_ENV=production HOST=$(HOST) PORT=$(PORT) LOAD_SAMPLE_DATA_ON_STARTUP=true SAMPLE_DATA_PATH=$(SAMPLE_DATA_PATH) SAMPLE_SCENARIO=$(SAMPLE_SCENARIO) node server.ts

## Build hardened multi-stage production Docker image (Node 22.23.5-alpine)
docker-build:
	docker build -t $(IMAGE_NAME) .

## Run production Docker container listening on 0.0.0.0:$(PORT) with sample data loaded
docker-run:
	docker run --rm --name yubimm-prod -p $(PORT):$(PORT) \
		-e NODE_ENV=production \
		-e HOST=0.0.0.0 \
		-e PORT=$(PORT) \
		-e LOAD_SAMPLE_DATA_ON_STARTUP=true \
		-e SAMPLE_DATA_PATH=$(SAMPLE_DATA_PATH) \
		-e SAMPLE_SCENARIO=$(SAMPLE_SCENARIO) \
		$(IMAGE_NAME)

install:
	npm ci

build:
	npm run build

test:
	npm test

lint:
	npm run lint

benchmark:
	npm run benchmark

clean:
	rm -rf dist
