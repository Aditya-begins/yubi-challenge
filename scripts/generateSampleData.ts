/**
 * Deterministic Sample Evaluation Data Generator (Phase 10).
 *
 * Generates reproducible synthetic market data (L2 order book snapshots + aggressive
 * market trades) and 4-strategy backtest comparison outputs using the exact
 * YubiMM simulator and backtesting engine, writing them to:
 *   - data/sample_market_data.json
 *   - data/sample_backtest_results.json
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_BACKTEST_CONFIG,
  generateMarketTape,
  runDeterministicBacktest,
} from '../src/engine/backtestEngine.ts';
import type { BacktestConfig } from '../src/engine/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');

function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const toxicConfig: BacktestConfig = {
    ...DEFAULT_BACKTEST_CONFIG,
    seed: 42019,
    scenario: 'TOXIC_FLOW',
    durationSteps: 250,
    initialCapital: 100000,
    startingInventory: 0,
    maxInventoryLimit: 300,
    baseHalfSpreadBps: 1.5,
    makerFeeBps: 0.5,
    slippageBps: 0.25,
  };

  const normalConfig: BacktestConfig = {
    ...toxicConfig,
    scenario: 'NORMAL',
  };

  const toxicTapeBundle = generateMarketTape(toxicConfig);
  const normalTapeBundle = generateMarketTape(normalConfig);

  const sampleMarketData = {
    provenance: {
      generator: 'YubiMM SyntheticMarketSimulator',
      dataMode: 'SIMULATED_SYNTHETIC',
      isLiveCompetitionData: false,
      seed: 42019,
      symbol: toxicConfig.symbol,
      tickSize: toxicConfig.tickSize,
      depthLevels: 10,
      note: 'Deterministic seeded synthetic L2 market data for offline evaluation and reproducible demos.',
    },
    scenarios: {
      TOXIC_FLOW: {
        summary: toxicTapeBundle.marketSummary,
        events: toxicTapeBundle.tape.map((t) => ({
          step: t.step,
          timestamp: t.timestamp,
          referencePrice: t.referencePrice,
          midPrice: t.orderBook.midPrice,
          bestBid: t.orderBook.bids[0]?.price ?? 0,
          bestAsk: t.orderBook.asks[0]?.price ?? 0,
          spreadBps: t.orderBook.spreadBps,
          imbalance: t.orderBook.imbalance,
          fairPrice: t.analysis.fairPrice,
          volatilityBps: t.analysis.shortTermVolatilityBps,
          marketToxicityScore: t.marketToxicityScore,
          topBids: t.orderBook.bids.slice(0, 5),
          topAsks: t.orderBook.asks.slice(0, 5),
          trades: t.stepTrades,
        })),
      },
      NORMAL: {
        summary: normalTapeBundle.marketSummary,
        events: normalTapeBundle.tape.map((t) => ({
          step: t.step,
          timestamp: t.timestamp,
          referencePrice: t.referencePrice,
          midPrice: t.orderBook.midPrice,
          bestBid: t.orderBook.bids[0]?.price ?? 0,
          bestAsk: t.orderBook.asks[0]?.price ?? 0,
          spreadBps: t.orderBook.spreadBps,
          imbalance: t.orderBook.imbalance,
          fairPrice: t.analysis.fairPrice,
          volatilityBps: t.analysis.shortTermVolatilityBps,
          marketToxicityScore: t.marketToxicityScore,
          topBids: t.orderBook.bids.slice(0, 5),
          topAsks: t.orderBook.asks.slice(0, 5),
          trades: t.stepTrades,
        })),
      },
    },
  };

  const toxicBacktest = runDeterministicBacktest(toxicConfig);
  const normalBacktest = runDeterministicBacktest(normalConfig);

  const summarizeRun = (run: ReturnType<typeof runDeterministicBacktest>) => ({
    runId: run.runId,
    reproducibilityHash: run.reproducibilityHash,
    config: run.config,
    marketSummary: run.marketSummary,
    benchmarkAssumptions: run.benchmarkAssumptions,
    strategies: run.strategies.map((s) => ({
      strategyId: s.strategyId,
      name: s.name,
      metrics: s.metrics,
    })),
  });

  const sampleBacktestResults = {
    dataMode: 'SIMULATED_SYNTHETIC',
    isLiveCompetitionData: false,
    runs: {
      TOXIC_FLOW: summarizeRun(toxicBacktest),
      NORMAL: summarizeRun(normalBacktest),
    },
  };

  const marketPath = path.join(DATA_DIR, 'sample_market_data.json');
  const backtestPath = path.join(DATA_DIR, 'sample_backtest_results.json');

  fs.writeFileSync(marketPath, JSON.stringify(sampleMarketData, null, 2) + '\n', 'utf8');
  fs.writeFileSync(backtestPath, JSON.stringify(sampleBacktestResults, null, 2) + '\n', 'utf8');

  console.log(JSON.stringify(sampleBacktestResults, null, 2));
}

main();
