/**
 * Deterministic Benchmark Exporters & Publication-Grade SVG Comparison Chart Generators.
 *
 * Browser- and Node-safe (zero fs/os dependencies). Every chart, CSV, and Markdown table
 * is rendered strictly from real measured QuantitativeBenchmarkReport outputs and explicitly
 * labeled as SIMULATED synthetic market performance.
 */

import type {
  BenchmarkStrategyScenarioRow,
  QuantitativeBenchmarkReport,
} from './benchmarkTypes.ts';
import type { BacktestStrategyId, MarketScenarioId } from './types.ts';

const STRATEGY_ORDER: Array<{ id: BacktestStrategyId; label: string; color: string }> = [
  { id: 'FIXED_SPREAD_BASELINE', label: 'Fixed Spread', color: '#F59E0B' },
  { id: 'INVENTORY_AWARE', label: 'Inventory-Aware', color: '#38BDF8' },
  { id: 'DYNAMIC_SPREAD', label: 'Dynamic Spread', color: '#A78BFA' },
  { id: 'ADVERSE_SELECTION_AWARE', label: 'Adverse-Selection MM', color: '#10B981' },
];

const STAGE_COLORS: Record<string, string> = {
  marketSimulation: '#38BDF8',
  marketAnalysis: '#818CF8',
  adverseSelection: '#F59E0B',
  riskEvaluation: '#FB7185',
  strategyQuoting: '#A78BFA',
  orderExecution: '#10B981',
  accountingMtm: '#94A3B8',
};

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function csvCell(val: string | number | boolean | null | undefined): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function fmtSignedDollar(v: number): string {
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toFixed(2)}`;
}

function fmtNullable(v: number | null, suffix = '', digits = 2, signed = false): string {
  if (v === null || !Number.isFinite(v)) return 'N/A';
  const sign = signed && v > 0 ? '+' : '';
  return `${sign}${v.toFixed(digits)}${suffix}`;
}

export function buildStrategyComparisonCsv(report: QuantitativeBenchmarkReport): string {
  const header = [
    'data_classification',
    'reproducibility_hash',
    'scenario',
    'seed',
    'events',
    'strategy_id',
    'strategy_name',
    'gross_pnl_usd',
    'net_pnl_usd',
    'realized_pnl_usd',
    'unrealized_pnl_usd',
    'total_fees_usd',
    'total_slippage_usd',
    'spread_capture_usd',
    'spread_capture_bps',
    'fill_rate_pct',
    'volume_fill_rate_pct',
    'max_drawdown_usd',
    'max_drawdown_pct',
    'avg_inventory',
    'avg_abs_inventory',
    'max_inventory',
    'final_inventory',
    'post_fill_markout_bps',
    'adverse_markout_pct',
    'informed_fill_pct',
    'avg_quoted_spread_bps',
    'fills',
    'orders_created',
    'traded_volume',
    'halted_steps',
    'elapsed_ms',
    'events_per_sec',
    'latency_avg_us',
    'latency_p50_us',
    'latency_p95_us',
    'latency_p99_us',
    'latency_max_us',
    'accounting_consistent',
  ];

  const rows = report.strategyMatrix.map((r) =>
    [
      report.environment.dataClassification,
      report.reproducibilityHash,
      r.scenario,
      r.seed,
      r.events,
      r.strategyId,
      r.strategyName,
      r.grossPnl,
      r.netPnl,
      r.realizedPnl,
      r.unrealizedPnl,
      r.totalFees,
      r.totalSlippageCost,
      r.spreadCaptureDollars,
      r.spreadCaptureBps,
      r.fillRatePct,
      r.volumeFillRatePct,
      r.maxDrawdown,
      r.maxDrawdownPct,
      r.averageInventory,
      r.averageAbsInventory,
      r.maxInventory,
      r.finalInventory,
      r.postFillMarkoutBps ?? '',
      r.adverseMarkoutPct ?? '',
      r.informedFillPct,
      r.avgQuotedSpreadBps,
      r.numberOfTrades,
      r.totalOrdersCreated,
      r.totalTradedVolume,
      r.haltedSteps,
      r.elapsedMs,
      r.eventsPerSec,
      r.latency.avgUs,
      r.latency.p50Us,
      r.latency.p95Us,
      r.latency.p99Us,
      r.latency.maxUs,
      r.isInternallyConsistent,
    ]
      .map(csvCell)
      .join(',')
  );

  return [header.join(','), ...rows].join('\n') + '\n';
}

export function buildWorkloadScalingCsv(report: QuantitativeBenchmarkReport): string {
  const header = [
    'data_classification',
    'reproducibility_hash',
    'events',
    'scenario',
    'seed',
    'elapsed_ms',
    'events_per_sec',
    'latency_avg_us',
    'latency_p50_us',
    'latency_p95_us',
    'latency_p99_us',
    'latency_max_us',
    'rss_before_mb',
    'rss_after_mb',
    'heap_before_mb',
    'heap_after_mb',
    'heap_delta_mb',
    'gross_pnl_usd',
    'net_pnl_usd',
    'total_fees_usd',
    'spread_capture_bps',
    'fill_rate_pct',
    'max_drawdown_usd',
    'avg_inventory',
    'max_inventory',
    'post_fill_markout_bps',
    'total_fills',
    'orders_created',
    'accounting_consistent',
    'stage_market_sim_pct',
    'stage_analysis_pct',
    'stage_adverse_sel_pct',
    'stage_risk_eval_pct',
    'stage_strategy_pct',
    'stage_execution_pct',
    'stage_accounting_pct',
  ];

  const rows = report.workloadScaling.map((w) => {
    const share = (k: string) =>
      w.stageBreakdown.find((s) => s.stage === k)?.sharePct ?? 0;
    return [
      report.environment.dataClassification,
      report.reproducibilityHash,
      w.events,
      w.scenario,
      w.seed,
      w.elapsedMs,
      w.eventsPerSec,
      w.latency.avgUs,
      w.latency.p50Us,
      w.latency.p95Us,
      w.latency.p99Us,
      w.latency.maxUs,
      w.memory.rssBeforeMb,
      w.memory.rssAfterMb,
      w.memory.heapBeforeMb,
      w.memory.heapAfterMb,
      w.memory.heapDeltaMb,
      w.tradingMetrics.grossPnl,
      w.tradingMetrics.netPnl,
      w.tradingMetrics.totalFees,
      w.tradingMetrics.spreadCaptureBps,
      w.tradingMetrics.fillRatePct,
      w.tradingMetrics.maxDrawdown,
      w.tradingMetrics.averageInventory,
      w.tradingMetrics.maxInventory,
      w.tradingMetrics.postFillMarkoutBps ?? '',
      w.tradingMetrics.totalFills,
      w.tradingMetrics.totalOrdersCreated,
      w.tradingMetrics.accountingConsistent,
      share('marketSimulation'),
      share('marketAnalysis'),
      share('adverseSelection'),
      share('riskEvaluation'),
      share('strategyQuoting'),
      share('orderExecution'),
      share('accountingMtm'),
    ]
      .map(csvCell)
      .join(',');
  });

  return [header.join(','), ...rows].join('\n') + '\n';
}

export function buildBenchmarkMarkdownReport(report: QuantitativeBenchmarkReport): string {
  const env = report.environment;
  const lines: string[] = [];

  lines.push('# YubiMM Quantitative Benchmark Report');
  lines.push('');
  lines.push(`> **DATA CLASSIFICATION:** \`${env.dataClassification}\` — ${env.disclaimer}`);
  lines.push('');
  lines.push(`- **Report ID:** \`${report.reportId}\``);
  lines.push(`- **Reproducibility Hash:** \`${report.reproducibilityHash}\``);
  lines.push(`- **Executed At (UTC):** \`${report.executedAt}\``);
  lines.push(`- **Total Suite Wall Time:** \`${report.totalElapsedMs.toFixed(2)} ms\``);
  lines.push('');

  lines.push('## 1. Execution Environment, Hardware & Assumptions');
  lines.push('');
  lines.push('| Category | Recorded Value |');
  lines.push('|---|---|');
  lines.push(
    `| Hardware | ${env.hardware.cpuModel} (${env.hardware.cpuCores} cores, ${env.hardware.architecture}, ${env.hardware.totalMemoryGb} GB RAM) |`
  );
  lines.push(
    `| Operating Environment | ${env.operatingEnvironment.platform} ${env.operatingEnvironment.release} |`
  );
  lines.push(
    `| Software Versions | Node ${env.softwareVersions.node}, V8 ${env.softwareVersions.v8}, TypeScript ${env.softwareVersions.typescript}, Vite ${env.softwareVersions.vite}, YubiMM v${env.softwareVersions.appVersion} |`
  );
  lines.push(
    `| Simulation Parameters | Symbol \`${env.simulationParameters.symbol}\`, Init Price $${env.simulationParameters.initialPrice.toFixed(2)}, Tick $${env.simulationParameters.tickSize}, Depth ${env.simulationParameters.depthLevels} L2 levels, Mode \`${env.simulationParameters.strategyMode}\`, Base Half-Spread ${env.simulationParameters.baseHalfSpreadBps} bps, Max Inventory ±${env.simulationParameters.maxInventoryLimit} u, Initial Capital $${env.simulationParameters.initialCapital.toLocaleString('en-US')}, Scenario Events ${env.simulationParameters.scenarioEvents.toLocaleString('en-US')} |`
  );
  lines.push(
    `| Fees & Slippage | Maker Fee ${env.costAssumptions.makerFeeBps} bps (deducted once from Cash & Net P&L), Deterministic Adverse Slippage ${env.costAssumptions.slippageBps} bps |`
  );
  lines.push(`| Matching Model | ${env.costAssumptions.matchingModel} |`);
  lines.push(
    `| Deterministic Seeds | NORMAL=${env.seeds.scenarioSeeds.NORMAL}, BULLISH=${env.seeds.scenarioSeeds.BULLISH}, BEARISH=${env.seeds.scenarioSeeds.BEARISH}, HIGH_VOLATILITY=${env.seeds.scenarioSeeds.HIGH_VOLATILITY}, TOXIC_FLOW=${env.seeds.scenarioSeeds.TOXIC_FLOW}; Scaling Seed=${env.seeds.scalingSeed} |`
  );
  lines.push('');

  lines.push('## 2. Five-Scenario × Four-Strategy Benchmark Comparison (Simulated, Identical Tapes)');
  lines.push('');
  lines.push(
    'Every strategy within a scenario replays the **exact same pre-generated L2 order book and counterparty trade sequence**.'
  );
  lines.push('');

  for (const sc of report.scenarioSummaries) {
    const scRows = report.strategyMatrix.filter((r) => r.scenario === sc.scenario);
    lines.push(
      `### Scenario: ${sc.scenarioLabel} (\`${sc.scenario}\`, seed=\`${sc.seed}\`, ${sc.events.toLocaleString('en-US')} events, price $${sc.startPrice.toFixed(2)} → $${sc.endPrice.toFixed(2)} [${sc.priceChangePct >= 0 ? '+' : ''}${sc.priceChangePct.toFixed(2)}%], informed flow ${sc.informedFlowPct.toFixed(1)}%)`
    );
    lines.push('');
    lines.push(
      '| Strategy | Gross P&L | Net P&L | Spread Cap ($ / bps) | Fill Rate | Max DD | Avg Inv (Avg \|Inv\|) | Max \|Inv\| | Post-Fill Markout | p50 / p95 / p99 (µs) | Events/s | Time (ms) |'
    );
    lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const r of scRows) {
      lines.push(
        `| ${r.shortName} | ${fmtSignedDollar(r.grossPnl)} | ${fmtSignedDollar(r.netPnl)} | ${fmtSignedDollar(r.spreadCaptureDollars)} / ${r.spreadCaptureBps.toFixed(2)} bps | ${r.fillRatePct.toFixed(1)}% | -$${r.maxDrawdown.toFixed(2)} | ${r.averageInventory.toFixed(1)} (${r.averageAbsInventory.toFixed(1)}) | ${r.maxInventory} | ${fmtNullable(r.postFillMarkoutBps, ' bps', 2, true)} | ${r.latency.p50Us} / ${r.latency.p95Us} / ${r.latency.p99Us} | ${r.eventsPerSec.toLocaleString('en-US')} | ${r.elapsedMs.toFixed(1)} |`
      );
    }
    lines.push('');
  }

  if (report.multiScaleStrategyRuns.length > 0) {
    lines.push('## 3. Multi-Scale 4-Strategy Replay Comparison (1,000 vs. 10,000 Events — Simulated)');
    lines.push('');
    lines.push(
      '| Workload | Strategy | Gross P&L | Net P&L | Max DD | Max \|Inv\| | Markout (bps) | p50 / p99 (µs) | Events/s | Wall Time (ms) |'
    );
    lines.push('|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const run of report.multiScaleStrategyRuns) {
      for (const r of run.strategies) {
        lines.push(
          `| ${run.events.toLocaleString('en-US')} | ${r.shortName} | ${fmtSignedDollar(r.grossPnl)} | ${fmtSignedDollar(r.netPnl)} | -$${r.maxDrawdown.toFixed(2)} | ${r.maxInventory} | ${fmtNullable(r.postFillMarkoutBps, '', 2, true)} | ${r.latency.p50Us} / ${r.latency.p99Us} | ${r.eventsPerSec.toLocaleString('en-US')} | ${r.elapsedMs.toFixed(1)} |`
        );
      }
    }
    lines.push('');
  }

  lines.push('## 4. End-to-End Workload Scaling (1,000 / 10,000 / 100,000 Events — Simulated)');
  lines.push('');
  lines.push(
    '| Events | Elapsed (ms) | Events/sec | Avg (µs) | p50 (µs) | p95 (µs) | p99 (µs) | Max (µs) | Heap Δ (MB) | RSS After (MB) | Fills | Net P&L | Ledger OK |'
  );
  lines.push('|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|:---:|');
  for (const w of report.workloadScaling) {
    lines.push(
      `| ${w.events.toLocaleString('en-US')} | ${w.elapsedMs.toFixed(2)} | ${w.eventsPerSec.toLocaleString('en-US')} | ${w.latency.avgUs} | ${w.latency.p50Us} | ${w.latency.p95Us} | ${w.latency.p99Us} | ${w.latency.maxUs} | ${w.memory.heapDeltaMb >= 0 ? '+' : ''}${w.memory.heapDeltaMb.toFixed(2)} | ${w.memory.rssAfterMb.toFixed(2)} | ${w.tradingMetrics.totalFills.toLocaleString('en-US')} | ${fmtSignedDollar(w.tradingMetrics.netPnl)} | ${w.tradingMetrics.accountingConsistent ? 'YES' : 'NO'} |`
    );
  }
  lines.push('');

  const largest = report.workloadScaling[report.workloadScaling.length - 1];
  if (largest) {
    lines.push(`### Per-Stage CPU Breakdown at ${largest.events.toLocaleString('en-US')} Events`);
    lines.push('');
    lines.push('| Pipeline Stage | Total Time (ms) | Avg Latency (µs/event) | Share (%) |');
    lines.push('|---|---:|---:|---:|');
    for (const st of largest.stageBreakdown) {
      lines.push(
        `| ${st.label} | ${st.totalMs.toFixed(2)} | ${st.avgUsPerEvent.toFixed(2)} | ${st.sharePct.toFixed(1)}% |`
      );
    }
    lines.push('');
  }

  lines.push('## 5. Measured 10× Workload Scaling & Bottleneck Analysis');
  lines.push('');
  for (const t of report.bottleneckAnalysis.tenXTransitions) {
    lines.push(
      `### Transition: ${t.fromEvents.toLocaleString('en-US')} → ${t.toEvents.toLocaleString('en-US')} Events (${t.eventMultiplier}×)`
    );
    lines.push('');
    lines.push(
      `- **Wall-Time Scaling:** ${t.wallTimeRatio}× (ideal ${t.eventMultiplier}×) · Throughput delta: ${t.throughputChangePct >= 0 ? '+' : ''}${t.throughputChangePct}%`
    );
    lines.push(
      `- **Latency Scaling:** p50 ${t.p50Ratio}× · p99 ${t.p99Ratio}× · max ${t.maxLatencyRatio}× · p99/p50 tail ratio at scale = ${t.p99ToP50RatioAtScale}×`
    );
    lines.push(
      `- **Memory Growth:** RSS delta ${t.rssGrowthMb >= 0 ? '+' : ''}${t.rssGrowthMb} MB · Heap delta ${t.heapDeltaMbAtScale >= 0 ? '+' : ''}${t.heapDeltaMbAtScale} MB`
    );
    for (const f of t.findings) {
      lines.push(`- ${f}`);
    }
    lines.push('');
  }

  lines.push('### Key Architectural Bottlenecks Identified');
  lines.push('');
  for (const s of report.bottleneckAnalysis.summaryFindings) {
    lines.push(`- ${s}`);
  }
  lines.push('');
  lines.push('## 6. Generated Comparison Charts (Simulated)');
  lines.push('');
  lines.push('- `benchmarks/charts/net_pnl_by_scenario.svg` — Net P&L across all 5 scenarios × 4 strategies');
  lines.push('- `benchmarks/charts/drawdown_and_inventory.svg` — Max Drawdown & Peak |Inventory| comparison');
  lines.push('- `benchmarks/charts/spread_capture_and_markout.svg` — Spread Capture (bps) vs. Post-Fill Markout (bps)');
  lines.push('- `benchmarks/charts/workload_scaling_bottlenecks.svg` — 1k / 10k / 100k Throughput, Latency Percentiles & Per-Stage CPU Bottlenecks');
  lines.push('');

  return lines.join('\n');
}

