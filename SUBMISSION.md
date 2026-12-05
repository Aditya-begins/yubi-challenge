# Yubi Engineering Campus Challenge — Technical Submission Report

**Submission Header**
- **Problem Number and Title:** Problem 3 — YubiMM: Adversarial Market-Making Agent
- **Candidate Name:** Aditya Prakash
- **Institution and Roll Identifier:** VIT Vellore — 23BCI0089
- **GitHub Repository Link:** https://github.com/Aditya-begins/yubi-challenge
- **Target Commit Hash:** `76e54c7`

## 1. Problem Definition

Market makers provide two-sided liquidity by quoting bid and ask prices around fair value to capture the spread. Their core risk is **adverse selection**: informed counterparties sweep stale quotes ahead of directional price moves, leaving the market maker with losing inventory and sharp drawdowns. Problem 3 requires a deterministic, auditable market-making system that estimates fair value, controls inventory risk, detects toxic order flow, enforces hard pre-trade risk limits, and evaluates strategy performance reproducibly against baselines.

## 2. Solution Approach with Use Case

**YubiMM** simulates a benchmark instrument (`YUBI-BOND-10Y`) across five deterministic regimes (`NORMAL`, `BULLISH`, `BEARISH`, `HIGH_VOLATILITY`, `TOXIC_FLOW`). Each tick computes seven microstructure indicators (mid-price, order-book imbalance, microprice, volatility, momentum, order-flow imbalance, and rolling volume) into a configurable fair price. An inventory-aware reservation price ($P_{\text{res}} = P_{\text{fair}} - q \kappa P_{\text{fair}}$) skews quotes to mean-revert inventory, while dynamic half-spreads widen with volatility and a 6-signal toxicity score ($T \in [0, 1]$). Under `HIGH`/`CRITICAL` risk, the agent suppresses threatened-side quotes, cancels vulnerable resting orders, and engages a circuit breaker upon sustained toxicity or drawdown breach.

## 3. User Interface Design

YubiMM provides a dark institutional trading terminal with ten sections: **Overview** (11 live KPIs and quick controls), **Live Simulator**, **Market Data**, **Order Book** (10-level L2 depth with agent quote overlays), **Trading Strategy** (formula breakdown, skew, risk adjustments, presets), **Risk Management** (9 hard limits, kill-switch pause/resume, alerts), **Backtesting** (4-strategy comparison and charts), **Performance Analytics**, **Trade History** (order lifecycle and fills), and **Settings**. Every screen explicitly labels output as `SIMULATED` synthetic data.

## 4. System Architecture and Technical Approach

YubiMM decouples pure quantitative modules (`src/engine/`) from Express REST orchestration (`src/server/`) and React 19 UI (`src/pages/`, `src/components/`). The headless pipeline connects `SyntheticMarketSimulator` (Mulberry32 PRNG + 10-level `LimitOrderBook`), `MarketAnalysisEngine`, `FairPriceEstimator`, `AdverseSelectionDetector`, `RiskProtectionEngine`, `RiskManagementEngine`, `MarketMakingStrategyEngine`, `SimulatedOrderExecutionEngine`, and `InventoryManager`. Crucially, `backtestEngine.ts` executes the exact same strategy, execution, risk, and accounting classes as the live coordinator, guaranteeing live-to-backtest parity verified by automated integration tests.

## 5. Invariants, Concurrency and Edge Conditions

Eight hard invariants are enforced continuously across 79 automated tests (including 12 adversarial stress scenarios covering flash crashes, rallies, extreme volatility, thin liquidity, repeated partial fills, empty books, and `NaN`/crossed inputs):
1. Strict `Bid < Ask` when both sides are active.
2. Idempotent fill matching (`orderId::marketTradeId`).
3. Zero overfilling (`filled + remaining === quantity`).
4. Hard inventory/notional limits (`|q| <= maxInventoryLimit`).
5. Finite positive prices and integer quantities.
6. Zero executions after a halt (`DAILY_LOSS_LIMIT` and `MAX_DRAWDOWN_LIMIT` latch until explicit resume/reset).
7. Exact double-entry reconciliation (`Cash + q·Mark === StartingCash + NetPnl`, fees deducted once).
8. Zero `NaN`/`Infinity` outputs.

Concurrency is serialized cleanly on Node.js's single-threaded event loop with bounded rolling buffers.

## 6. Empirical Benchmarks and Performance Metrics

**Headless Engine (`npm run benchmark`, Node v22.23.5, Linux gVisor x64, 2 vCPU, 4 GB RAM, `TOXIC_FLOW`, `seed=99001`):**
- **1,000 events:** 546.45 ms (1,830 events/s, p50 264.2 µs, p99 1,634.3 µs, heap +11.71 MB).
- **10,000 events:** 4,381.21 ms (2,282 events/s, p50 205.5 µs, p99 1,869.2 µs, heap +18.39 MB).
- **100,000 events:** 18,245.50 ms (5,481 events/s, p50 140.7 µs, p99 1,005.2 µs, RSS 197.98 MB, `accountingConsistent=true`).

**4-Strategy Backtest (`seed=42019`, 250 ticks, `TOXIC_FLOW`, 66.9% informed flow, 0.5 bps fee, 0.25 bps slippage, hash `BT-8C1EBA4A`):**
- Fixed Spread Baseline: Net P&L `-$2,757.55`, Max DD `$2,758.55`, Peak |Inv| `300`.
- Inventory-Aware: Net P&L `-$1,417.60`, Max DD `$1,418.60`, Peak |Inv| `164`.
- Dynamic Spread: Net P&L `-$1,065.92`, Max DD `$1,119.33`, Peak |Inv| `167`.
- **Full Adversarial MM:** Net P&L `-$28.17` (**99.0% loss reduction**), Max DD `$169.60` (**93.9% reduction**), Peak |Inv| `47`.

## 7. Trade-Off Analysis and Scalability Limits

TypeScript on Node.js speeds full-stack iteration while sustaining >5,400 events/s, but V8 garbage collection introduces ~58–69 ms tail latency spikes. Sub-microsecond production venues require C++/Rust, L3 FIFO queue modeling, and persistent time-series storage. Current scope is single-asset, single-process, and synthetic-data-only.

## 8. AI Assistance Audit Log

Google AI Studio (Gemini) assisted with architecture scaffolding, engine modules, UI components, tests, and documentation; all formulas, invariants, and benchmarks were verified through automated tests and live runs.

**Real AI-Generated Defects Corrected:** Phase 9 auditing caught two concrete flaws in earlier AI-generated code: (1) `MarketMakingStrategyEngine.evaluate` clamped empty-book `reservationPrice` to `safeTick * 2` (`$0.02`), and `RiskManagementEngine` auto-cleared `DAILY_LOSS_LIMIT` halts on slight unrealized MTM rebounds; (2) an initial crossed-book patch using `bestBid >= bestAsk` broke valid locked zero-spread tests in `marketAnalysis.test.ts` and was corrected to strict `bestBid > bestAsk`.
