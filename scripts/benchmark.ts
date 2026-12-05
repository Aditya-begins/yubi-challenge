/**
 * Reproducible Quantitative Benchmark CLI Runner for YubiMM.
 *
 * Usage:
 *   npm run benchmark                       -> Full suite (5 scenarios x 4 strategies @ 1,000 events,
 *                                              multi-scale 4-strategy 1k & 10k, streaming 1k/10k/100k)
 *   npm run benchmark -- --quick            -> Fast validation run (250 scenario events, 1k/10k scaling)
 *   npm run benchmark -- --events=2000      -> Custom scenario event count
 *   npm run benchmark -- --workloads=1000,10000,100000
 *
 * Exports real measured artifacts into ./benchmarks/:
 *   - benchmarks/benchmark_results.json
 *   - benchmarks/strategy_comparison.csv
 *   - benchmarks/workload_scaling.csv
 *   - benchmarks/benchmark_report.md
 *   - benchmarks/charts/net_pnl_by_scenario.svg
 *   - benchmarks/charts/drawdown_and_inventory.svg
 *   - benchmarks/charts/spread_capture_and_markout.svg
 *   - benchmarks/charts/workload_scaling_bottlenecks.svg
 */

import fs from 'node:fs';
import path from 'node:path';
import { runQuantitativeBenchmarkSuite } from '../src/engine/benchmarkEngine.ts';
import {
  buildBenchmarkMarkdownReport,
  buildStrategyComparisonCsv,
  buildWorkloadScalingCsv,
  generateDrawdownInventorySvg,
  generateNetPnlByScenarioSvg,
  generateSpreadCaptureMarkoutSvg,
  generateWorkloadScalingBottlenecksSvg,
} from '../src/engine/benchmarkExport.ts';