// ============================================================================
// STANDALONE PUBLICATION-GRADE SVG COMPARISON CHARTS
// ============================================================================

function svgHeader(width: number, height: number, title: string, subtitle: string): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">`,
    `<rect width="${width}" height="${height}" fill="#0B1120" rx="8"/>`,
    `<rect x="1" y="1" width="${width - 2}" height="${height - 2}" fill="none" stroke="#1E293B" stroke-width="1.5" rx="8"/>`,
    `<text x="28" y="34" fill="#F8FAFC" font-family="ui-sans-serif, system-ui, -apple-system, sans-serif" font-size="16" font-weight="700">${escapeXml(title)}</text>`,
    `<text x="28" y="54" fill="#94A3B8" font-family="ui-sans-serif, system-ui, -apple-system, sans-serif" font-size="11.5">${escapeXml(subtitle)}</text>`,
    `<rect x="${width - 236}" y="18" width="208" height="24" rx="4" fill="#1E293B" stroke="#F59E0B" stroke-opacity="0.55"/>`,
    `<text x="${width - 132}" y="34" text-anchor="middle" fill="#FBBF24" font-family="ui-monospace, SFMono-Regular, monospace" font-size="10.5" font-weight="600">SIMULATED · NOT LIVE MARKET</text>`,
  ].join('\n');
}

