import { useEffect, useRef, useState } from 'react';
import { ArrowRight, FileJson, Play, RotateCcw, ShieldCheck } from 'lucide-react';
import {
  BACKTEST_STRATEGY_CATALOG,
  DEFAULT_BACKTEST_CONFIG,
} from '../engine/backtestEngine.ts';
import { MARKET_SCENARIOS } from '../engine/scenarios.ts';
import type {
  BacktestConfig,
  BacktestRunResult,
  BacktestStrategyId,
  BacktestStrategyResult,
  MarketScenarioId,
  NavSectionId,
  StrategyMode,
} from '../engine/types.ts';
import { AlertBanner } from '../components/AlertBanner.tsx';
import {
  BacktestAdverseSelectionChart,
  BacktestCumulativePnlChart,
  BacktestDrawdownChart,
  BacktestInventoryChart,
  BacktestSpreadChart,
  BacktestTradingActivityChart,
} from '../components/BacktestCharts.tsx';
import { BenchmarkSuitePanel } from '../components/BenchmarkSuitePanel.tsx';
import { DataTable, type DataTableColumn } from '../components/DataTable.tsx';
import { MetricCard } from '../components/MetricCard.tsx';
import { StatusIndicator } from '../components/StatusIndicator.tsx';

interface BacktestingPageProps {
  result: BacktestRunResult | null;
  running: boolean;
  error: string | null;
  onRunBacktest: (config: BacktestConfig) => Promise<void>;
  onReplaySample?: (config: BacktestConfig) => Promise<void>;
  onNavigate: (section: NavSectionId) => void;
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

export function BacktestingPage({
  result,
  running,
  error,
  onRunBacktest,
  onReplaySample,
  onNavigate,
}: BacktestingPageProps) {
  const [activeTab, setActiveTab] = useState<'SINGLE' | 'BENCHMARK_SUITE'>('SINGLE');
  const [config, setConfig] = useState<BacktestConfig>(() =>
    result ? { ...result.config } : { ...DEFAULT_BACKTEST_CONFIG }
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const autoTriggeredRef = useRef(false);

  // Sync form config when a cached backend result loads initially
  useEffect(() => {
    if (result) {
      setConfig({ ...result.config });
    }
  }, [result?.runId]);

  // Execute an initial deterministic backtest automatically if no run exists yet
  useEffect(() => {
    if (!result && !running && !autoTriggeredRef.current) {
      autoTriggeredRef.current = true;
      void onRunBacktest({ ...DEFAULT_BACKTEST_CONFIG });
    }
  }, [result, running, onRunBacktest]);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setLocalError(null);
    if (Math.abs(config.startingInventory) > config.maxInventoryLimit) {
      setLocalError(
        `Starting inventory (${config.startingInventory}) must stay within ±${config.maxInventoryLimit}.`
      );
      return;
    }
    try {
      await onRunBacktest(config);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Backtest execution failed.');
    }
  };

  const handleScenarioPreset = (scenario: MarketScenarioId) => {
    const nextConfig: BacktestConfig = { ...config, scenario };
    setConfig(nextConfig);
    setLocalError(null);
    void onRunBacktest(nextConfig);
  };

  const handleResetDefaults = () => {
    const defaults = { ...DEFAULT_BACKTEST_CONFIG };
    setConfig(defaults);
    setLocalError(null);
    void onRunBacktest(defaults);
  };

  const focusStrategyId: BacktestStrategyId =
    result?.config.selectedStrategy ?? config.selectedStrategy;
  const focusStrategy =
    result?.strategies.find((s) => s.strategyId === focusStrategyId) ??
    result?.strategies[result.strategies.length - 1] ??
    null;

  const comparisonColumns: DataTableColumn<BacktestStrategyResult>[] = [
    {
      key: 'name',
      header: 'Strategy',
      sortable: true,
      sortValue: (r) => r.name,
      render: (r) => (
        <div className="flex items-center gap-2">
          <span
            className="inline-block h-2.5 w-2.5 rounded-xs shrink-0"
            style={{ backgroundColor: r.color }}
          />
          <div className="min-w-0">
            <div className="font-medium text-slate-100 whitespace-nowrap">
              {r.shortName}
              {r.strategyId === focusStrategyId && (
                <span className="ml-1.5 text-[10px] font-mono uppercase text-blue-400">
                  [Focus]
                </span>
              )}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'totalNetPnl',
      header: 'Net P&L',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.totalNetPnl,
      render: (r) => (
        <span
          className={`font-semibold ${
            r.metrics.totalNetPnl > 0
              ? 'text-emerald-400'
              : r.metrics.totalNetPnl < 0
                ? 'text-red-400'
                : 'text-slate-300'
          }`}
        >
          {fmtSignedDollar(r.metrics.totalNetPnl)}
        </span>
      ),
    },
    {
      key: 'realizedPnl',
      header: 'Realized P&L',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.realizedPnl,
      render: (r) => (
        <span
          className={
            r.metrics.realizedPnl > 0
              ? 'text-emerald-400'
              : r.metrics.realizedPnl < 0
                ? 'text-red-400'
                : 'text-slate-400'
          }
        >
          {fmtSignedDollar(r.metrics.realizedPnl)}
        </span>
      ),
    },
    {
      key: 'unrealizedPnl',
      header: 'Unrealized',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.unrealizedPnl,
      render: (r) => (
        <span
          className={
            r.metrics.unrealizedPnl > 0
              ? 'text-emerald-300'
              : r.metrics.unrealizedPnl < 0
                ? 'text-red-300'
                : 'text-slate-400'
          }
        >
          {fmtSignedDollar(r.metrics.unrealizedPnl)}
        </span>
      ),
    },
    {
      key: 'grossSpreadCapture',
      header: 'Spread Capture',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.grossSpreadCapture,
      render: (r) => (
        <span className="text-blue-400">{fmtSignedDollar(r.metrics.grossSpreadCapture)}</span>
      ),
    },
    {
      key: 'transactionCosts',
      header: 'Tx Costs',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.transactionCosts,
      render: (r) => (
        <span className="text-slate-300">-${r.metrics.transactionCosts.toFixed(2)}</span>
      ),
    },
    {
      key: 'numberOfTrades',
      header: 'Trades',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.numberOfTrades,
      render: (r) => <span className="text-slate-200">{r.metrics.numberOfTrades}</span>,
    },
    {
      key: 'fillRatePct',
      header: 'Fill Rate',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.fillRatePct,
      render: (r) => <span className="text-slate-300">{r.metrics.fillRatePct.toFixed(1)}%</span>,
    },
    {
      key: 'maxInventory',
      header: 'Avg / Max Inv',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.maxInventory,
      render: (r) => (
        <span className="text-slate-300">
          {r.metrics.averageAbsInventory.toFixed(1)} / {r.metrics.maxInventory}
        </span>
      ),
    },
    {
      key: 'inventoryTurnover',
      header: 'Turnover',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.inventoryTurnover,
      render: (r) => (
        <span className="text-slate-300">{r.metrics.inventoryTurnover.toFixed(2)}x</span>
      ),
    },
    {
      key: 'maxDrawdown',
      header: 'Max DD',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.maxDrawdown,
      render: (r) => (
        <span className={r.metrics.maxDrawdown > 0 ? 'text-red-400' : 'text-slate-400'}>
          -${r.metrics.maxDrawdown.toFixed(2)}
        </span>
      ),
    },
    {
      key: 'winRatePct',
      header: 'Win Rate',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.winRatePct ?? -1,
      render: (r) => (
        <span className="text-slate-200">{fmtNullable(r.metrics.winRatePct, '%', 1)}</span>
      ),
    },
    {
      key: 'averagePostFillMarkoutBps',
      header: 'Markout',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.averagePostFillMarkoutBps ?? -999,
      render: (r) => {
        const mk = r.metrics.averagePostFillMarkoutBps;
        return (
          <span
            className={
              mk === null
                ? 'text-slate-500'
                : mk >= 0
                  ? 'text-emerald-400'
                  : 'text-red-400'
            }
          >
            {fmtNullable(mk, ' bps', 2, true)}
          </span>
        );
      },
    },
    {
      key: 'sharpePerStep',
      header: 'Sharpe (Step)',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.sharpePerStep ?? -999,
      render: (r) => (
        <span className="text-slate-300">{fmtNullable(r.metrics.sharpePerStep, '', 3)}</span>
      ),
    },
    {
      key: 'accounting',
      header: 'Parity',
      align: 'right',
      render: (r) => (
        <span
          className={
            r.metrics.isInternallyConsistent ? 'text-emerald-400' : 'text-red-400 font-semibold'
          }
        >
          {r.metrics.isInternallyConsistent ? 'EXACT' : 'ERR'}
        </span>
      ),
    },
  ];

  const activeError = localError || error;

  return (
    <div className="space-y-5">
      {/* Mode Selector: Interactive Single-Scenario Backtest vs. Full Quantitative Benchmark Suite */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div className="inline-flex items-center gap-1 rounded-md bg-[#070B14] p-1 border border-slate-800/80">
          <button
            type="button"
            onClick={() => setActiveTab('SINGLE')}
            className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'SINGLE'
                ? 'bg-blue-600/20 text-blue-300 border border-blue-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Single-Scenario Backtest
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('BENCHMARK_SUITE')}
            className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'BENCHMARK_SUITE'
                ? 'bg-blue-600/20 text-blue-300 border border-blue-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Quantitative Benchmark Suite (5 Scenarios · 1k/10k/100k)
          </button>
        </div>
        <span className="font-mono text-[11px] uppercase tracking-wider text-amber-400/90">
          SIMULATED · SYNTHETIC MARKET DATA
        </span>
      </div>

      {activeTab === 'BENCHMARK_SUITE' ? (
        <BenchmarkSuitePanel />
      ) : (
        <>
      {/* Top Reproducibility & Scenario Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0D1321] px-4 py-3">
        <StatusIndicator
          tone={running ? 'info' : result ? 'positive' : 'neutral'}
          label={
            running
              ? 'Running Deterministic 4-Strategy Replay...'
              : result
                ? `Reproducible Run ${result.reproducibilityHash}`
                : 'Deterministic Backtesting Harness'
          }
          detail={
            result
              ? `Seed ${result.config.seed} · ${result.config.scenario} · ${result.config.durationSteps} ticks · ${result.elapsedMs}ms`
              : 'All 4 strategies replay an identical seeded synthetic market tape'
          }
        />

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-md bg-[#070B14] p-0.5 border border-slate-800/80">
            {Object.values(MARKET_SCENARIOS).map((sc) => (
              <button
                key={sc.id}
                type="button"
                disabled={running}
                onClick={() => handleScenarioPreset(sc.id)}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  config.scenario === sc.id
                    ? 'bg-blue-600/20 text-blue-300'
                    : 'text-slate-400 hover:text-slate-200'
                } disabled:opacity-50`}
              >
                {sc.shortLabel}
              </button>
            ))}
          </div>

          {onReplaySample && (
            <button
              type="button"
              disabled={running}
              onClick={() => {
                setLocalError(null);
                void onReplaySample(config);
              }}
              title="Replay bundled data/sample_market_data.json through all 4 strategies"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900/70 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-blue-500/50 hover:text-white transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <FileJson className="h-3.5 w-3.5 text-blue-400" />
              Replay Sample JSON
            </button>
          )}

          <button
            type="button"
            disabled={running}
            onClick={handleResetDefaults}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900/70 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-600 hover:text-slate-100 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Defaults
          </button>

          <button
            type="button"
            disabled={running}
            onClick={() => void handleSubmit()}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" />
            {running ? 'Simulating...' : 'Run Backtest'}
          </button>
        </div>
      </div>

      {activeError && (
        <AlertBanner severity="critical" title="Backtest Validation Error" message={activeError} />
      )}

      {/* 10+ Parameter Configuration Form */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/70">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Backtest Session Configuration
            </h2>
            <p className="text-xs text-slate-400">
              All 4 strategies execute sequentially over an identical seeded market event tape with live engine modules.
            </p>
          </div>
          {result && (
            <button
              type="button"
              onClick={() => onNavigate('performance-analytics')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors whitespace-nowrap"
            >
              Deep Performance Analytics
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-slate-400">Initial Capital ($)</span>
            <input
              type="number"
              min={1000}
              max={100000000}
              step={1000}
              value={config.initialCapital}
              onChange={(e) =>
                setConfig((c) => ({ ...c, initialCapital: Number(e.target.value) || 0 }))
              }
              className="rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-slate-400">Starting Inventory (u)</span>
            <input
              type="number"
              min={-config.maxInventoryLimit}
              max={config.maxInventoryLimit}
              step={10}
              value={config.startingInventory}
              onChange={(e) =>
                setConfig((c) => ({ ...c, startingInventory: Math.trunc(Number(e.target.value) || 0) }))
              }
              className="rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-slate-400">Duration (ticks)</span>
            <input
              type="number"
              min={20}
              max={1000}
              step={10}
              value={config.durationSteps}
              onChange={(e) =>
                setConfig((c) => ({ ...c, durationSteps: Math.trunc(Number(e.target.value) || 20) }))
              }
              className="rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-slate-400">Random Seed</span>
            <input
              type="number"
              min={1}
              max={2147483647}
              step={1}
              value={config.seed}
              onChange={(e) =>
                setConfig((c) => ({ ...c, seed: Math.trunc(Number(e.target.value) || 1) }))
              }
              className="rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-slate-400">Market Scenario</span>
            <select
              value={config.scenario}
              onChange={(e) =>
                setConfig((c) => ({ ...c, scenario: e.target.value as MarketScenarioId }))
              }
              className="rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            >
              {Object.values(MARKET_SCENARIOS).map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.name}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-slate-400">Focus Strategy</span>
            <select
              value={config.selectedStrategy}
              onChange={(e) =>
                setConfig((c) => ({
                  ...c,
                  selectedStrategy: e.target.value as BacktestStrategyId,
                }))
              }
              className="rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            >
              {BACKTEST_STRATEGY_CATALOG.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-slate-400">Strategy Risk Profile</span>
            <select
              value={config.strategyMode}
              onChange={(e) =>
                setConfig((c) => ({ ...c, strategyMode: e.target.value as StrategyMode }))
              }
              className="rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            >
              <option value="CONSERVATIVE">Conservative</option>
              <option value="BALANCED">Balanced</option>
              <option value="AGGRESSIVE">Aggressive</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-slate-400">Base Half-Spread (bps)</span>
            <input
              type="number"
              min={0.5}
              max={100}
              step={0.25}
              value={config.baseHalfSpreadBps}
              onChange={(e) =>
                setConfig((c) => ({ ...c, baseHalfSpreadBps: Number(e.target.value) || 0.5 }))
              }
              className="rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-slate-400">Inventory Limit (±u)</span>
            <input
              type="number"
              min={10}
              max={50000}
              step={25}
              value={config.maxInventoryLimit}
              onChange={(e) =>
                setConfig((c) => ({
                  ...c,
                  maxInventoryLimit: Math.trunc(Number(e.target.value) || 10),
                }))
              }
              className="rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-slate-400">Transaction Fee (bps)</span>
            <input
              type="number"
              min={0}
              max={50}
              step={0.1}
              value={config.makerFeeBps}
              onChange={(e) =>
                setConfig((c) => ({ ...c, makerFeeBps: Math.max(0, Number(e.target.value) || 0) }))
              }
              className="rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-slate-400">Slippage Assumption (bps)</span>
            <input
              type="number"
              min={0}
              max={50}
              step={0.05}
              value={config.slippageBps}
              onChange={(e) =>
                setConfig((c) => ({ ...c, slippageBps: Math.max(0, Number(e.target.value) || 0) }))
              }
              className="rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </label>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={running}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 transition-colors disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {running ? 'Running...' : 'Execute Replay'}
            </button>
          </div>
        </div>
      </form>

      {/* Primary Focus Strategy KPI Strip */}
      {result && focusStrategy && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <MetricCard
              label={`${focusStrategy.shortName} Net P&L`}
              value={fmtSignedDollar(focusStrategy.metrics.totalNetPnl)}
              sublabel={`Return ${focusStrategy.metrics.returnPct >= 0 ? '+' : ''}${focusStrategy.metrics.returnPct.toFixed(3)}%`}
              accent={
                focusStrategy.metrics.totalNetPnl > 0
                  ? 'positive'
                  : focusStrategy.metrics.totalNetPnl < 0
                    ? 'negative'
                    : 'default'
              }
            />
            <MetricCard
              label="Realized vs Unrealized"
              value={fmtSignedDollar(focusStrategy.metrics.realizedPnl)}
              sublabel={`Unrealized MtM: ${fmtSignedDollar(focusStrategy.metrics.unrealizedPnl)}`}
              accent={
                focusStrategy.metrics.realizedPnl > 0
                  ? 'positive'
                  : focusStrategy.metrics.realizedPnl < 0
                    ? 'negative'
                    : 'default'
              }
            />
            <MetricCard
              label="Gross Spread Capture"
              value={fmtSignedDollar(focusStrategy.metrics.grossSpreadCapture)}
              sublabel={`${focusStrategy.metrics.avgSpreadCaptureBps.toFixed(2)} bps avg · ${focusStrategy.metrics.numberOfTrades} fills`}
              accent="market"
            />
            <MetricCard
              label="Transaction Costs"
              value={`-$${focusStrategy.metrics.transactionCosts.toFixed(2)}`}
              sublabel={`Fees $${focusStrategy.metrics.totalFees.toFixed(2)} · Slip $${focusStrategy.metrics.totalSlippageCost.toFixed(2)}`}
            />
            <MetricCard
              label="Maximum Drawdown"
              value={`-$${focusStrategy.metrics.maxDrawdown.toFixed(2)}`}
              sublabel={`${focusStrategy.metrics.maxDrawdownPct.toFixed(3)}% of initial capital`}
              accent={focusStrategy.metrics.maxDrawdown > 0 ? 'negative' : 'default'}
            />
            <MetricCard
              label="Avg Post-Fill Markout"
              value={fmtNullable(focusStrategy.metrics.averagePostFillMarkoutBps, ' bps', 2, true)}
              sublabel={`Informed fills: ${focusStrategy.metrics.informedFillPct.toFixed(1)}%`}
              accent={
                focusStrategy.metrics.averagePostFillMarkoutBps === null
                  ? 'default'
                  : focusStrategy.metrics.averagePostFillMarkoutBps >= 0
                    ? 'positive'
                    : 'negative'
              }
            />
          </div>

          {/* 4-Strategy Comparative Benchmark Table */}
          <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/70">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  4-Strategy Benchmark Comparison (Identical Market Tape)
                </h2>
                <p className="text-xs text-slate-400">
                  Every strategy receives identical L2 snapshots, mid-price paths, and incoming counterparty market orders.
                  Realized P&L and Unrealized Mark-to-Market are reported separately.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs font-mono text-slate-400 tabular-nums">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span>
                  Market Tape: ${result.marketSummary.startPrice.toFixed(2)} → $
                  {result.marketSummary.endPrice.toFixed(2)} (
                  {result.marketSummary.priceChangePct >= 0 ? '+' : ''}
                  {result.marketSummary.priceChangePct.toFixed(2)}%) ·{' '}
                  {result.marketSummary.totalMarketTrades} market orders (
                  {result.marketSummary.informedFlowPct.toFixed(1)}% informed)
                </span>
              </div>
            </div>

            <DataTable
              columns={comparisonColumns}
              rows={result.strategies}
              rowKey={(row) => row.strategyId}
              emptyMessage="No strategy results available."
            />
          </div>

          {/* 6 Multi-Strategy Comparison Charts */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <BacktestCumulativePnlChart result={result} selectedStrategy={focusStrategyId} />
            <BacktestInventoryChart result={result} selectedStrategy={focusStrategyId} />
            <BacktestDrawdownChart result={result} selectedStrategy={focusStrategyId} />
            <BacktestSpreadChart result={result} selectedStrategy={focusStrategyId} />
            <BacktestTradingActivityChart result={result} selectedStrategy={focusStrategyId} />
            <BacktestAdverseSelectionChart result={result} selectedStrategy={focusStrategyId} />
          </div>

          {/* Benchmark Assumptions & Market Tape Metadata */}
          <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 grid grid-cols-1 gap-5 lg:grid-cols-3">
            <div className="lg:col-span-2 space-y-2">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                Explicit Benchmark Assumptions & Methodology
              </h3>
              <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed">
                {result.benchmarkAssumptions.map((assumption, idx) => (
                  <li key={`assumption-${idx}`} className="flex items-start gap-2">
                    <span className="font-mono text-blue-400 tabular-nums">
                      {String(idx + 1).padStart(2, '0')}.
                    </span>
                    <span>{assumption}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2 lg:border-l lg:border-slate-800/80 lg:pl-5">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                Synthetic Tape Telemetry
              </h3>
              <dl className="grid grid-cols-2 gap-y-2 gap-x-3 text-xs font-mono tabular-nums">
                <dt className="text-slate-400">Repro Hash</dt>
                <dd className="text-right text-blue-400">{result.reproducibilityHash}</dd>
                <dt className="text-slate-400">Price Range</dt>
                <dd className="text-right text-slate-200">
                  ${result.marketSummary.lowPrice.toFixed(2)} – ${result.marketSummary.highPrice.toFixed(2)}
                </dd>
                <dt className="text-slate-400">Avg Mkt Spread</dt>
                <dd className="text-right text-slate-200">
                  {result.marketSummary.avgMarketSpreadBps.toFixed(2)} bps
                </dd>
                <dt className="text-slate-400">Avg Volatility</dt>
                <dd className="text-right text-slate-200">
                  {result.marketSummary.avgVolatilityBps.toFixed(2)} bps
                </dd>
                <dt className="text-slate-400">Peak Toxicity</dt>
                <dd className="text-right text-red-400">
                  {(result.marketSummary.peakToxicityScore * 100).toFixed(1)}%
                </dd>
                <dt className="text-slate-400">Market Volume</dt>
                <dd className="text-right text-slate-200">
                  {result.marketSummary.totalMarketVolume.toLocaleString()} u
                </dd>
                <dt className="text-slate-400">Informed Orders</dt>
                <dd className="text-right text-slate-200">
                  {result.marketSummary.informedMarketTrades} ({result.marketSummary.informedFlowPct.toFixed(1)}%)
                </dd>
              </dl>
            </div>
          </div>
        </>
      )}
        </>
      )}
    </div>
  );
}