function parseArgs(argv: string[]) {
  const quick = argv.includes('--quick');
  let scenarioEvents = quick ? 250 : 1000;
  let workloads = quick ? [1000, 10000] : [1000, 10000, 100000];
  let multiScaleStrategyEvents = quick ? [250, 1000] : [1000, 10000];

  for (const arg of argv) {
    if (arg.startsWith('--events=')) {
      const n = Number(arg.slice('--events='.length));
      if (Number.isInteger(n) && n >= 50) scenarioEvents = n;
    } else if (arg.startsWith('--workloads=')) {
      const parsed = arg
        .slice('--workloads='.length)
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n >= 100);
      if (parsed.length > 0) workloads = parsed;
    }
  }

  return { quick, scenarioEvents, workloads, multiScaleStrategyEvents };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  console.log('=====================================================================');
  console.log(' YubiMM Reproducible Quantitative Benchmarking Suite (SIMULATED)');
  console.log('=====================================================================');
  console.log(
    `Running 5 scenarios x 4 strategies (${opts.scenarioEvents} events/scenario), ` +
      `multi-scale 4-strategy (${opts.multiScaleStrategyEvents.join(', ')}), ` +
      `and streaming bottleneck workloads (${opts.workloads.join(', ')})...`
  );

  const report = runQuantitativeBenchmarkSuite({
    scenarioEvents: opts.scenarioEvents,
    workloads: opts.workloads,
    multiScaleStrategyEvents: opts.multiScaleStrategyEvents,
  });

  const outDir = path.resolve(process.cwd(), 'benchmarks');
  const chartsDir = path.join(outDir, 'charts');
  fs.mkdirSync(chartsDir, { recursive: true });

  fs.writeFileSync(
    path.join(outDir, 'benchmark_results.json'),
    JSON.stringify(report, null, 2) + '\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(outDir, 'strategy_comparison.csv'),
    buildStrategyComparisonCsv(report),
    'utf8'
  );
  fs.writeFileSync(
    path.join(outDir, 'workload_scaling.csv'),
    buildWorkloadScalingCsv(report),
    'utf8'
  );
  fs.writeFileSync(
    path.join(outDir, 'benchmark_report.md'),
    buildBenchmarkMarkdownReport(report),
    'utf8'
  );

  fs.writeFileSync(
    path.join(chartsDir, 'net_pnl_by_scenario.svg'),
    generateNetPnlByScenarioSvg(report),
    'utf8'
  );
  fs.writeFileSync(
    path.join(chartsDir, 'drawdown_and_inventory.svg'),
    generateDrawdownInventorySvg(report),
    'utf8'
  );
  fs.writeFileSync(
    path.join(chartsDir, 'spread_capture_and_markout.svg'),
    generateSpreadCaptureMarkoutSvg(report),
    'utf8'
  );
  fs.writeFileSync(
    path.join(chartsDir, 'workload_scaling_bottlenecks.svg'),
    generateWorkloadScalingBottlenecksSvg(report),
    'utf8'
  );

  console.log('');
  console.log(`[SIMULATED DATA] Reproducibility Hash: ${report.reproducibilityHash}`);
  console.log(
    `Environment: ${report.environment.hardware.cpuModel} (${report.environment.hardware.cpuCores} cores, ` +
      `${report.environment.hardware.totalMemoryGb} GB RAM) · ${report.environment.operatingEnvironment.platform} ` +
      `${report.environment.operatingEnvironment.release} · Node ${report.environment.softwareVersions.node}`
  );
  console.log(`Total Suite Wall Time: ${report.totalElapsedMs.toFixed(2)} ms`);
  console.log('');
  console.log('--- 5-Scenario x 4-Strategy Net P&L & Max Drawdown (Simulated) ---');
  for (const sc of report.scenarioSummaries) {
    const rows = report.strategyMatrix.filter((r) => r.scenario === sc.scenario);
    console.log(
      `\n[${sc.scenario}] seed=${sc.seed}, ${sc.events} events, price $${sc.startPrice} -> $${sc.endPrice} (${sc.priceChangePct >= 0 ? '+' : ''}${sc.priceChangePct}%), informed=${sc.informedFlowPct}%`
    );
    for (const r of rows) {
      console.log(
        `  ${r.shortName.padEnd(20)} | Gross ${r.grossPnl.toFixed(2).padStart(9)} | Net ${r.netPnl.toFixed(2).padStart(9)} | ` +
          `SpreadCap ${r.spreadCaptureBps.toFixed(2).padStart(6)}bps | Fill ${r.fillRatePct.toFixed(1).padStart(5)}% | ` +
          `MaxDD $${r.maxDrawdown.toFixed(2).padStart(8)} | AvgInv ${r.averageInventory.toFixed(1).padStart(6)} | ` +
          `MaxInv ${String(r.maxInventory).padStart(3)} | Markout ${(r.postFillMarkoutBps === null ? 'N/A' : r.postFillMarkoutBps.toFixed(2)).padStart(6)}bps | ` +
          `p50/p99 ${r.latency.p50Us}/${r.latency.p99Us}us | ${r.eventsPerSec} ev/s`
      );
    }
  }

  console.log('\n--- Streaming Workload Scaling (1,000 / 10,000 / 100,000 Events) ---');
  for (const w of report.workloadScaling) {
    console.log(
      `  ${String(w.events).padStart(7)} ev | ${w.elapsedMs.toFixed(1).padStart(8)} ms | ` +
        `${String(w.eventsPerSec).padStart(6)} ev/s | p50 ${w.latency.p50Us.toFixed(1).padStart(6)}us | ` +
        `p95 ${w.latency.p95Us.toFixed(1).padStart(6)}us | p99 ${w.latency.p99Us.toFixed(1).padStart(7)}us | ` +
        `max ${w.latency.maxUs.toFixed(1).padStart(8)}us | heap ${w.memory.heapDeltaMb >= 0 ? '+' : ''}${w.memory.heapDeltaMb.toFixed(2)}MB | ` +
        `RSS ${w.memory.rssAfterMb.toFixed(1)}MB | ledgerOK=${w.tradingMetrics.accountingConsistent}`
    );
  }

  console.log('\n--- Primary Bottleneck & 10x Findings ---');
  console.log(
    `  Primary Stage: ${report.bottleneckAnalysis.primaryBottleneckLabel} (${report.bottleneckAnalysis.primaryBottleneckSharePct.toFixed(1)}%)`
  );
  for (const f of report.bottleneckAnalysis.summaryFindings) {
    console.log(`  * ${f}`);
  }
  console.log('\nExported artifacts to ./benchmarks/ (JSON, CSVs, Markdown report, and 4 SVG charts).');
}

main();