function svgStrategyLegend(y: number, startX = 28): string {
  const parts: string[] = [];
  let x = startX;
  for (const st of STRATEGY_ORDER) {
    parts.push(`<rect x="${x}" y="${y - 9}" width="11" height="11" rx="2" fill="${st.color}"/>`);
    parts.push(
      `<text x="${x + 16}" y="${y}" fill="#CBD5E1" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11.5">${escapeXml(st.label)}</text>`
    );
    x += st.label.length * 6.8 + 40;
  }
  return parts.join('\n');
}

function getRow(
  rows: BenchmarkStrategyScenarioRow[],
  scenario: MarketScenarioId,
  strategyId: BacktestStrategyId
): BenchmarkStrategyScenarioRow | undefined {
  return rows.find((r) => r.scenario === scenario && r.strategyId === strategyId);
}

/**
 * Chart 1: Grouped Bar Chart — Net P&L ($) by Scenario across all 4 Strategies.
 */
export function generateNetPnlByScenarioSvg(report: QuantitativeBenchmarkReport): string {
  const width = 960;
  const height = 430;
  const scenarios = report.scenarioSummaries;
  const pad = { top: 96, right: 28, bottom: 56, left: 78 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const vals = report.strategyMatrix.map((r) => r.netPnl);
  const rawMin = Math.min(0, ...vals);
  const rawMax = Math.max(0, ...vals);
  const span = Math.max(10, rawMax - rawMin);
  const yMin = rawMin - span * 0.1;
  const yMax = rawMax + span * 0.12;
  const mapY = (v: number) => pad.top + ((yMax - v) / (yMax - yMin)) * plotH;
  const zeroY = mapY(0);

  const body: string[] = [];
  body.push(
    svgHeader(
      width,
      height,
      'Net P&L After Fees Across 5 Market Scenarios (4 Strategies)',
      `Identical seeded L2 market tapes (${report.environment.simulationParameters.scenarioEvents.toLocaleString('en-US')} events/scenario · ${report.environment.costAssumptions.makerFeeBps} bps fee · ${report.environment.costAssumptions.slippageBps} bps slippage · Hash ${report.reproducibilityHash})`
    )
  );
  body.push(svgStrategyLegend(76));

  // Grid lines
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const val = yMin + ((yMax - yMin) * i) / ticks;
    const y = mapY(val);
    body.push(
      `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="#1E293B" stroke-width="1"/>`
    );
    body.push(
      `<text x="${pad.left - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, monospace" font-size="10.5">${escapeXml(fmtSignedDollar(val))}</text>`
    );
  }
  body.push(
    `<line x1="${pad.left}" y1="${zeroY.toFixed(1)}" x2="${width - pad.right}" y2="${zeroY.toFixed(1)}" stroke="#475569" stroke-width="1.5"/>`
  );

  const groupW = plotW / Math.max(1, scenarios.length);
  const barGap = 6;
  const barW = Math.min(34, (groupW - 36 - barGap * 3) / 4);

  scenarios.forEach((sc, sIdx) => {
    const gx = pad.left + sIdx * groupW;
    const barsTotalW = barW * 4 + barGap * 3;
    const startX = gx + (groupW - barsTotalW) / 2;

    STRATEGY_ORDER.forEach((st, stIdx) => {
      const row = getRow(report.strategyMatrix, sc.scenario, st.id);
      const val = row?.netPnl ?? 0;
      const x = startX + stIdx * (barW + barGap);
      const yVal = mapY(val);
      const rectY = Math.min(zeroY, yVal);
      const rectH = Math.max(2, Math.abs(yVal - zeroY));
      body.push(
        `<rect x="${x.toFixed(1)}" y="${rectY.toFixed(1)}" width="${barW.toFixed(1)}" height="${rectH.toFixed(1)}" fill="${st.color}" fill-opacity="0.9" rx="2"/>`
      );
      const labelY = val >= 0 ? rectY - 5 : rectY + rectH + 11;
      const shortVal =
        Math.abs(val) >= 1000
          ? `${val >= 0 ? '+' : '-'}$${(Math.abs(val) / 1000).toFixed(1)}k`
          : `${val >= 0 ? '+' : '-'}$${Math.abs(val).toFixed(0)}`;
      body.push(
        `<text x="${(x + barW / 2).toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" fill="#CBD5E1" font-family="ui-monospace, monospace" font-size="9">${escapeXml(shortVal)}</text>`
      );
    });

    body.push(
      `<text x="${(gx + groupW / 2).toFixed(1)}" y="${height - 26}" text-anchor="middle" fill="#E2E8F0" font-family="ui-sans-serif, sans-serif" font-size="11.5" font-weight="600">${escapeXml(sc.scenarioLabel)}</text>`
    );
    body.push(
      `<text x="${(gx + groupW / 2).toFixed(1)}" y="${height - 11}" text-anchor="middle" fill="#64748B" font-family="ui-monospace, monospace" font-size="9.5">seed ${sc.seed}</text>`
    );
  });

  body.push('</svg>');
  return body.join('\n');
}

