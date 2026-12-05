# Yubi Engineering Campus Challenge — Technical Submission Report

**Submission Header**
- **Problem Number and Title:** Problem 3 — YubiMM: Adversarial Market-Making Agent
- **Candidate Name:** Aditya Prakash
- **Institution and Roll Identifier:** VIT Vellore — 23BCI0089
- **GitHub Repository Link:** https://github.com/Aditya-begins/yubi-challenge
- **Target Commit Hash:** `76e54c7`

## 1. Problem Definition

Market makers provide two-sided liquidity around fair value to capture the bid-ask spread. Their primary risk is **adverse selection**: informed counterparties sweep stale quotes ahead of directional price moves, leaving the market maker with losing inventory and sharp drawdowns. Problem 3 requires a deterministic, auditable market-making system that estimates fair value, controls inventory risk, detects toxic order flow, enforces hard pre-trade risk limits, and benchmarks strategies reproducibly against baselines.

## 2. Solution Approach with Use Case

**YubiMM** simulates a benchmark instrument (`YUBI-BOND-10Y`) across five deterministic regimes (`NORMAL`, `BULLISH`, `BEARISH`, `HIGH_VOLATILITY`, `TOXIC_FLOW`). Each tick computes seven microstructure indicators (mid-price, book imbalance, microprice, volatility, momentum, OFI, and rolling volume) into a configurable fair price. An inventory-aware reservation price ($P_{\text{res}} = P_{\text{fair}} - q \kappa P_{\text{fair}}$) skews quotes to mean-revert inventory, while dynamic half-spreads widen with volatility and a 6-signal toxicity score ($T \in [0, 1]$). Under `HIGH`/`CRITICAL` risk, the agent suppresses threatened-side quotes, cancels vulnerable orders, and engages a circuit breaker upon sustained toxicity or drawdown breach.

## 3. User Interface Design

YubiMM provides a dark institutional terminal with ten sections: **Overview** (11 live KPIs), **Live Simulator**, **Market Data**, **Order Book** (10-level L2 depth with agent quote overlays), **Trading Strategy**, **Risk Management** (9 hard limits and kill-switch), **Backtesting & Benchmark Suite** (4-strategy comparison, 5-scenario matrix, scaling charts, and JSON/CSV/SVG exports), **Performance Analytics**, **Trade History**, and **Settings**. Every view explicitly labels output as `SIMULATED` synthetic data.

## 4. System Architecture and Technical Approach

YubiMM decouples pure quantitative modules (`src/engine/`) from Express REST orchestration (`src/server/`) and React 19 UI (`src/pages/`, `src/components/`). The headless pipeline connects `SyntheticMarketSimulator` (Mulberry32 PRNG + 10-level `LimitOrderBook`), `MarketAnalysisEngine`, `FairPriceEstimator`, `AdverseSelectionDetector`, `RiskProtectionEngine`, `RiskManagementEngine`, `MarketMakingStrategyEngine`, `SimulatedOrderExecutionEngine`, and `InventoryManager`. Both `backtestEngine.ts` and `benchmarkEngine.ts` execute the exact same live strategy, execution, risk, and accounting classes, guaranteeing live-to-backtest parity.

## 5. Invariants, Concurrency and Edge Conditions

Eight hard invariants are verified continuously across 109 automated tests (including Problem Statement 3 adversarial tests covering flash crashes, rallies, extreme volatility, aggressive sweeps, partial fills, empty books, and `NaN`/crossed inputs):
1. Strict `Bid < Ask` on active quotes.
2. Idempotent fill matching (`orderId::marketTradeId`).
3. Zero overfilling (`filled + remaining === quantity`).
4. Hard inventory/notional caps (`|q| <= maxInventoryLimit`).
5. Finite positive prices and integer quantities.
6. Zero post-halt executions (latched loss/drawdown halts).
7. Double-entry parity (`Cash + q·Mark === StartingCash + NetPnl`).
8. Zero `NaN`/`Infinity` outputs.

## 6. Empirical Benchmarks and Performance Metrics (Simulated)

All figures are **simulated** (`SIMULATED_SYNTHETIC_NOT_LIVE_MARKET`, not live performance), reproduced via `npm run benchmark` (Hash `BM-C34DC952`, Node v22.23.5, Linux gVisor x64, 2 vCPU, 4 GB RAM, 0.5 bps fee, 0.25 bps slippage; full tables, CSVs, and SVG charts in `benchmarks/`).

**5-Scenario × 4-Strategy Matrix (1,000 events/scenario, identical tapes):**
- **TOXIC_FLOW (`seed=42061`, 66.6% informed):** Fixed Spread `-$12,819.19` (Max DD `$12,919.56`, Peak |Inv| `300`, Markout `-36.11 bps`); Inventory-Aware `-$5,750.03`; Dynamic Spread `-$4,908.23`; **Adverse-Selection MM `+$501.09`** (Max DD `$364.82`, **97.2% reduction**, Peak |Inv| `58`, Markout `-27.42 bps`).
- **HIGH_VOLATILITY (`seed=42043`):** Fixed Spread `-$16,207.28` vs. **Adverse-Selection MM `+$175.02`** (Max DD `$548.00` vs. `$16,275.82`).
- **NORMAL / BEARISH / BULLISH:** Adverse-Selection MM cut losses vs. Fixed Spread by **59.7%**, **67.8%**, and **50.9%**, with 100% double-entry parity.

**Streaming Workload Scaling (`TOXIC_FLOW`, `seed=99001`):**
- **1,000 ev:** 116.6 ms (**8,576 ev/s**, p50 89.8 µs, p99 1,259.6 µs, RSS 236 MB).
- **10,000 ev:** 1,187.8 ms (**8,419 ev/s**, p50 92.5 µs, p99 1,030.5 µs, RSS 263 MB).
- **100,000 ev:** 13,512.6 ms (**7,400 ev/s**, p50 99.6 µs, p99 1,055.7 µs, max 10.19 ms, RSS 364 MB).

## 7. Trade-Off Analysis and Scalability Limits

At 10× scale (10k→100k), throughput drops ~12% (11.4× wall time) due to two measured bottlenecks: `Market Simulator & L2 Book` (44.7% CPU, 60.4 µs/ev) and `Adverse Selection` (25.8% CPU, 34.8 µs/ev), where saturating `MAX_FILL_HISTORY=250` causes `getRecentFills()` to clone 250 fill objects per tick alongside unbounded `allOrdersById` growth driving V8 GC tail spikes (10.19 ms). Production venues require C++/Rust, zero-allocation ring buffers, and L3 FIFO modeling.

## 8. AI Assistance Audit Log

Google AI Studio (Gemini) assisted with architecture scaffolding, engine modules, UI components, tests, and documentation; all formulas, invariants, and benchmarks were verified through automated tests and live runs.

**Real AI-Generated Defects Corrected:** Auditing caught two concrete flaws in earlier AI-generated code: (1) `MarketMakingStrategyEngine` clamped empty-book `reservationPrice` to `$0.02`, and `RiskManagementEngine` auto-cleared `DAILY_LOSS_LIMIT` halts on slight MTM rebounds; (2) an initial crossed-book check using `bestBid >= bestAsk` broke valid locked zero-spread tests and was corrected to strict `bestBid > bestAsk`.
