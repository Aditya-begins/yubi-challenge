# YubiMM Quantitative Benchmark Report

> **DATA CLASSIFICATION:** `SIMULATED_SYNTHETIC_NOT_LIVE_MARKET` — SIMULATED BENCHMARK DATA — Executed on deterministic synthetic L2 order-book and trade feeds. Not live exchange or official competition market performance.

- **Report ID:** `BM-C34DC952-1000`
- **Reproducibility Hash:** `BM-C34DC952`
- **Executed At (UTC):** `2026-12-05T20:58:11.973Z`
- **Total Suite Wall Time:** `20002.35 ms`

## 1. Execution Environment, Hardware & Assumptions

| Category | Recorded Value |
|---|---|
| Hardware | unknown (2 cores, x64, 4 GB RAM) |
| Operating Environment | linux 4.19.0-gvisor |
| Software Versions | Node v22.23.5, V8 12.4.254.21-node.57, TypeScript 7.0.2, Vite 8.4.1, YubiMM v1.0.0 |
| Simulation Parameters | Symbol `YUBI-BOND-10Y`, Init Price $100.00, Tick $0.01, Depth 10 L2 levels, Mode `BALANCED`, Base Half-Spread 1.5 bps, Max Inventory ±300 u, Initial Capital $100,000, Scenario Events 1,000 |
| Fees & Slippage | Maker Fee 0.5 bps (deducted once from Cash & Net P&L), Deterministic Adverse Slippage 0.25 bps |
| Matching Model | Zero-lookahead passive limit execution (orders posted on tick t activate on tick t+1); maker fee deducted once from Cash & Net P&L; adverse slippage embedded in fill price. |
| Deterministic Seeds | NORMAL=42019, BULLISH=42023, BEARISH=42029, HIGH_VOLATILITY=42043, TOXIC_FLOW=42061; Scaling Seed=99001 |

## 2. Five-Scenario × Four-Strategy Benchmark Comparison (Simulated, Identical Tapes)

Every strategy within a scenario replays the **exact same pre-generated L2 order book and counterparty trade sequence**.

### Scenario: Normal (`NORMAL`, seed=`42019`, 1,000 events, price $100.00 → $99.67 [-0.34%], informed flow 7.0%)