/**
 * Chart 2: Side-by-side panels — Maximum Drawdown ($) and Peak |Inventory| across Scenarios.
 */
export function generateDrawdownInventorySvg(report: QuantitativeBenchmarkReport): string {
  const width = 960;
  const height = 430;
  const scenarios = report.scenarioSummaries;
  const body: string[] = [];

  body.push(
    svgHeader(
      width,
      height,
      'Risk Control Comparison: Max Drawdown ($) & Peak |Inventory| (Units)',
      `Simulated risk exposure comparison across all 5 market regimes (${report.environment.simulationParameters.scenarioEvents.toLocaleString('en-US')} events/scenario · Max Limit ±${report.environment.simulationParameters.maxInventoryLimit} u)`
    )
  );
  body.push(svgStrategyLegend(76));

  const panels: Array<{
    title: string;
    x0: number;
    w: number;
    accessor: (r: BenchmarkStrategyScenarioRow) => number;
    fmt: (v: number) => string;
  }> = [
    {
      title: 'Maximum Drawdown ($ — Lower is Better)',
      x0: 66,
      w: 400,
      accessor: (r) => r.maxDrawdown,
      fmt: (v) => `$${v.toFixed(0)}`,
    },
    {
      title: 'Peak |Inventory| (Units — Lower Risk)',
      x0: 534,
      w: 400,
      accessor: (r) => r.maxInventory,
      fmt: (v) => `${v.toFixed(0)}u`,
    },
  ];

  const yTop = 114;
  const plotH = 258;
  const yBot = yTop + plotH;

  for (const panel of panels) {
    body.push(
      `<text x="${panel.x0}" y="102" fill="#E2E8F0" font-family="ui-sans-serif, sans-serif" font-size="12" font-weight="600">${escapeXml(panel.title)}</text>`
    );
    const maxV = Math.max(10, ...report.strategyMatrix.map(panel.accessor)) * 1.15;
    const mapY = (v: number) => yBot - (v / maxV) * plotH;

    for (let i = 0; i <= 4; i++) {
      const val = (maxV * i) / 4;
      const y = mapY(val);
      body.push(
        `<line x1="${panel.x0}" y1="${y.toFixed(1)}" x2="${panel.x0 + panel.w}" y2="${y.toFixed(1)}" stroke="#1E293B" stroke-width="1"/>`
      );
      body.push(
        `<text x="${panel.x0 - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, monospace" font-size="10">${escapeXml(panel.fmt(val))}</text>`
      );
    }

    const groupW = panel.w / Math.max(1, scenarios.length);
    const barGap = 3;
    const barW = Math.min(14, (groupW - 16 - barGap * 3) / 4);

    scenarios.forEach((sc, sIdx) => {
      const gx = panel.x0 + sIdx * groupW;
      const startX = gx + (groupW - (barW * 4 + barGap * 3)) / 2;

      STRATEGY_ORDER.forEach((st, stIdx) => {
        const row = getRow(report.strategyMatrix, sc.scenario, st.id);
        const val = row ? panel.accessor(row) : 0;
        const x = startX + stIdx * (barW + barGap);
        const y = mapY(val);
        const h = Math.max(2, yBot - y);
        body.push(
          `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" fill="${st.color}" fill-opacity="0.9" rx="1.5"/>`
        );
      });

      body.push(
        `<text x="${(gx + groupW / 2).toFixed(1)}" y="${yBot + 18}" text-anchor="middle" fill="#CBD5E1" font-family="ui-sans-serif, sans-serif" font-size="10.5">${escapeXml(sc.scenarioLabel)}</text>`
      );
    });
  }

  body.push('</svg>');
  return body.join('\n');
}

