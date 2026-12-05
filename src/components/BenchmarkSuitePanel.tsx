import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Cpu,
  Download,
  FileSpreadsheet,
  FileText,
  Play,
  ShieldAlert,
} from 'lucide-react';
import type {
  BenchmarkStrategyScenarioRow,
  QuantitativeBenchmarkReport,
} from '../engine/benchmarkTypes.ts';
import type { MarketScenarioId } from '../engine/types.ts';
import { fetchLatestBenchmarkReport, runBenchmarkSuite } from '../services/api.ts';
import { AlertBanner } from './AlertBanner.tsx';
import { DataTable, type DataTableColumn } from './DataTable.tsx';
import { MetricCard } from './MetricCard.tsx';
import { StatusIndicator } from './StatusIndicator.tsx';

function fmtSignedDollar(v: number): string {
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toFixed(2)}`;
}

function fmtNullable(v: number | null, suffix = '', digits = 2, signed = false): string {
  if (v === null || !Number.isFinite(v)) return 'N/A';
  const sign = signed && v > 0 ? '+' : '';
  return `${sign}${v.toFixed(digits)}${suffix}`;
}

export function BenchmarkSuitePanel() {
  const [report, setReport] = useState<QuantitativeBenchmarkReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [scenarioFilter, setScenarioFilter] = useState<MarketScenarioId | 'ALL'>('ALL');
  const [scenarioEvents, setScenarioEvents] = useState(1000);
  const [include100k, setInclude100k] = useState(false);
  const [makerFeeBps, setMakerFeeBps] = useState(0.5);
  const [slippageBps, setSlippageBps] = useState(0.25);

  useEffect(() => {
    let active = true;
    fetchLatestBenchmarkReport()
      .then((res) => {
        if (!active) return;
        setReport(res.report);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load benchmark report.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleRunSuite = async () => {
    setRunning(true);
    setError(null);
    try {
      const next = await runBenchmarkSuite({
        scenarioEvents,
        include100k,
        makerFeeBps,
        slippageBps,
      });
      setReport(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Benchmark execution failed.');
    } finally {
      setRunning(false);
    }
  };

  const filteredRows = useMemo(() => {
    if (!report) return [];
    if (scenarioFilter === 'ALL') return report.strategyMatrix;
    return report.strategyMatrix.filter((r) => r.scenario === scenarioFilter);
  }, [report, scenarioFilter]);

  const matrixColumns: DataTableColumn<BenchmarkStrategyScenarioRow>[] = [
    {
      key: 'scenario',
      header: 'Scenario',
      sortable: true,
      sortValue: (r) => r.scenario,
      render: (r) => (
        <span className="font-mono text-[11px] text-slate-300 whitespace-nowrap">
          {r.scenarioLabel}
        </span>
      ),
    },
    {
      key: 'strategy',
      header: 'Strategy',
      sortable: true,
      sortValue: (r) => r.strategyName,
      render: (r) => (
        <div className="flex items-center gap-2 whitespace-nowrap">
          <span
            className="inline-block h-2.5 w-2.5 rounded-xs shrink-0"
            style={{ backgroundColor: r.color }}
          />
          <span className="font-medium text-slate-100">{r.shortName}</span>
        </div>
      ),
    },
    {
      key: 'grossPnl',
      header: 'Gross P&L',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.grossPnl,
      render: (r) => (
        <span className={r.grossPnl >= 0 ? 'text-emerald-300' : 'text-red-300'}>
          {fmtSignedDollar(r.grossPnl)}
        </span>
      ),
    },
    {
      key: 'netPnl',
      header: 'Net P&L',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.netPnl,
      render: (r) => (
        <span className={`font-semibold ${r.netPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
          {fmtSignedDollar(r.netPnl)}
        </span>
      ),
    },
    {
      key: 'spreadCaptureBps',
      header: 'Spread Cap',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.spreadCaptureBps,
      render: (r) => (
        <span className="text-slate-200 whitespace-nowrap">
          {r.spreadCaptureBps.toFixed(2)} bps
        </span>
      ),
    },
    {
      key: 'fillRatePct',
      header: 'Fill Rate',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.fillRatePct,
      render: (r) => <span className="text-slate-300">{r.fillRatePct.toFixed(1)}%</span>,
    },
    {
      key: 'maxDrawdown',
      header: 'Max DD',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.maxDrawdown,
      render: (r) => <span className="text-red-300">-${r.maxDrawdown.toFixed(2)}</span>,
    },
    {
      key: 'averageInventory',
      header: 'Avg Inv',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.averageAbsInventory,
      render: (r) => (
        <span className="text-slate-300 whitespace-nowrap">
          {r.averageInventory.toFixed(1)} (|{r.averageAbsInventory.toFixed(1)}|)
        </span>
      ),
    },
    {
      key: 'maxInventory',
      header: 'Max |Inv|',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.maxInventory,
      render: (r) => <span className="text-slate-200">{r.maxInventory}</span>,
    },
    {
      key: 'postFillMarkoutBps',
      header: 'Markout',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.postFillMarkoutBps ?? -9999,
      render: (r) => (
        <span
          className={
            r.postFillMarkoutBps === null
              ? 'text-slate-500'
              : r.postFillMarkoutBps >= 0
                ? 'text-emerald-400'
                : 'text-amber-300'
          }
        >
          {fmtNullable(r.postFillMarkoutBps, ' bps', 2, true)}
        </span>
      ),
    },
    {
      key: 'latency',
      header: 'p50 / p99 µs',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.latency.p99Us,
      render: (r) => (
        <span className="text-slate-300 whitespace-nowrap">
          {r.latency.p50Us.toFixed(1)} / {r.latency.p99Us.toFixed(1)}
        </span>
      ),
    },
    {
      key: 'eventsPerSec',
      header: 'Ev/s',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.eventsPerSec,
      render: (r) => (
        <span className="text-blue-300 font-medium">{r.eventsPerSec.toLocaleString()}</span>
      ),
    },
  ];

  const chartCacheKey = report
    ? `?h=${encodeURIComponent(report.reproducibilityHash)}&t=${encodeURIComponent(report.executedAt)}`
    : '';

  const largestWorkload = report?.workloadScaling[report.workloadScaling.length - 1] ?? null;

  return (
    <div className="space-y-5">
      {/* Explicit Simulation Classification Notice */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/35 bg-amber-500/5 px-4 py-2.5 text-xs">
        <div className="flex items-center gap-2 text-amber-200">
          <ShieldAlert className="h-4 w-4 text-amber-400 shrink-0" />
          <span className="font-mono uppercase tracking-wider text-amber-400 font-semibold">
            SIMULATED BENCHMARK DATA
          </span>
          <span className="text-slate-300">
            All metrics, charts, and latency profiles are measured live on deterministic synthetic L2
            feeds — not live exchange or competition performance.
          </span>
        </div>
        {report && (
          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            Hash {report.reproducibilityHash} · Executed {report.executedAt.slice(0, 19).replace('T', ' ')} UTC
          </span>
        )}
      </div>

      {/* Suite Controls & Export Bar */}
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <StatusIndicator
            tone={running ? 'info' : report ? 'positive' : 'neutral'}
            label={
              running
                ? 'Running Multi-Scenario & Workload Scaling Benchmark...'
                : report
                  ? `Benchmark Report ${report.reportId}`
                  : 'Quantitative Benchmarking Framework'
            }
            detail={
              report
                ? `5 scenarios × 4 strategies (${report.environment.simulationParameters.scenarioEvents.toLocaleString()} ev/scenario) · Workloads ${report.workloadScaling.map((w) => w.events.toLocaleString()).join(' / ')} · Total ${(report.totalElapsedMs / 1000).toFixed(2)}s`
                : 'Identical market tapes & deterministic seeds across all 4 strategies'
            }
          />

          <div className="flex flex-wrap items-center gap-2">
            {report && (
              <>
                <a
                  href={`/api/benchmarks/export/json${chartCacheKey}`}
                  download="yubimm_benchmark_results.json"
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900/70 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-blue-500/50 hover:text-white transition-colors"
                >
                  <Download className="h-3.5 w-3.5 text-blue-400" />
                  JSON
                </a>
                <a
                  href={`/api/benchmarks/export/csv-strategies${chartCacheKey}`}
                  download="yubimm_strategy_comparison.csv"
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900/70 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-blue-500/50 hover:text-white transition-colors"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
                  Strategies CSV
                </a>
                <a
                  href={`/api/benchmarks/export/csv-scaling${chartCacheKey}`}
                  download="yubimm_workload_scaling.csv"
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900/70 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-blue-500/50 hover:text-white transition-colors"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-cyan-400" />
                  Scaling CSV
                </a>
                <a
                  href={`/api/benchmarks/export/markdown${chartCacheKey}`}
                  download="yubimm_benchmark_report.md"
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900/70 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-blue-500/50 hover:text-white transition-colors"
                >
                  <FileText className="h-3.5 w-3.5 text-amber-400" />
                  Markdown Report
                </a>
              </>
            )}

            <button
              type="button"
              disabled={running}
              onClick={() => void handleRunSuite()}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              {running ? 'Benchmarking...' : 'Run Benchmark Suite'}
            </button>
          </div>
        </div>

        {/* Inline Parameter Controls */}
        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800/70 sm:grid-cols-4">
          <label className="space-y-1 text-[11px]">
            <span className="text-slate-400 uppercase tracking-wider">Events / Scenario</span>
            <select
              value={scenarioEvents}
              onChange={(e) => setScenarioEvents(Number(e.target.value))}
              className="w-full rounded border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-xs text-slate-100"
            >
              <option value={250}>250 events (fast)</option>
              <option value={500}>500 events</option>
              <option value={1000}>1,000 events (standard)</option>
              <option value={2000}>2,000 events</option>
            </select>
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="text-slate-400 uppercase tracking-wider">Maker Fee (bps)</span>
            <input
              type="number"
              min={0}
              max={50}
              step={0.1}
              value={makerFeeBps}
              onChange={(e) => setMakerFeeBps(Number(e.target.value))}
              className="w-full rounded border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-xs text-slate-100"
            />
          </label>
          <label className="space-y-1 text-[11px]">
            <span className="text-slate-400 uppercase tracking-wider">Slippage (bps)</span>
            <input
              type="number"
              min={0}
              max={50}
              step={0.05}
              value={slippageBps}
              onChange={(e) => setSlippageBps(Number(e.target.value))}
              className="w-full rounded border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-xs text-slate-100"
            />
          </label>
          <label className="flex items-center gap-2 pt-4 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={include100k}
              onChange={(e) => setInclude100k(e.target.checked)}
              className="rounded border-slate-700 bg-[#070B14] accent-blue-500"
            />
            <span>Include 100,000-event scaling (~15s)</span>
          </label>
        </div>
      </div>

      {error && <AlertBanner severity="critical" title="Benchmark Error" message={error} />}

      {loading && (
        <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-6 text-center text-xs font-mono text-slate-400">
          Loading persisted simulated benchmark report...
        </div>
      )}

      {!loading && !report && (
        <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-6 text-center space-y-2">
          <p className="text-sm text-slate-200 font-medium">
            No benchmark report generated yet.
          </p>
          <p className="text-xs text-slate-400">
            Click &ldquo;Run Benchmark Suite&rdquo; above or execute{' '}
            <code className="font-mono text-blue-300">npm run benchmark</code> to produce real
            measured strategy comparisons and 1k/10k/100k scaling telemetry.
          </p>
        </div>
      )}

      {report && (
        <>
          {/* Headline KPI Row */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="Peak Workload Throughput"
              value={`${(largestWorkload?.eventsPerSec ?? 0).toLocaleString()} ev/s`}
              sublabel={`${(largestWorkload?.events ?? 0).toLocaleString()} events in ${largestWorkload?.elapsedMs.toFixed(1) ?? 0} ms`}
              accent="market"
            />
            <MetricCard
              label="Latency p50 / p99"
              value={`${largestWorkload?.latency.p50Us.toFixed(1) ?? 0} / ${largestWorkload?.latency.p99Us.toFixed(1) ?? 0} µs`}
              sublabel={`p95 ${largestWorkload?.latency.p95Us.toFixed(1) ?? 0} µs · max ${((largestWorkload?.latency.maxUs ?? 0) / 1000).toFixed(2)} ms`}
            />
            <MetricCard
              label="Primary Measured Bottleneck"
              value={`${report.bottleneckAnalysis.primaryBottleneckSharePct.toFixed(1)}%`}
              sublabel={report.bottleneckAnalysis.primaryBottleneckLabel}
              accent="warning"
            />
            <MetricCard
              label="Accounting Parity"
              value={
                report.strategyMatrix.every((r) => r.isInternallyConsistent) &&
                report.workloadScaling.every((w) => w.tradingMetrics.accountingConsistent)
                  ? '100% EXACT'
                  : 'CHECK'
              }
              sublabel={`${report.strategyMatrix.length} scenario runs + ${report.workloadScaling.length} scale runs`}
              accent="positive"
            />
          </div>

          {/* 4 Generated SVG Comparison Charts */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {[
              { id: 'svg-pnl', title: 'Net P&L Across 5 Scenarios (4 Strategies)' },
              { id: 'svg-risk', title: 'Max Drawdown & Peak |Inventory| Comparison' },
              { id: 'svg-quality', title: 'Spread Capture vs. Post-Fill Markout' },
              { id: 'svg-scaling', title: '1k / 10k / 100k Scaling & Stage Bottlenecks' },
            ].map((chart) => (
              <div
                key={chart.id}
                className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-3 space-y-2"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-display font-semibold text-slate-200">{chart.title}</span>
                  <a
                    href={`/api/benchmarks/export/${chart.id}${chartCacheKey}`}
                    download={`yubimm_${chart.id}.svg`}
                    className="font-mono text-[11px] text-blue-400 hover:text-blue-300"
                  >
                    Export SVG
                  </a>
                </div>
                <img
                  src={`/api/benchmarks/export/${chart.id}${chartCacheKey}`}
                  alt={chart.title}
                  className="w-full h-auto rounded border border-slate-800/60"
                />
              </div>
            ))}
          </div>

          {/* 5-Scenario × 4-Strategy Matrix */}
          <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/70">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  5-Scenario × 4-Strategy Quantitative Matrix (Simulated, Identical Tapes)
                </h2>
                <p className="text-xs text-slate-400">
                  All 4 strategies replay identical seeded market event sequences per scenario.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1 rounded-md bg-[#070B14] p-0.5 border border-slate-800/80">
                <button
                  type="button"
                  onClick={() => setScenarioFilter('ALL')}
                  className={`rounded px-2 py-1 text-[11px] font-medium ${
                    scenarioFilter === 'ALL'
                      ? 'bg-blue-600/20 text-blue-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  All ({report.strategyMatrix.length})
                </button>
                {report.scenarioSummaries.map((sc) => (
                  <button
                    key={sc.scenario}
                    type="button"
                    onClick={() => setScenarioFilter(sc.scenario)}
                    className={`rounded px-2 py-1 text-[11px] font-medium ${
                      scenarioFilter === sc.scenario
                        ? 'bg-blue-600/20 text-blue-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {sc.scenarioLabel}
                  </button>
                ))}
              </div>
            </div>

            <DataTable
              columns={matrixColumns}
              rows={filteredRows}
              rowKey={(r) => `${r.scenario}-${r.strategyId}`}
              emptyMessage="No benchmark rows available."
            />
          </div>

          {/* Workload Scaling + 10x Bottleneck Analysis + Environment Provenance */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="lg:col-span-2 rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-800/70 pb-2">
                <Activity className="h-4 w-4 text-blue-400" />
                <h3 className="font-display text-sm font-semibold text-slate-100">
                  1,000 / 10,000 / 100,000 Workload Scaling &amp; 10× Bottleneck Analysis
                </h3>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 text-left">
                      <th className="py-1.5 pr-3">Events</th>
                      <th className="py-1.5 px-2 text-right">Elapsed</th>
                      <th className="py-1.5 px-2 text-right">Ev/s</th>
                      <th className="py-1.5 px-2 text-right">p50</th>
                      <th className="py-1.5 px-2 text-right">p95</th>
                      <th className="py-1.5 px-2 text-right">p99</th>
                      <th className="py-1.5 px-2 text-right">Max</th>
                      <th className="py-1.5 pl-2 text-right">RSS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {report.workloadScaling.map((w) => (
                      <tr key={w.events} className="text-slate-200">
                        <td className="py-1.5 pr-3 font-semibold">{w.events.toLocaleString()}</td>
                        <td className="py-1.5 px-2 text-right">{w.elapsedMs.toFixed(1)} ms</td>
                        <td className="py-1.5 px-2 text-right text-blue-300">
                          {w.eventsPerSec.toLocaleString()}
                        </td>
                        <td className="py-1.5 px-2 text-right">{w.latency.p50Us.toFixed(1)} µs</td>
                        <td className="py-1.5 px-2 text-right">{w.latency.p95Us.toFixed(1)} µs</td>
                        <td className="py-1.5 px-2 text-right text-amber-300">
                          {w.latency.p99Us.toFixed(1)} µs
                        </td>
                        <td className="py-1.5 px-2 text-right text-red-300">
                          {(w.latency.maxUs / 1000).toFixed(2)} ms
                        </td>
                        <td className="py-1.5 pl-2 text-right">{w.memory.rssAfterMb.toFixed(1)} MB</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="space-y-2 pt-1">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Measured 10× Bottleneck Findings
                </h4>
                <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed">
                  {report.bottleneckAnalysis.summaryFindings.map((finding, idx) => (
                    <li key={`bf-${idx}`} className="flex items-start gap-2">
                      <span className="font-mono text-amber-400">0{idx + 1}.</span>
                      <span>{finding}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Hardware, Environment, Parameters, Seeds Provenance */}
            <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-3">
              <div className="flex items-center gap-2 border-b border-slate-800/70 pb-2">
                <Cpu className="h-4 w-4 text-emerald-400" />
                <h3 className="font-display text-sm font-semibold text-slate-100">
                  Environment &amp; Provenance
                </h3>
              </div>
              <dl className="grid grid-cols-2 gap-y-2 gap-x-2 text-[11px] font-mono tabular-nums">
                <dt className="text-slate-400">CPU</dt>
                <dd className="text-right text-slate-200 truncate" title={report.environment.hardware.cpuModel}>
                  {report.environment.hardware.cpuCores}c · {report.environment.hardware.architecture}
                </dd>
                <dt className="text-slate-400">Memory</dt>
                <dd className="text-right text-slate-200">
                  {report.environment.hardware.totalMemoryGb} GB RAM
                </dd>
                <dt className="text-slate-400">OS</dt>
                <dd className="text-right text-slate-200 truncate">
                  {report.environment.operatingEnvironment.platform}{' '}
                  {report.environment.operatingEnvironment.release}
                </dd>
                <dt className="text-slate-400">Runtime</dt>
                <dd className="text-right text-slate-200">
                  Node {report.environment.softwareVersions.node}
                </dd>
                <dt className="text-slate-400">TypeScript / Vite</dt>
                <dd className="text-right text-slate-200">
                  {report.environment.softwareVersions.typescript} / {report.environment.softwareVersions.vite}
                </dd>
                <dt className="text-slate-400">Maker Fee</dt>
                <dd className="text-right text-slate-200">
                  {report.environment.costAssumptions.makerFeeBps} bps
                </dd>
                <dt className="text-slate-400">Slippage</dt>
                <dd className="text-right text-slate-200">
                  {report.environment.costAssumptions.slippageBps} bps
                </dd>
                <dt className="text-slate-400">Base ½ Spread</dt>
                <dd className="text-right text-slate-200">
                  {report.environment.simulationParameters.baseHalfSpreadBps} bps
                </dd>
                <dt className="text-slate-400">Max Inventory</dt>
                <dd className="text-right text-slate-200">
                  ±{report.environment.simulationParameters.maxInventoryLimit} u
                </dd>
                <dt className="text-slate-400">Scaling Seed</dt>
                <dd className="text-right text-blue-300">
                  {report.environment.seeds.scalingSeed}
                </dd>
                <dt className="text-slate-400">Repro Hash</dt>
                <dd className="text-right text-emerald-400">{report.reproducibilityHash}</dd>
              </dl>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
