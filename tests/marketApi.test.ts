import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiRouterWithServices } from '../src/server/routes.ts';
import type { MarketSimulatorService } from '../src/server/marketService.ts';
import type { MarketSimulatorState } from '../src/engine/types.ts';

describe('Market Data & Simulator API Integration', () => {
  let server: Server;
  let marketService: MarketSimulatorService;
  let baseUrl: string;

  before(async () => {
    const app = express();
    app.use(express.json({ limit: '64kb' }));
    const bundle = createApiRouterWithServices();
    marketService = bundle.marketService;
    app.use('/api', bundle.router);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    marketService.dispose();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('exposes initial market state and supports deterministic stepping & reset replay', async () => {
    const resReset = await fetch(`${baseUrl}/api/market/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seed: 31415, scenario: 'BULLISH', speedMs: 500 }),
    });
    assert.equal(resReset.status, 200);
    const initial = (await resReset.json()) as MarketSimulatorState;
    assert.equal(initial.step, 0);
    assert.equal(initial.runState, 'IDLE');
    assert.equal(initial.config.seed, 31415);
    assert.equal(initial.config.scenario, 'BULLISH');

    const resStep1 = await fetch(`${baseUrl}/api/market/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 12 }),
    });
    assert.equal(resStep1.status, 200);
    const run1 = (await resStep1.json()) as MarketSimulatorState;
    assert.equal(run1.step, 12);
    assert.ok(run1.orderBook.bids[0].price < run1.orderBook.asks[0].price);

    // Reset with same seed & scenario and replay 12 steps
    await fetch(`${baseUrl}/api/market/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seed: 31415, scenario: 'BULLISH', speedMs: 500 }),
    });
    const resStep2 = await fetch(`${baseUrl}/api/market/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 12 }),
    });
    const run2 = (await resStep2.json()) as MarketSimulatorState;

    assert.deepEqual(run1, run2);
  });

  it('handles start, pause, resume, config patch, and input validation errors', async () => {
    const startRes = await fetch(`${baseUrl}/api/market/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ speedMs: 1000 }),
    });
    assert.equal(startRes.status, 200);
    const started = (await startRes.json()) as MarketSimulatorState;
    assert.equal(started.runState, 'RUNNING');

    const pauseRes = await fetch(`${baseUrl}/api/market/pause`, { method: 'POST' });
    assert.equal(pauseRes.status, 200);
    const paused = (await pauseRes.json()) as MarketSimulatorState;
    assert.equal(paused.runState, 'PAUSED');

    const resumeRes = await fetch(`${baseUrl}/api/market/resume`, { method: 'POST' });
    assert.equal(resumeRes.status, 200);
    const resumed = (await resumeRes.json()) as MarketSimulatorState;
    assert.equal(resumed.runState, 'RUNNING');

    const patchRes = await fetch(`${baseUrl}/api/market/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'TOXIC_FLOW', speedMs: 250 }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as MarketSimulatorState;
    assert.equal(patched.config.scenario, 'TOXIC_FLOW');
    assert.equal(patched.config.speedMs, 250);

    // Stop cleanly
    await fetch(`${baseUrl}/api/market/pause`, { method: 'POST' });

    // Invalid scenario rejected with 400
    const badScenario = await fetch(`${baseUrl}/api/market/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'UNKNOWN_REGIME' }),
    });
    assert.equal(badScenario.status, 400);

    // Invalid step count rejected with 400
    const badStep = await fetch(`${baseUrl}/api/market/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 999 }),
    });
    assert.equal(badStep.status, 400);
  });

  it('serves live market analysis state and validates estimator config updates', async () => {
    await fetch(`${baseUrl}/api/market/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seed: 5511, scenario: 'HIGH_VOLATILITY' }),
    });
    await fetch(`${baseUrl}/api/market/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 15 }),
    });

    const stateRes = await fetch(`${baseUrl}/api/analysis/state`);
    assert.equal(stateRes.status, 200);
    const analysis = (await stateRes.json()) as import('../src/engine/types.ts').MarketAnalysisState;
    assert.equal(analysis.step, 15);
    assert.ok(Number.isFinite(analysis.latest.fairPrice) && analysis.latest.fairPrice > 0);
    assert.ok(analysis.latest.shortTermVolatility >= 0);
    assert.ok(analysis.history.length >= 16);

    // Valid config update
    const validUpdate = await fetch(`${baseUrl}/api/analysis/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        depthLevels: 5,
        volatilityWindow: 15,
        momentumWindow: 8,
        ofiWindow: 6,
        volumeWindow: 12,
        midPriceWeight: 0.3,
        microPriceWeight: 0.7,
        imbalanceAlpha: 0.4,
        momentumBeta: 0.2,
        ofiGamma: 0.25,
        maxFairAdjustmentHalfSpreads: 1.5,
      }),
    });
    assert.equal(validUpdate.status, 200);

    // Invalid config (zero total anchor weight + out-of-range depthLevels) rejected with 400
    const badConfig = await fetch(`${baseUrl}/api/analysis/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        depthLevels: 99,
        volatilityWindow: 15,
        momentumWindow: 8,
        ofiWindow: 6,
        volumeWindow: 12,
        midPriceWeight: 0,
        microPriceWeight: 0,
        imbalanceAlpha: 0.4,
        momentumBeta: 0.2,
        ofiGamma: 0.25,
        maxFairAdjustmentHalfSpreads: 1.5,
      }),
    });
    assert.equal(badConfig.status, 400);

    // Reset config cleanly
    const resetRes = await fetch(`${baseUrl}/api/analysis/config/reset`, { method: 'POST' });
    assert.equal(resetRes.status, 200);
  });

  it('serves live adaptive strategy state, mode switches, config validation, and live dashboard snapshot', async () => {
    await fetch(`${baseUrl}/api/market/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seed: 7788, scenario: 'NORMAL' }),
    });

    // Switch to AGGRESSIVE mode
    const modeRes = await fetch(`${baseUrl}/api/strategy/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'AGGRESSIVE' }),
    });
    assert.equal(modeRes.status, 200);
    const modeState = (await modeRes.json()) as import('../src/engine/types.ts').TradingAgentState;
    assert.equal(modeState.config.mode, 'AGGRESSIVE');

    // Step 30 ticks and inspect live agent + baseline comparison
    await fetch(`${baseUrl}/api/market/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 30 }),
    });

    const stratRes = await fetch(`${baseUrl}/api/strategy/state`);
    assert.equal(stratRes.status, 200);
    const strat = (await stratRes.json()) as import('../src/engine/types.ts').TradingAgentState;
    assert.equal(strat.step, 30);
    assert.ok(Number.isFinite(strat.latestDecision.fairPrice) && strat.latestDecision.fairPrice > 0);
    assert.ok(Number.isFinite(strat.latestDecision.reservationPrice));
    assert.ok(strat.comparisonSeries.length >= 30);

    // Dashboard snapshot must now report live Phase 4 state (isPlaceholder: false)
    const snapRes = await fetch(`${baseUrl}/api/dashboard/snapshot`);
    assert.equal(snapRes.status, 200);
    const snap = (await snapRes.json()) as import('../src/engine/types.ts').DashboardSnapshot;
    assert.equal(snap.isPlaceholder, false);
    assert.equal(snap.metrics.currentInventory, strat.agent.position);
    assert.equal(snap.metrics.executedTradesCount, strat.agent.executedTradesCount);

    // Pause quoting via toggle
    const pauseQuoteRes = await fetch(`${baseUrl}/api/strategy/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(pauseQuoteRes.status, 200);
    const pausedQuote = (await pauseQuoteRes.json()) as import('../src/engine/types.ts').TradingAgentState;
    assert.equal(pausedQuote.quotingEnabled, false);
    assert.equal(pausedQuote.latestDecision.quoteStatus, 'PAUSED_STANDBY');
    assert.equal(pausedQuote.activeQuotes.length, 0);

    // Re-enable quoting
    const resumeQuoteRes = await fetch(`${baseUrl}/api/strategy/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(resumeQuoteRes.status, 200);

    // Invalid strategy config (minHalfSpreadBps > maxHalfSpreadBps) rejected with 400
    const badStratConfig = await fetch(`${baseUrl}/api/strategy/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...strat.config,
        minHalfSpreadBps: 80,
        maxHalfSpreadBps: 20,
      }),
    });
    assert.equal(badStratConfig.status, 400);

    // Reset agent only
    const resetAgentRes = await fetch(`${baseUrl}/api/strategy/reset`, { method: 'POST' });
    assert.equal(resetAgentRes.status, 200);
    const resetAgent = (await resetAgentRes.json()) as import('../src/engine/types.ts').TradingAgentState;
    assert.equal(resetAgent.agent.position, 0);
    assert.equal(resetAgent.agent.executedTradesCount, 0);
  });

  it('serves Phase 5 risk state, validates risk config, cancels active orders, and resets circuit breaker', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      phase: number;
      dataMode: string;
      isLiveCompetitionData: boolean;
      toxicityRegime: string;
      accountingConsistent: boolean;
    };
    assert.equal(health.phase, 8);
    assert.equal(health.dataMode, 'SIMULATED_SYNTHETIC');
    assert.equal(health.isLiveCompetitionData, false);
    assert.equal(health.accountingConsistent, true);
    assert.ok(typeof health.toxicityRegime === 'string');

    await fetch(`${baseUrl}/api/market/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seed: 9091, scenario: 'TOXIC_FLOW' }),
    });
    await fetch(`${baseUrl}/api/market/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 35 }),
    });

    const riskRes = await fetch(`${baseUrl}/api/risk/state`);
    assert.equal(riskRes.status, 200);
    const risk = (await riskRes.json()) as import('../src/engine/types.ts').ExecutionRiskState;
    assert.equal(risk.step, 35);
    assert.equal(risk.adverseSelection.signals.length, 6);
    assert.ok(risk.executionSummary.totalOrdersCreated > 0);
    assert.ok(risk.executionSummary.matchingModelAssumptions.length >= 4);

    // Cancel all active orders endpoint
    const cancelRes = await fetch(`${baseUrl}/api/risk/cancel-all`, { method: 'POST' });
    assert.equal(cancelRes.status, 200);
    const cancelData = (await cancelRes.json()) as {
      cancelledCount: number;
      state: import('../src/engine/types.ts').ExecutionRiskState;
    };
    assert.equal(cancelData.state.activeOrders.length, 0);

    // Invalid risk config (elevatedThreshold >= highThreshold) rejected with 400
    const badRiskRes = await fetch(`${baseUrl}/api/risk/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...risk.config,
        elevatedThreshold: 0.7,
        highThreshold: 0.5,
      }),
    });
    assert.equal(badRiskRes.status, 400);

    // Valid risk config update
    const goodRiskRes = await fetch(`${baseUrl}/api/risk/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...risk.config,
        markoutHorizonSteps: 4,
        circuitBreakerCooldownSteps: 6,
      }),
    });
    assert.equal(goodRiskRes.status, 200);

    // Circuit breaker reset + config reset endpoints succeed
    const cbRes = await fetch(`${baseUrl}/api/risk/circuit-breaker/reset`, { method: 'POST' });
    assert.equal(cbRes.status, 200);
    const cfgResetRes = await fetch(`${baseUrl}/api/risk/config/reset`, { method: 'POST' });
    assert.equal(cfgResetRes.status, 200);
  });

  it('serves Phase 6 risk controls, trading pause/resume halt enforcement, and double-entry accounting verification', async () => {
    await fetch(`${baseUrl}/api/market/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seed: 6161, scenario: 'NORMAL' }),
    });

    // Update all 9 Phase 6 risk controls cleanly
    const updateRes = await fetch(`${baseUrl}/api/risk/controls`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        maxInventoryLimit: 150,
        maxOrderQuantity: 30,
        maxNotionalExposure: 15000,
        maxDailyLoss: 400,
        maxDrawdownLimit: 350,
        maxPermittedSpreadBps: 30,
        maxVolatilityThresholdBps: 35,
        makerFeeBps: 0.5,
        circuitBreakerEnabled: true,
      }),
    });
    assert.equal(updateRes.status, 200);
    const updated = (await updateRes.json()) as {
      state: import('../src/engine/types.ts').ExecutionRiskState;
    };
    assert.equal(updated.state.riskControls.maxInventoryLimit, 150);
    assert.equal(updated.state.riskControls.maxOrderQuantity, 30);
    assert.equal(updated.state.accounting.isInternallyConsistent, true);

    // Invalid risk controls (maxOrderQuantity > maxInventoryLimit & negative maxDailyLoss) rejected with 400
    const badControlsRes = await fetch(`${baseUrl}/api/risk/controls`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        maxInventoryLimit: 50,
        maxOrderQuantity: 100,
        maxNotionalExposure: 10000,
        maxDailyLoss: -50,
        maxDrawdownLimit: 300,
        maxPermittedSpreadBps: 30,
        maxVolatilityThresholdBps: 35,
        makerFeeBps: 0.5,
        circuitBreakerEnabled: true,
      }),
    });
    assert.equal(badControlsRes.status, 400);

    // Step 20 ticks and verify accounting consistency
    await fetch(`${baseUrl}/api/market/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 20 }),
    });
    const prePauseRes = await fetch(`${baseUrl}/api/risk/state`);
    const prePause = (await prePauseRes.json()) as import('../src/engine/types.ts').ExecutionRiskState;
    assert.equal(prePause.accounting.isInternallyConsistent, true);
    assert.ok(prePause.accounting.accountingDiscrepancy < 1e-3);

    // Pause trading -> immediately cancels all active orders and halts new order creation
    const pauseRes = await fetch(`${baseUrl}/api/risk/trading/pause`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'API halt invariant test' }),
    });
    assert.equal(pauseRes.status, 200);
    const paused = (await pauseRes.json()) as {
      state: import('../src/engine/types.ts').ExecutionRiskState;
    };
    assert.equal(paused.state.tradingHalt.halted, true);
    assert.equal(paused.state.tradingHalt.reasonCode, 'MANUAL_PAUSE');
    assert.equal(paused.state.activeOrders.length, 0);
    const ordersAtPause = paused.state.executionSummary.totalOrdersCreated;

    // Step 10 ticks while paused -> zero new orders created
    await fetch(`${baseUrl}/api/market/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 10 }),
    });
    const whilePausedRes = await fetch(`${baseUrl}/api/risk/state`);
    const whilePaused = (await whilePausedRes.json()) as import('../src/engine/types.ts').ExecutionRiskState;
    assert.equal(whilePaused.activeOrders.length, 0);
    assert.equal(whilePaused.executionSummary.totalOrdersCreated, ordersAtPause);

    // Resume trading -> restores quoting
    const resumeRes = await fetch(`${baseUrl}/api/risk/trading/resume`, { method: 'POST' });
    assert.equal(resumeRes.status, 200);
    const resumed = (await resumeRes.json()) as {
      state: import('../src/engine/types.ts').ExecutionRiskState;
    };
    assert.equal(resumed.state.tradingHalt.halted, false);
    assert.ok(resumed.state.activeOrders.length > 0);

    // Reset risk controls to defaults
    const resetCtrlRes = await fetch(`${baseUrl}/api/risk/controls/reset`, { method: 'POST' });
    assert.equal(resetCtrlRes.status, 200);
  });

  it('executes deterministic Phase 7 multi-strategy backtests, caches latest run, and validates bad inputs', async () => {
    const initialLatestRes = await fetch(`${baseUrl}/api/backtest/latest`);
    assert.equal(initialLatestRes.status, 200);
    const initialLatest = (await initialLatestRes.json()) as {
      hasRun: boolean;
      strategies: Array<{ id: string }>;
      result: unknown;
    };
    assert.equal(initialLatest.hasRun, false);
    assert.equal(initialLatest.strategies.length, 4);

    const payload = {
      symbol: 'YUBI-BOND-10Y',
      initialCapital: 100000,
      startingInventory: 20,
      durationSteps: 80,
      seed: 70707,
      scenario: 'TOXIC_FLOW',
      selectedStrategy: 'ADVERSE_SELECTION_AWARE',
      strategyMode: 'BALANCED',
      baseHalfSpreadBps: 1.5,
      maxInventoryLimit: 200,
      makerFeeBps: 0.5,
      slippageBps: 0.25,
    };

    const run1Res = await fetch(`${baseUrl}/api/backtest/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(run1Res.status, 200);
    const run1 = (await run1Res.json()) as import('../src/engine/types.ts').BacktestRunResult;
    assert.equal(run1.strategies.length, 4);
    assert.equal(run1.marketSummary.durationSteps, 80);
    assert.ok(run1.reproducibilityHash.startsWith('BT-'));
    for (const s of run1.strategies) {
      assert.equal(s.metrics.isInternallyConsistent, true);
    }

    // Re-running with identical config produces identical reproducibility hash
    const run2Res = await fetch(`${baseUrl}/api/backtest/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(run2Res.status, 200);
    const run2 = (await run2Res.json()) as import('../src/engine/types.ts').BacktestRunResult;
    assert.equal(run2.reproducibilityHash, run1.reproducibilityHash);

    // /api/backtest/latest now returns cached result
    const afterLatestRes = await fetch(`${baseUrl}/api/backtest/latest`);
    assert.equal(afterLatestRes.status, 200);
    const afterLatest = (await afterLatestRes.json()) as {
      hasRun: boolean;
      result: import('../src/engine/types.ts').BacktestRunResult | null;
    };
    assert.equal(afterLatest.hasRun, true);
    assert.equal(afterLatest.result?.reproducibilityHash, run1.reproducibilityHash);

    // Invalid backtest payload rejected with 400
    const badRes = await fetch(`${baseUrl}/api/backtest/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        durationSteps: 5000,
        startingInventory: 999,
        slippageBps: -2,
      }),
    });
    assert.equal(badRes.status, 400);
  });

  it('propagates all 8 Settings fields to live simulator, strategy, risk controls, and adverse selection engines', async () => {
    const customSettings = {
      symbol: 'YUBI-AUDIT-5Y',
      seed: 13579,
      tickSize: 0.05,
      lotSize: 35,
      baseSpreadBps: 10,
      maxInventory: 250,
      maxDrawdownPct: 1.5,
      toxicityThreshold: 0.7,
    };

    const putRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(customSettings),
    });
    assert.equal(putRes.status, 200);
    const putBody = (await putRes.json()) as {
      settings: import('../src/engine/types.ts').SimulationSettings;
    };
    assert.equal(putBody.settings.symbol, 'YUBI-AUDIT-5Y');
    assert.equal(putBody.settings.seed, 13579);
    assert.equal(putBody.settings.tickSize, 0.05);
    assert.equal(putBody.settings.lotSize, 35);
    assert.equal(putBody.settings.baseSpreadBps, 10);
    assert.equal(putBody.settings.maxInventory, 250);
    assert.equal(putBody.settings.maxDrawdownPct, 1.5);
    assert.equal(putBody.settings.toxicityThreshold, 0.7);

    const [mktRes, stratRes, riskRes, snapRes] = await Promise.all([
      fetch(`${baseUrl}/api/market/state`),
      fetch(`${baseUrl}/api/strategy/state`),
      fetch(`${baseUrl}/api/risk/state`),
      fetch(`${baseUrl}/api/dashboard/snapshot`),
    ]);
    const mkt = (await mktRes.json()) as import('../src/engine/types.ts').MarketSimulatorState;
    const strat = (await stratRes.json()) as import('../src/engine/types.ts').TradingAgentState;
    const risk = (await riskRes.json()) as import('../src/engine/types.ts').ExecutionRiskState;
    const snap = (await snapRes.json()) as import('../src/engine/types.ts').DashboardSnapshot;

    // Verify all 8 parameters genuinely took effect in the backend engines
    assert.equal(mkt.config.symbol, 'YUBI-AUDIT-5Y');
    assert.equal(mkt.config.seed, 13579);
    assert.equal(mkt.config.tickSize, 0.05);
    assert.equal(strat.config.baseQuoteSize, 35);
    assert.equal(strat.config.baseHalfSpreadBps, 5);
    assert.equal(strat.config.maxLongInventory, 250);
    assert.equal(strat.config.maxShortInventory, 250);
    assert.equal(risk.riskControls.maxInventoryLimit, 250);
    assert.equal(risk.riskControls.maxDrawdownLimit, 1500);
    assert.equal(risk.config.highThreshold, 0.7);

    // Verify Step-0 dashboard snapshot contains strictly 1 live point (zero Phase 1 placeholder data)
    assert.equal(snap.isPlaceholder, false);
    assert.equal(snap.priceSeries.length, 1);
    assert.equal(snap.priceSeries[0].step, 0);

    // Reset restores baseline defaults across all engines
    const resetRes = await fetch(`${baseUrl}/api/settings/reset`, { method: 'POST' });
    assert.equal(resetRes.status, 200);
    const afterResetStrat = (await (
      await fetch(`${baseUrl}/api/strategy/state`)
    ).json()) as import('../src/engine/types.ts').TradingAgentState;
    assert.equal(afterResetStrat.config.mode, 'BALANCED');
  });

  it('replays bundled data/sample_market_data.json through all 4 strategies via POST /api/backtest/replay-sample', async () => {
    const res = await fetch(`${baseUrl}/api/backtest/replay-sample`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'TOXIC_FLOW', initialCapital: 100000, maxInventoryLimit: 300 }),
    });
    assert.equal(res.status, 200);
    const result = (await res.json()) as import('../src/engine/types.ts').BacktestRunResult;
    assert.equal(result.strategies.length, 4);
    assert.equal(result.marketSummary.scenario, 'TOXIC_FLOW');
    assert.ok(result.runId.includes('SAMPLE'));
    assert.ok(
      result.benchmarkAssumptions.some((a) => a.includes('data/sample_market_data.json'))
    );
    for (const strat of result.strategies) {
      assert.equal(strat.metrics.isInternallyConsistent, true);
      assert.ok(strat.metrics.maxInventory <= 300);
    }
  });

  it('loads sample synthetic market data automatically at startup when loadSampleDataOnStartup is enabled', async () => {
    const app = express();
    app.use(express.json());
    const bundle = createApiRouterWithServices({
      loadSampleDataOnStartup: true,
      sampleDataPath: 'data/sample_market_data.json',
      sampleScenario: 'TOXIC_FLOW',
      warmupSteps: 20,
    });
    app.use('/api', bundle.router);

    const startupServer = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = startupServer.address() as AddressInfo;
      const url = `http://127.0.0.1:${addr.port}`;

      assert.equal(bundle.startupSample.loaded, true);
      assert.equal(bundle.startupSample.eventCount, 251);
      assert.equal(bundle.startupSample.scenario, 'TOXIC_FLOW');

      const healthRes = await fetch(`${url}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as {
        sampleDataLoaded: boolean;
        sampleDataEvents: number;
        hasBacktestRun: boolean;
        simulatorStep: number;
        accountingConsistent: boolean;
      };
      assert.equal(health.sampleDataLoaded, true);
      assert.equal(health.sampleDataEvents, 251);
      assert.equal(health.hasBacktestRun, true);
      assert.equal(health.simulatorStep, 20);
      assert.equal(health.accountingConsistent, true);

      const latestRes = await fetch(`${url}/api/backtest/latest`);
      const latest = (await latestRes.json()) as {
        hasRun: boolean;
        result: { runId: string; strategies: unknown[] } | null;
      };
      assert.equal(latest.hasRun, true);
      assert.ok(latest.result?.runId.includes('SAMPLE'));
      assert.equal(latest.result?.strategies.length, 4);
    } finally {
      bundle.marketService.dispose();
      await new Promise<void>((resolve, reject) => {
        startupServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});