/**
 * Chart 3: Spread Capture (bps) vs. Post-Fill Markout (bps) across Scenarios.
 */
export function generateSpreadCaptureMarkoutSvg(report: QuantitativeBenchmarkReport): string {
  const width = 960;
  const height = 430;
  const scenarios = report.scenarioSummaries;
  const body: string[] = [];

  body.push(
    svgHeader(
      width,
      height,
      'Execution Quality: Spread Capture (bps) & Post-Fill Markout (bps)',
      `Higher Spread Capture & less-negative/positive Post-Fill Markout indicate superior adverse-selection defense (Simulated)`
    )
  );
  body.push(svgStrategyLegend(76));

  const panels: Array<{
    title: string;
    x0: number;
    w: number;
    accessor: (r: BenchmarkStrategyScenarioRow) => number;
  }> = [
    {
      title: 'Average Spread Capture (bps)',
      x0: 66,
      w: 400,
      accessor: (r) => r.spreadCaptureBps,
    },
    {
      title: 'Average Post-Fill Markout (bps)',
      x0: 534,
      w: 400,
      accessor: (r) => r.postFillMarkoutBps ?? 0,
    },
  ];

  const yTop = 114;
  const plotH = 258;

  for (const panel of panels) {
    body.push(
      `<text x="${panel.x0}" y="102" fill="#E2E8F0" font-family="ui-sans-serif, sans-serif" font-size="12" font-weight="600">${escapeXml(panel.title)}</text>`
    );
    const vals = report.strategyMatrix.map(panel.accessor);
    const rawMin = Math.min(0, ...vals);
    const rawMax = Math.max(0, ...vals);
    const span = Math.max(2, rawMax - rawMin);
    const yMin = rawMin - span * 0.12;
    const yMax = rawMax + span * 0.15;
    const mapY = (v: number) => yTop + ((yMax - v) / (yMax - yMin)) * plotH;
    const zeroY = mapY(0);

    for (let i = 0; i <= 4; i++) {
      const val = yMin + ((yMax - yMin) * i) / 4;
      const y = mapY(val);
      body.push(
        `<line x1="${panel.x0}" y1="${y.toFixed(1)}" x2="${panel.x0 + panel.w}" y2="${y.toFixed(1)}" stroke="#1E293B" stroke-width="1"/>`
      );
      body.push(
        `<text x="${panel.x0 - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, monospace" font-size="10">${val >= 0 ? '+' : ''}${val.toFixed(1)}</text>`
      );
    }
    body.push(
      `<line x1="${panel.x0}" y1="${zeroY.toFixed(1)}" x2="${panel.x0 + panel.w}" y2="${zeroY.toFixed(1)}" stroke="#475569" stroke-width="1.25"/>`
    );

    const groupW = panel.w / Math.max(1, scenarios.length);
    const barGap = 3;
    const barW = Math.min(14, (groupW - 16 - barGap * 3) / 4);

    scenarios.forEach((sc, sIdx) => {
      const gx = panel.x0 + sIdx * groupW;
      const startX = gx + (groupW - (barW * 4 + barGap * 3)) / 2;

      STRATEGY_ORDER.forEach((st, stIdx) => {
        const row = getRow(report.strategyMatrix, sc.scenario, st.id);
        const val = row ? panel.accessor(row) : 0;
        const x = startX + stIdx * (barW + barGap);
        const yVal = mapY(val);
        const rectY = Math.min(zeroY, yVal);
        const rectH = Math.max(2, Math.abs(yVal - zeroY));
        body.push(
          `<rect x="${x.toFixed(1)}" y="${rectY.toFixed(1)}" width="${barW.toFixed(1)}" height="${rectH.toFixed(1)}" fill="${st.color}" fill-opacity="0.9" rx="1.5"/>`
        );
      });

      body.push(
        `<text x="${(gx + groupW / 2).toFixed(1)}" y="${yTop + plotH + 18}" text-anchor="middle" fill="#CBD5E1" font-family="ui-sans-serif, sans-serif" font-size="10.5">${escapeXml(sc.scenarioLabel)}</text>`
      );
    });
  }

  body.push('</svg>');
  return body.join('\n');
}

