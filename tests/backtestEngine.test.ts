import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BACKTEST_CONFIG,
  generateMarketTape,
  runDeterministicBacktest,
} from '../src/engine/backtestEngine.ts';
import type { BacktestConfig, MarketScenarioId } from '../src/engine/types.ts';

describe('Phase 7 Deterministic Multi-Strategy Backtesting Engine', () => {
  it('reproduces bit-identical metrics, series, and reproducibilityHash for identical seed and config', () => {
    const config: BacktestConfig = {
      ...DEFAULT_BACKTEST_CONFIG,
      seed: 13379,
      scenario: 'TOXIC_FLOW',
      durationSteps: 120,
      makerFeeBps: 0.5,
      slippageBps: 0.25,
    };

    const run1 = runDeterministicBacktest(config);
    const run2 = runDeterministicBacktest(config);

    assert.equal(run1.reproducibilityHash, run2.reproducibilityHash);
    assert.ok(run1.reproducibilityHash.startsWith('BT-'));
    assert.deepEqual(run1.marketSummary, run2.marketSummary);
    assert.deepEqual(run1.strategies, run2.strategies);
    assert.deepEqual(run1.marketToxicitySeries, run2.marketToxicitySeries);

    // Changing only the seed must change the tape and reproducibility hash
    const runDifferentSeed = runDeterministicBacktest({ ...config, seed: 99991 });
    assert.notEqual(run1.reproducibilityHash, runDifferentSeed.reproducibilityHash);
  });

  it('replays identical market tape across all 4 strategies and enforces hard inventory & accounting invariants', () => {
    const config: BacktestConfig = {
      ...DEFAULT_BACKTEST_CONFIG,
      seed: 42019,
      scenario: 'HIGH_VOLATILITY',
      durationSteps: 160,
      maxInventoryLimit: 120,
      baseHalfSpreadBps: 1.5,
      makerFeeBps: 0.4,
      slippageBps: 0.2,
    };

    const result = runDeterministicBacktest(config);

    assert.equal(result.strategies.length, 4);
    assert.deepEqual(
      result.strategies.map((s) => s.strategyId),
      [
        'FIXED_SPREAD_BASELINE',
        'INVENTORY_AWARE',
        'DYNAMIC_SPREAD',
        'ADVERSE_SELECTION_AWARE',
      ]
    );
    assert.ok(result.benchmarkAssumptions.length >= 5);
    assert.equal(result.marketToxicitySeries.length, config.durationSteps + 1);

    for (const strat of result.strategies) {
      // Exact series length: step 0 .. durationSteps
      assert.equal(strat.series.length, config.durationSteps + 1);
      assert.equal(strat.series[0].step, 0);
      assert.equal(strat.series[config.durationSteps].step, config.durationSteps);

      // Step 0 starts at initial capital
      assert.ok(Math.abs(strat.series[0].equity - config.initialCapital) < 1e-4);

      // Hard inventory limit respected at every tick
      for (const pt of strat.series) {
        assert.ok(
          Math.abs(pt.inventory) <= config.maxInventoryLimit,
          `${strat.strategyId} exceeded inventory limit at step ${pt.step}: ${pt.inventory}`
        );
        assert.ok(pt.drawdown >= 0);
      }

      // Double-entry accounting invariant exact
      assert.equal(strat.metrics.isInternallyConsistent, true);
      assert.ok(strat.metrics.accountingDiscrepancy < 1e-3);

      // Realized + Unrealized - Fees === Net P&L (strict separation of MtM vs Realized)
      const reconstructedNet =
        strat.metrics.realizedPnl + strat.metrics.unrealizedPnl - strat.metrics.totalFees;
      assert.ok(
        Math.abs(reconstructedNet - strat.metrics.totalNetPnl) < 0.05,
        `${strat.strategyId}: reconstructed ${reconstructedNet} vs net ${strat.metrics.totalNetPnl}`
      );

      // Transaction costs equal fees + slippage cost
      assert.ok(
        Math.abs(
          strat.metrics.transactionCosts -
            (strat.metrics.totalFees + strat.metrics.totalSlippageCost)
        ) < 0.05
      );
    }
  });

  it('handles non-zero starting inventory, fees, and slippage without breaking equity conservation', () => {
    const config: BacktestConfig = {
      ...DEFAULT_BACKTEST_CONFIG,
      seed: 51515,
      scenario: 'NORMAL',
      initialCapital: 250000,
      startingInventory: 80,
      maxInventoryLimit: 200,
      durationSteps: 100,
      makerFeeBps: 1.0,
      slippageBps: 0.75,
    };

    const result = runDeterministicBacktest(config);

    for (const strat of result.strategies) {
      assert.equal(strat.series[0].inventory, 80);
      assert.ok(Math.abs(strat.series[0].equity - 250000) < 1e-4);
      assert.equal(strat.metrics.isInternallyConsistent, true);
      assert.ok(strat.metrics.accountingDiscrepancy < 1e-3);

      if (strat.metrics.numberOfTrades > 0) {
        assert.ok(strat.metrics.totalFees > 0, `${strat.strategyId} should incur maker fees`);
        assert.ok(
          strat.metrics.totalSlippageCost > 0,
          `${strat.strategyId} should incur slippage cost when slippageBps > 0`
        );
        assert.ok(strat.metrics.fillRatePct >= 0 && strat.metrics.fillRatePct <= 100);
      }
    }
  });

  it('withholds risk-adjusted Sharpe/Sortino cleanly when active return sample size is insufficient', () => {
    const config: BacktestConfig = {
      ...DEFAULT_BACKTEST_CONFIG,
      seed: 2024,
      scenario: 'NORMAL',
      durationSteps: 20,
      baseHalfSpreadBps: 45, // Very wide spread -> minimal/zero fills & inactive return steps
      makerFeeBps: 0.5,
      slippageBps: 0,
    };

    const result = runDeterministicBacktest(config);
    for (const strat of result.strategies) {
      if (strat.metrics.numberOfTrades === 0) {
        assert.equal(strat.metrics.sharpePerStep, null);
        assert.equal(strat.metrics.sortinoPerStep, null);
        assert.ok(strat.metrics.riskAdjustedNote.toLowerCase().includes('withheld'));
      }
    }
  });

  it('generates valid market tapes across all 5 market regimes', () => {
    const scenarios: MarketScenarioId[] = [
      'NORMAL',
      'BULLISH',
      'BEARISH',
      'HIGH_VOLATILITY',
      'TOXIC_FLOW',
    ];

    for (const scenario of scenarios) {
      const cfg: BacktestConfig = {
        ...DEFAULT_BACKTEST_CONFIG,
        scenario,
        durationSteps: 40,
      };
      const generated = generateMarketTape(cfg);
      assert.equal(generated.tape.length, 41);
      assert.equal(generated.marketSummary.scenario, scenario);
      assert.ok(generated.marketSummary.startPrice > 0 && generated.marketSummary.endPrice > 0);
      assert.ok(generated.marketSummary.highPrice >= generated.marketSummary.lowPrice);
    }
  });

  it('enforces RiskManagementEngine hard volatility/loss halts inside ADVERSE_SELECTION_AWARE backtest replay', () => {
    const tightVolResult = runDeterministicBacktest({
      ...DEFAULT_BACKTEST_CONFIG,
      scenario: 'HIGH_VOLATILITY',
      durationSteps: 100,
      seed: 42019,
      maxVolatilityThresholdBps: 5, // Tight threshold -> must trigger RiskManagementEngine VOLATILITY_THRESHOLD halt
    });
    const full = tightVolResult.strategies.find(
      (s) => s.strategyId === 'ADVERSE_SELECTION_AWARE'
    )!;
    assert.ok(full.metrics.haltedSteps > 0, 'Expected RiskManagementEngine volatility halt during replay');
    assert.equal(full.metrics.isInternallyConsistent, true);
    assert.ok(full.metrics.maxInventory <= DEFAULT_BACKTEST_CONFIG.maxInventoryLimit);
  });
});