| Strategy | Gross P&L | Net P&L | Spread Cap ($ / bps) | Fill Rate | Max DD | Avg Inv (Avg |Inv|) | Max |Inv| | Post-Fill Markout | p50 / p95 / p99 (µs) | Events/s | Time (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Fixed Spread | -$772.72 | -$836.36 | -$422.96 / -3.33 bps | 29.4% | -$850.16 | 15.5 (142.0) | 300 | -8.79 bps | 65.12 / 196.38 / 474.96 | 11,021 | 90.7 |
| Inventory-Aware | -$912.62 | -$974.01 | -$366.94 / -2.99 bps | 29.9% | -$977.66 | 4.1 (41.2) | 170 | -7.48 bps | 61.2 / 124.19 / 559.99 | 9,610 | 104.1 |
| Dynamic Spread | -$666.09 | -$711.86 | -$251.02 / -2.75 bps | 23.0% | -$717.46 | 3.3 (37.3) | 170 | -7.66 bps | 51.69 / 105.44 / 257.05 | 17,098 | 58.5 |
| Full Adversarial MM | -$316.47 | -$336.93 | -$113.87 / -2.79 bps | 11.5% | -$371.46 | 14.6 (37.7) | 131 | -8.49 bps | 64.61 / 114.25 / 221.67 | 8,760 | 114.2 |

### Scenario: Bullish (`BULLISH`, seed=`42023`, 1,000 events, price $100.00 → $168.88 [+68.88%], informed flow 12.2%)

| Strategy | Gross P&L | Net P&L | Spread Cap ($ / bps) | Fill Rate | Max DD | Avg Inv (Avg |Inv|) | Max |Inv| | Post-Fill Markout | p50 / p95 / p99 (µs) | Events/s | Time (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Fixed Spread | -$20164.59 | -$20207.92 | -$389.18 / -4.52 bps | 19.3% | -$20207.92 | -283.4 (283.4) | 300 | -9.68 bps | 36.68 / 74.08 / 152.57 | 21,626 | 46.2 |
| Inventory-Aware | -$8808.56 | -$8890.78 | -$817.75 / -5.00 bps | 29.4% | -$8890.78 | -106.2 (106.8) | 242 | -11.61 bps | 47.92 / 101.61 / 401.39 | 16,981 | 58.9 |
| Dynamic Spread | -$9102.69 | -$9163.80 | -$537.48 / -4.39 bps | 22.9% | -$9163.80 | -114.8 (115.0) | 236 | -12.56 bps | 46.37 / 93.76 / 253.9 | 18,164 | 55.0 |
| Full Adversarial MM | -$9927.96 | -$9930.47 | -$21.56 / -4.42 bps | 5.8% | -$9930.47 | -139.6 (139.6) | 177 | -15.56 bps | 40.34 / 75.59 / 146.22 | 20,273 | 49.3 |

### Scenario: Bearish (`BEARISH`, seed=`42029`, 1,000 events, price $100.00 → $56.64 [-43.36%], informed flow 17.0%)

| Strategy | Gross P&L | Net P&L | Spread Cap ($ / bps) | Fill Rate | Max DD | Avg Inv (Avg |Inv|) | Max |Inv| | Post-Fill Markout | p50 / p95 / p99 (µs) | Events/s | Time (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Fixed Spread | -$12811.80 | -$12847.01 | -$345.64 / -4.80 bps | 27.4% | -$12847.01 | 270.7 (270.7) | 300 | -15.74 bps | 44.63 / 92.53 / 344.89 | 17,354 | 57.6 |
| Inventory-Aware | -$5738.91 | -$5791.69 | -$569.49 / -5.35 bps | 35.6% | -$5791.69 | 108.3 (110.2) | 257 | -15.78 bps | 60.6 / 108.03 / 297.65 | 10,458 | 95.6 |
| Dynamic Spread | -$5921.97 | -$5962.02 | -$376.93 / -4.66 bps | 27.3% | -$5962.02 | 113.4 (115.3) | 256 | -16.05 bps | 49.87 / 118.71 / 519.24 | 10,123 | 98.8 |
| Full Adversarial MM | -$4138.24 | -$4140.91 | -$32.46 / -6.25 bps | 7.4% | -$4140.91 | 95.8 (95.8) | 126 | -22.45 bps | 44.01 / 76.49 / 125.13 | 20,358 | 49.1 |

### Scenario: High Vol (`HIGH_VOLATILITY`, seed=`42043`, 1,000 events, price $100.00 → $109.28 [+9.29%], informed flow 29.7%)

| Strategy | Gross P&L | Net P&L | Spread Cap ($ / bps) | Fill Rate | Max DD | Avg Inv (Avg |Inv|) | Max |Inv| | Post-Fill Markout | p50 / p95 / p99 (µs) | Events/s | Time (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Fixed Spread | -$16050.32 | -$16207.28 | -$7019.30 / -22.39 bps | 51.5% | -$16275.82 | -38.8 (172.2) | 300 | -36.12 bps | 38.46 / 82.97 / 237.78 | 20,895 | 47.9 |
| Inventory-Aware | -$5893.40 | -$5953.88 | -$2773.20 / -22.96 bps | 43.9% | -$5973.03 | -11.8 (52.6) | 188 | -41.72 bps | 42.68 / 83.88 / 307.59 | 19,171 | 52.2 |
| Dynamic Spread | -$4470.45 | -$4510.50 | -$2018.08 / -25.21 bps | 29.7% | -$4550.36 | -12.2 (60.6) | 199 | -46.34 bps | 40.14 / 80.45 / 327.09 | 20,243 | 49.4 |
| Full Adversarial MM | +$177.36 | +$175.02 | -$118.70 / -25.37 bps | 18.0% | -$548.00 | 31.2 (31.2) | 62 | -36.48 bps | 21.22 / 57.19 / 115.35 | 33,285 | 30.0 |

### Scenario: Toxic Flow (`TOXIC_FLOW`, seed=`42061`, 1,000 events, price $100.00 → $111.23 [+11.23%], informed flow 66.6%)

| Strategy | Gross P&L | Net P&L | Spread Cap ($ / bps) | Fill Rate | Max DD | Avg Inv (Avg |Inv|) | Max |Inv| | Post-Fill Markout | p50 / p95 / p99 (µs) | Events/s | Time (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Fixed Spread | -$12671.76 | -$12819.19 | -$4465.88 / -15.15 bps | 52.2% | -$12919.56 | -46.2 (177.3) | 300 | -36.11 bps | 41.73 / 88.06 / 453.36 | 17,929 | 55.8 |
| Inventory-Aware | -$5683.08 | -$5750.03 | -$2057.91 / -15.36 bps | 46.7% | -$5782.06 | -13.9 (74.4) | 257 | -37.01 bps | 43.39 / 93.16 / 514.32 | 16,878 | 59.3 |
| Dynamic Spread | -$4858.83 | -$4908.23 | -$1465.66 / -14.84 bps | 34.5% | -$4939.44 | -16.8 (70.3) | 254 | -40.27 bps | 38.24 / 77.14 / 248.71 | 20,687 | 48.3 |
| Full Adversarial MM | +$502.28 | +$501.09 | -$25.26 / -10.41 bps | 20.2% | -$364.82 | 43.4 (43.4) | 58 | -27.42 bps | 18.99 / 41.44 / 111.26 | 38,531 | 25.9 |

## 3. Multi-Scale 4-Strategy Replay Comparison (1,000 vs. 10,000 Events — Simulated)

| Workload | Strategy | Gross P&L | Net P&L | Max DD | Max |Inv| | Markout (bps) | p50 / p99 (µs) | Events/s | Wall Time (ms) |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | Fixed Spread | -$9642.04 | -$9787.87 | -$9787.87 | 300 | -33.46 | 37.85 / 273.12 | 21,250 | 47.1 |
| 1,000 | Inventory-Aware | -$3897.70 | -$3963.93 | -$3963.93 | 198 | -32.26 | 43.68 / 265.98 | 18,310 | 54.6 |
| 1,000 | Dynamic Spread | -$3023.24 | -$3072.13 | -$3072.13 | 156 | -35.72 | 40.1 / 280.56 | 20,215 | 49.5 |
| 1,000 | Full Adversarial MM | -$309.31 | -$310.51 | -$501.35 | 71 | -51.57 | 26.97 / 80.26 | 33,612 | 29.8 |
| 10,000 | Fixed Spread | -$86679.08 | -$87765.59 | -$87765.59 | 300 | -37.90 | 38.16 / 423.89 | 17,906 | 558.5 |
| 10,000 | Inventory-Aware | -$40177.41 | -$40672.26 | -$40672.26 | 255 | -37.17 | 39.68 / 305.15 | 19,647 | 509.0 |
| 10,000 | Dynamic Spread | -$32185.46 | -$32549.99 | -$32549.99 | 237 | -41.44 | 39.09 / 311.37 | 20,189 | 495.3 |
| 10,000 | Full Adversarial MM | -$1413.48 | -$1419.20 | -$1956.10 | 75 | -46.91 | 25.11 / 114.94 | 30,979 | 322.8 |

## 4. End-to-End Workload Scaling (1,000 / 10,000 / 100,000 Events — Simulated)

| Events | Elapsed (ms) | Events/sec | Avg (µs) | p50 (µs) | p95 (µs) | p99 (µs) | Max (µs) | Heap Δ (MB) | RSS After (MB) | Fills | Net P&L | Ledger OK |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|:---:|
| 1,000 | 116.60 | 8,576 | 116.6 | 89.83 | 179.87 | 1259.57 | 1815.85 | -2.03 | 235.96 | 33 | -$53.90 | YES |
| 10,000 | 1187.76 | 8,419 | 118.78 | 92.51 | 177.69 | 1030.54 | 4985.68 | +46.11 | 262.84 | 179 | -$802.86 | YES |
| 100,000 | 13512.63 | 7,400 | 135.13 | 99.64 | 220.26 | 1055.7 | 10192.82 | -52.96 | 363.52 | 1,080 | +$15793.52 | YES |

### Per-Stage CPU Breakdown at 100,000 Events

| Pipeline Stage | Total Time (ms) | Avg Latency (µs/event) | Share (%) |
|---|---:|---:|---:|
| Market Simulator & L2 Book | 6035.19 | 60.35 | 44.7% |
| Market Analysis & Fair Price | 2325.25 | 23.25 | 17.2% |
| Adverse Selection (6 Signals) | 3481.32 | 34.81 | 25.8% |
| Risk & Circuit Breaker Eval | 365.79 | 3.66 | 2.7% |
| Strategy Quote & Risk Gate | 438.72 | 4.39 | 3.3% |
| Order Matching & Sync | 279.17 | 2.79 | 2.1% |
| Inventory MTM & Ledger | 569.55 | 5.70 | 4.2% |

## 5. Measured 10× Workload Scaling & Bottleneck Analysis

### Transition: 1,000 → 10,000 Events (10×)

- **Wall-Time Scaling:** 10.19× (ideal 10×) · Throughput delta: -1.8%
- **Latency Scaling:** p50 1.03× · p99 0.82× · max 2.75× · p99/p50 tail ratio at scale = 11.14×
- **Memory Growth:** RSS delta +26.88 MB · Heap delta +46.11 MB
- Near-linear wall-time scaling at 10x (1,000 -> 10,000 events): wall time scaled 10.19x (ideal 10.0x).
- Largest CPU share at 10,000 events: Market Simulator & L2 Book (50.1% of profiled stage time, 59.22 us/event).
- Highest per-event cost growth on 10x scale-up: Adverse Selection (6 Signals) (10.77 -> 19.72 us/event, 1.83x).
- Tail latency amplification at 10,000 events: p99/p50 = 11.14x (p50=92.51 us, p99=1030.54 us, max=4985.68 us); RSS delta=+26.88 MB (heap delta=+46.11 MB).

### Transition: 10,000 → 100,000 Events (10×)

- **Wall-Time Scaling:** 11.38× (ideal 10×) · Throughput delta: -12.1%
- **Latency Scaling:** p50 1.08× · p99 1.02× · max 2.04× · p99/p50 tail ratio at scale = 10.6×
- **Memory Growth:** RSS delta +100.68 MB · Heap delta -52.96 MB
- Super-linear wall-time slowdown at 10x (10,000 -> 100,000 events): wall time scaled 11.38x vs ideal 10.0x.
- Largest CPU share at 100,000 events: Market Simulator & L2 Book (44.7% of profiled stage time, 60.35 us/event).
- Highest per-event cost growth on 10x scale-up: Adverse Selection (6 Signals) (19.72 -> 34.81 us/event, 1.77x).
- Tail latency amplification at 100,000 events: p99/p50 = 10.6x (p50=99.64 us, p99=1055.7 us, max=10192.82 us); RSS delta=+100.68 MB (heap delta=-52.96 MB).

### Key Architectural Bottlenecks Identified

- At peak scale (100,000 events), "Market Simulator & L2 Book" consumes 44.7% of per-tick compute (60.35 us/event), followed by "Adverse Selection (6 Signals)" (25.8%).
- At 10x scale transitions, "Adverse Selection (6 Signals)" exhibits the steepest per-event slowdown (reaching 34.81 us/event, 25.8% share): once fill history saturates MAX_FILL_HISTORY (250), execution.getRecentFills() shallow-clones 250 OrderFillEvent objects on every tick while AdverseSelectionDetector scans all 250 via .filter().slice(0, 12).
- Unbounded order retention in SimulatedOrderExecutionEngine.allOrdersById (Map) plus per-tick L2 snapshot regeneration and recentTrades.filter() scans drive RSS to 363.52 MB (heap delta -52.96 MB after V8 GC) and stop-the-world GC tail spikes (max=10.19 ms vs p50=99.64 us).

## 6. Generated Comparison Charts (Simulated)

- `benchmarks/charts/net_pnl_by_scenario.svg` — Net P&L across all 5 scenarios × 4 strategies
- `benchmarks/charts/drawdown_and_inventory.svg` — Max Drawdown & Peak |Inventory| comparison
- `benchmarks/charts/spread_capture_and_markout.svg` — Spread Capture (bps) vs. Post-Fill Markout (bps)
- `benchmarks/charts/workload_scaling_bottlenecks.svg` — 1k / 10k / 100k Throughput, Latency Percentiles & Per-Stage CPU Bottlenecks