/**
 * Chart 4: Workload Scaling (1k / 10k / 100k) — Throughput, Latency Percentiles, & Stage Bottlenecks.
 */
export function generateWorkloadScalingBottlenecksSvg(
  report: QuantitativeBenchmarkReport
): string {
  const width = 960;
  const height = 470;
  const workloads = report.workloadScaling;
  const body: string[] = [];

  body.push(
    svgHeader(
      width,
      height,
      'Scalability & 10x Bottleneck Profile (1,000 → 10,000 → 100,000 Events)',
      `Measured on ${report.environment.hardware.cpuModel} (${report.environment.hardware.cpuCores} cores, Node ${report.environment.softwareVersions.node}) · Primary Bottleneck: ${report.bottleneckAnalysis.primaryBottleneckLabel} (${report.bottleneckAnalysis.primaryBottleneckSharePct.toFixed(1)}%)`
    )
  );

  // Left panel: Latency Percentiles (p50, p95, p99) & Throughput across workloads
  const leftX = 68;
  const leftW = 400;
  const topY = 104;
  const plotH = 220;
  const botY = topY + plotH;

  body.push(
    `<text x="${leftX}" y="88" fill="#E2E8F0" font-family="ui-sans-serif, sans-serif" font-size="12" font-weight="600">Latency Percentiles (µs) &amp; Throughput by Workload</text>`
  );

  const maxLat = Math.max(
    50,
    ...workloads.flatMap((w) => [w.latency.p50Us, w.latency.p95Us, w.latency.p99Us])
  ) * 1.15;
  const mapLatY = (v: number) => botY - (v / maxLat) * plotH;

  for (let i = 0; i <= 4; i++) {
    const val = (maxLat * i) / 4;
    const y = mapLatY(val);
    body.push(
      `<line x1="${leftX}" y1="${y.toFixed(1)}" x2="${leftX + leftW}" y2="${y.toFixed(1)}" stroke="#1E293B" stroke-width="1"/>`
    );
    body.push(
      `<text x="${leftX - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, monospace" font-size="10">${val.toFixed(0)}µs</text>`
    );
  }

  const latColors = [
    { key: 'p50Us' as const, label: 'p50', color: '#10B981' },
    { key: 'p95Us' as const, label: 'p95', color: '#38BDF8' },
    { key: 'p99Us' as const, label: 'p99', color: '#F59E0B' },
  ];

  const groupW = leftW / Math.max(1, workloads.length);
  const barW = 24;
  const barGap = 8;

  workloads.forEach((w, idx) => {
    const gx = leftX + idx * groupW;
    const startX = gx + (groupW - (barW * 3 + barGap * 2)) / 2;

    latColors.forEach((lc, cIdx) => {
      const val = w.latency[lc.key];
      const x = startX + cIdx * (barW + barGap);
      const y = mapLatY(val);
      const h = Math.max(2, botY - y);
      body.push(
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${h.toFixed(1)}" fill="${lc.color}" fill-opacity="0.9" rx="2"/>`
      );
      body.push(
        `<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle" fill="#CBD5E1" font-family="ui-monospace, monospace" font-size="9">${val.toFixed(0)}</text>`
      );
    });

    body.push(
      `<text x="${(gx + groupW / 2).toFixed(1)}" y="${botY + 18}" text-anchor="middle" fill="#E2E8F0" font-family="ui-sans-serif, sans-serif" font-size="11" font-weight="600">${w.events.toLocaleString('en-US')} ev</text>`
    );
    body.push(
      `<text x="${(gx + groupW / 2).toFixed(1)}" y="${botY + 34}" text-anchor="middle" fill="#38BDF8" font-family="ui-monospace, monospace" font-size="10">${w.eventsPerSec.toLocaleString('en-US')} ev/s</text>`
    );
  });

  // Latency legend
  let lx = leftX;
  for (const lc of latColors) {
    body.push(`<rect x="${lx}" y="${botY + 50}" width="10" height="10" rx="2" fill="${lc.color}"/>`);
    body.push(
      `<text x="${lx + 14}" y="${botY + 59}" fill="#CBD5E1" font-family="ui-sans-serif, sans-serif" font-size="10.5">${lc.label} Latency</text>`
    );
    lx += 96;
  }

  // Right panel: Horizontal Stage CPU Breakdown at largest workload
  const rightX = 524;
  const rightW = 404;
  const largest = workloads[workloads.length - 1];
  body.push(
    `<text x="${rightX}" y="88" fill="#E2E8F0" font-family="ui-sans-serif, sans-serif" font-size="12" font-weight="600">Per-Stage Compute Share at ${(largest?.events ?? 0).toLocaleString('en-US')} Events</text>`
  );

  if (largest) {
    const stages = largest.stageBreakdown.slice().sort((a, b) => b.sharePct - a.sharePct);
    const maxShare = Math.max(10, ...stages.map((s) => s.sharePct));
    const rowStep = 34;

    stages.forEach((st, idx) => {
      const y = topY + idx * rowStep;
      const barFullW = rightW - 12;
      const bw = Math.max(4, (st.sharePct / maxShare) * (barFullW - 84));
      const color = STAGE_COLORS[st.stage] ?? '#64748B';

      body.push(
        `<text x="${rightX}" y="${y + 11}" fill="#CBD5E1" font-family="ui-sans-serif, sans-serif" font-size="10.5">${escapeXml(st.label)}</text>`
      );
      body.push(
        `<rect x="${rightX}" y="${y + 16}" width="${barFullW}" height="10" rx="2" fill="#1E293B"/>`
      );
      body.push(
        `<rect x="${rightX}" y="${y + 16}" width="${bw.toFixed(1)}" height="10" rx="2" fill="${color}"/>`
      );
      body.push(
        `<text x="${rightX + barFullW}" y="${y + 11}" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, monospace" font-size="10">${st.sharePct.toFixed(1)}% (${st.avgUsPerEvent.toFixed(1)}µs/ev)</text>`
      );
    });
  }

  // Footer summary line
  const summaryLine =
    report.bottleneckAnalysis.tenXTransitions[
      report.bottleneckAnalysis.tenXTransitions.length - 1
    ];
  if (summaryLine) {
    const footerText = `10x Transition (${summaryLine.fromEvents.toLocaleString('en-US')} → ${summaryLine.toEvents.toLocaleString('en-US')}): Wall ${summaryLine.wallTimeRatio}x · Throughput ${summaryLine.throughputChangePct >= 0 ? '+' : ''}${summaryLine.throughputChangePct}% · p99/p50 ${summaryLine.p99ToP50RatioAtScale}x · RSS ${summaryLine.rssGrowthMb >= 0 ? '+' : ''}${summaryLine.rssGrowthMb} MB`;
    body.push(
      `<rect x="28" y="${height - 46}" width="${width - 56}" height="28" rx="4" fill="#111A2E" stroke="#1E293B"/>`
    );
    body.push(
      `<text x="40" y="${height - 28}" fill="#94A3B8" font-family="ui-monospace, monospace" font-size="10.5">${escapeXml(footerText)}</text>`
    );
  }

  body.push('</svg>');
  return body.join('\n');
}
