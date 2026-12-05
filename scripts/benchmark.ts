/**
 * Phase 9 Performance Benchmark Suite — YubiMM End-to-End Quantitative Pipeline.
 *
 * Benchmarks real wall-clock runtime, throughput (events/sec), per-event latency
 * percentiles (avg, p50, p95, p99), and Node.js memory usage (RSS & Heap delta)
 * across 1,000, 10,000, and 100,000 market events through the complete live pipeline:
 *   SyntheticMarketSimulator -> MarketAnalysisEngine -> TradingAgentCoordinator
 *   (StrategyEngine + SimulatedOrderExecutionEngine + InventoryManager
 *    + AdverseSelectionDetector + RiskProtectionEngine + RiskManagementEngine)
 *
 * All measurements are live, reproducible, and never fabricated.
 */

import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { TradingAgentCoordinator } from '../src/engine/executionEngine.ts';
import { MarketAnalysisEngine } from '../src/engine/marketAnalysis.ts';
import { SyntheticMarketSimulator } from '../src/engine/marketSimulator.ts';

interface BenchmarkResult {
  events: number;
  elapsedMs: number;
  eventsPerSec: number;
  avgLatencyUs: number;
  p50LatencyUs: number;
  p95LatencyUs: number;
  p99LatencyUs: number;
  maxLatencyUs: number;
  totalFills: number;
  totalOrdersCreated: number;
  finalInventory: number;
  accountingConsistent: boolean;
  rssBeforeMb: number;
  rssAfterMb: number;
  heapBeforeMb: number;
  heapAfterMb: number;
  heapDeltaMb: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

function runWorkload(events: number, seed: number): BenchmarkResult {
  const sim = new SyntheticMarketSimulator({
    symbol: 'YUBI-BOND-10Y',
    seed,
    scenario: 'TOXIC_FLOW',
    speedMs: 500,
    initialPrice: 100,
    tickSize: 0.01,
    depthLevels: 10,
  });
  const analysis = new MarketAnalysisEngine();
  const coord = new TradingAgentCoordinator(
    { mode: 'BALANCED', maxLongInventory: 400, maxShortInventory: 400 },
    { circuitBreakerEnabled: true },
    {
      maxInventoryLimit: 400,
      maxOrderQuantity: 100,
      maxNotionalExposure: 60000,
      maxDailyLoss: 50000,
      maxDrawdownLimit: 50000,
      maxPermittedSpreadBps: 80,
      maxVolatilityThresholdBps: 120,
      makerFeeBps: 0.5,
      circuitBreakerEnabled: true,
    }
  );

  const init = sim.getState();
  analysis.reset(init.config.symbol);
  coord.reset(init.config.symbol, init.config.tickSize);
  const initPt = analysis.ingest(init.orderBook, [], init.step);
  coord.onMarketTick({
    step: init.step,
    orderBook: init.orderBook,
    analysis: initPt,
    stepTrades: [],
    tickSize: init.config.tickSize,
  });

  // Sample latency on every tick for 1k/10k, and every 5th tick for 100k to keep benchmark overhead minimal
  const sampleStride = events >= 100000 ? 5 : 1;
  const latenciesUs: number[] = [];

  if (typeof globalThis.gc === 'function') {
    globalThis.gc();
  }
  const memBefore = process.memoryUsage();
  const startWall = performance.now();

  for (let i = 1; i <= events; i++) {
    const t0 = i % sampleStride === 0 ? performance.now() : 0;

    const s = sim.step();
    const stepTrades = s.recentTrades.filter((t) => t.step === s.step);
    const pt = analysis.ingest(s.orderBook, stepTrades, s.step);
    coord.onMarketTick({
      step: s.step,
      orderBook: s.orderBook,
      analysis: pt,
      stepTrades,
      tickSize: s.config.tickSize,
    });

    if (t0 > 0) {
      latenciesUs.push((performance.now() - t0) * 1000);
    }
  }

  const elapsedMs = performance.now() - startWall;
  const memAfter = process.memoryUsage();
  const risk = coord.getExecutionRiskState();

  latenciesUs.sort((a, b) => a - b);

  return {
    events,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    eventsPerSec: Math.round((events / elapsedMs) * 1000),
    avgLatencyUs: Number(((elapsedMs * 1000) / events).toFixed(2)),
    p50LatencyUs: Number(percentile(latenciesUs, 0.5).toFixed(2)),
    p95LatencyUs: Number(percentile(latenciesUs, 0.95).toFixed(2)),
    p99LatencyUs: Number(percentile(latenciesUs, 0.99).toFixed(2)),
    maxLatencyUs: Number((latenciesUs[latenciesUs.length - 1] ?? 0).toFixed(2)),
    totalFills: risk.executionSummary.totalFills,
    totalOrdersCreated: risk.executionSummary.totalOrdersCreated,
    finalInventory: risk.accounting.currentInventory,
    accountingConsistent: risk.accounting.isInternallyConsistent,
    rssBeforeMb: Number((memBefore.rss / (1024 * 1024)).toFixed(2)),
    rssAfterMb: Number((memAfter.rss / (1024 * 1024)).toFixed(2)),
    heapBeforeMb: Number((memBefore.heapUsed / (1024 * 1024)).toFixed(2)),
    heapAfterMb: Number((memAfter.heapUsed / (1024 * 1024)).toFixed(2)),
    heapDeltaMb: Number(((memAfter.heapUsed - memBefore.heapUsed) / (1024 * 1024)).toFixed(2)),
  };
}

function main() {
  const cpus = os.cpus();
  const env = {
    nodeVersion: process.version,
    platform: `${os.platform()} ${os.release()} (${os.arch()})`,
    cpuModel: cpus[0]?.model ?? 'Unknown CPU',
    cpuCores: cpus.length,
    totalMemoryGb: Number((os.totalmem() / (1024 ** 3)).toFixed(2)),
    scenario: 'TOXIC_FLOW',
    seed: 99001,
    depthLevels: 10,
  };

  // Short JIT warm-up (200 ticks, discarded)
  runWorkload(200, 12345);

  const workloads = [1000, 10000, 100000];
  const results: BenchmarkResult[] = [];
  for (const n of workloads) {
    results.push(runWorkload(n, env.seed));
  }

  console.log(JSON.stringify({ environment: env, results }, null, 2));
}

main();
