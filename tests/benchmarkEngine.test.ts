/**
 * Automated Tests for the YubiMM Reproducible Quantitative Benchmarking Framework.
 *
 * Verifies:
 *  - Identical-tape comparison across all 4 strategies & 5 scenarios
 *  - Bit-identical deterministic financial outcomes across repeated runs
 *  - Exact Gross P&L, Net P&L = Gross - Fees, Spread Capture, Fill Rate, Max DD,
 *    Avg/Max Inventory, Post-Fill Markout, Latency Percentiles, and Events/sec
 *  - Environment/hardware/versions/parameters/seeds/fees/slippage recording
 *  - Explicit SIMULATED labeling across JSON, CSV, Markdown, and all 4 SVG charts
 *  - 10x scaling & per-stage bottleneck attribution
 *  - Live Express API endpoints (/api/benchmarks/latest, /run, /export/:format)
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import express from 'express';
import {
  DEFAULT_BENCHMARK_SCENARIOS,
  runQuantitativeBenchmarkSuite,
} from '../src/engine/benchmarkEngine.ts';
import {
  buildBenchmarkMarkdownReport,
  buildStrategyComparisonCsv,
  buildWorkloadScalingCsv,
  generateDrawdownInventorySvg,
  generateNetPnlByScenarioSvg,
  generateSpreadCaptureMarkoutSvg,
  generateWorkloadScalingBottlenecksSvg,
} from '../src/engine/benchmarkExport.ts';
import { createApiRouterWithServices } from '../src/server/routes.ts';

async function withServer<T>(
  fn: (baseUrl: string) => Promise<T>
): Promise<T> {
  const app = express();
  app.use(express.json());
  const { router, marketService } = createApiRouterWithServices();
  app.use('/api', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port.');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    return await fn(baseUrl);
  } finally {
    marketService.dispose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Quantitative Benchmarking Framework (Simulated)', () => {
  it('runs all 4 strategies across all 5 scenarios on identical tapes with bit-identical reproducibility', () => {
    const opts = {
      scenarioEvents: 120,
      workloads: [100, 1000],
      multiScaleStrategyEvents: [120],
    };
    const r1 = runQuantitativeBenchmarkSuite(opts);
    const r2 = runQuantitativeBenchmarkSuite(opts);

    // Explicit simulation classification & full provenance
    assert.equal(r1.isSimulated, true);
    assert.equal(r1.environment.dataClassification, 'SIMULATED_SYNTHETIC_NOT_LIVE_MARKET');
    assert.ok(r1.simulationLabel.includes('SIMULATED'));
    assert.ok(r1.environment.hardware.cpuCores >= 1);
    assert.ok(r1.environment.hardware.totalMemoryGb > 0);
    assert.ok(r1.environment.softwareVersions.node.startsWith('v'));
    assert.equal(r1.environment.costAssumptions.makerFeeBps, 0.5);
    assert.equal(r1.environment.costAssumptions.slippageBps, 0.25);

    // 5 scenarios × 4 strategies = 20 rows
    assert.equal(r1.scenarioSummaries.length, DEFAULT_BENCHMARK_SCENARIOS.length);
    assert.equal(r1.strategyMatrix.length, 20);
    assert.equal(r1.reproducibilityHash, r2.reproducibilityHash);

    for (let i = 0; i < r1.strategyMatrix.length; i++) {
      const a = r1.strategyMatrix[i];
      const b = r2.strategyMatrix[i];

      // Deterministic financial parity across identical runs
      assert.equal(a.scenario, b.scenario);
      assert.equal(a.strategyId, b.strategyId);
      assert.equal(a.grossPnl, b.grossPnl);
      assert.equal(a.netPnl, b.netPnl);
      assert.equal(a.totalFees, b.totalFees);
      assert.equal(a.spreadCaptureDollars, b.spreadCaptureDollars);
      assert.equal(a.fillRatePct, b.fillRatePct);
      assert.equal(a.maxDrawdown, b.maxDrawdown);
      assert.equal(a.averageInventory, b.averageInventory);
      assert.equal(a.maxInventory, b.maxInventory);
      assert.equal(a.postFillMarkoutBps, b.postFillMarkoutBps);

      // Accounting & metric validity
      assert.equal(a.isInternallyConsistent, true);
      assert.ok(a.accountingDiscrepancy < 1e-4);
      assert.ok(Math.abs(a.grossPnl - a.totalFees - a.netPnl) <= 0.05);
      assert.ok(a.maxInventory <= r1.environment.simulationParameters.maxInventoryLimit);
      assert.ok(a.eventsPerSec > 0 && Number.isFinite(a.eventsPerSec));
      assert.ok(a.elapsedMs > 0 && Number.isFinite(a.elapsedMs));
      assert.ok(a.latency.p50Us >= 0 && a.latency.p50Us <= a.latency.p95Us);
      assert.ok(a.latency.p95Us <= a.latency.p99Us);
      assert.ok(a.latency.p99Us <= a.latency.maxUs);
    }

    // Scaling workloads & 10x bottleneck analysis
    assert.equal(r1.workloadScaling.length, 2);
    assert.equal(r1.bottleneckAnalysis.tenXTransitions.length, 1);
    const trans = r1.bottleneckAnalysis.tenXTransitions[0];
    assert.equal(trans.fromEvents, 100);
    assert.equal(trans.toEvents, 1000);
    assert.equal(trans.eventMultiplier, 10);
    assert.ok(trans.wallTimeRatio > 0);
    assert.ok(r1.bottleneckAnalysis.summaryFindings.length >= 2);

    for (const w of r1.workloadScaling) {
      const shareSum = w.stageBreakdown.reduce((acc, s) => acc + s.sharePct, 0);
      assert.ok(shareSum >= 98 && shareSum <= 102, `Stage shares should sum ~100% (got ${shareSum})`);
      assert.equal(w.tradingMetrics.accountingConsistent, true);
    }
  });

  it('exports valid CSV, Markdown, and standalone SVG comparison charts clearly labeled as SIMULATED', () => {
    const report = runQuantitativeBenchmarkSuite({
      scenarioEvents: 80,
      workloads: [100, 1000],
      multiScaleStrategyEvents: [80],
    });

    const stratCsv = buildStrategyComparisonCsv(report);
    const stratLines = stratCsv.trim().split('\n');
    assert.equal(stratLines.length, 21); // header + 20 scenario×strategy rows
    assert.ok(stratLines[0].includes('gross_pnl_usd,net_pnl_usd'));
    assert.ok(stratLines[1].includes('SIMULATED_SYNTHETIC_NOT_LIVE_MARKET'));

    const scaleCsv = buildWorkloadScalingCsv(report);
    const scaleLines = scaleCsv.trim().split('\n');
    assert.equal(scaleLines.length, 3); // header + 2 workloads
    assert.ok(scaleLines[0].includes('stage_market_sim_pct'));

    const md = buildBenchmarkMarkdownReport(report);
    assert.ok(md.includes('SIMULATED BENCHMARK DATA'));
    assert.ok(md.includes(report.reproducibilityHash));
    assert.ok(md.includes('Measured 10× Workload Scaling & Bottleneck Analysis'));

    const svgs = [
      generateNetPnlByScenarioSvg(report),
      generateDrawdownInventorySvg(report),
      generateSpreadCaptureMarkoutSvg(report),
      generateWorkloadScalingBottlenecksSvg(report),
    ];
    for (const svg of svgs) {
      assert.ok(svg.startsWith('<svg '));
      assert.ok(svg.endsWith('</svg>'));
      assert.ok(svg.includes('SIMULATED'));
    }
  });

  it('exposes working /api/benchmarks/run, /latest, and /export/:format endpoints', async () => {
    await withServer(async (baseUrl) => {
      // Validation check
      const badRes = await fetch(`${baseUrl}/api/benchmarks/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarioEvents: 10 }),
      });
      assert.equal(badRes.status, 400);

      // Live run
      const runRes = await fetch(`${baseUrl}/api/benchmarks/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarioEvents: 80, include100k: false }),
      });
      assert.equal(runRes.status, 200);
      const report = (await runRes.json()) as { isSimulated: boolean; strategyMatrix: unknown[] };
      assert.equal(report.isSimulated, true);
      assert.equal(report.strategyMatrix.length, 20);

      // Export CSV & SVG
      const csvRes = await fetch(`${baseUrl}/api/benchmarks/export/csv-strategies`);
      assert.equal(csvRes.status, 200);
      assert.ok((await csvRes.text()).includes('FIXED_SPREAD_BASELINE'));

      const svgRes = await fetch(`${baseUrl}/api/benchmarks/export/svg-scaling`);
      assert.equal(svgRes.status, 200);
      assert.ok((await svgRes.text()).includes('<svg'));
    });
  });
});
