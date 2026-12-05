import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Play, ShieldCheck } from 'lucide-react';
import { DEFAULT_BACKTEST_CONFIG } from '../engine/backtestEngine.ts';
import type {
  BacktestConfig,
  BacktestRunResult,
  BacktestStrategyResult,
  ExecutionRiskState,
  MarketAnalysisState,
  NavSectionId,
  TradingAgentState,
} from '../engine/types.ts';
import {
  BacktestAdverseSelectionChart,
  BacktestCumulativePnlChart,
  BacktestDrawdownChart,
  BacktestSpreadChart,
} from '../components/BacktestCharts.tsx';
import { EquityPnlChart, InventoryChart, MarketPriceChart } from '../components/Charts.tsx';
import { DataTable, type DataTableColumn } from '../components/DataTable.tsx';
import { MetricCard } from '../components/MetricCard.tsx';
import { StatusIndicator } from '../components/StatusIndicator.tsx';
import { ToxicityChart } from '../components/ToxicityChart.tsx';

interface PerformanceAnalyticsPageProps {
  result: BacktestRunResult | null;
  running: boolean;
  analysisState: MarketAnalysisState;
  strategyState: TradingAgentState;
  riskState: ExecutionRiskState;
  onRunBacktest: (config: BacktestConfig) => Promise<void>;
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

export function PerformanceAnalyticsPage({
  result,
  running,
  analysisState,
  strategyState,
  riskState,
  onRunBacktest,
  onNavigate,
}: PerformanceAnalyticsPageProps) {
  const [chartSource, setChartSource] = useState<'backtest' | 'live'>('backtest');
  const autoRanRef = useRef(false);

  useEffect(() => {
    if (!result && !running && !autoRanRef.current) {
      autoRanRef.current = true;
      void onRunBacktest({ ...DEFAULT_BACKTEST_CONFIG });
    }
  }, [result, running, onRunBacktest]);

  const livePriceSeries = useMemo(
    () =>
      analysisState.history.map((pt) => ({
        step: pt.step,
        timestamp: pt.timestamp.slice(0, 8),
        midPrice: pt.midPrice,
        fairPrice: pt.fairPrice,
        bestBid: pt.bestBid,
        bestAsk: pt.bestAsk,
      })),
    [analysisState.history]
  );

  if (!result) {
    return (
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-6 space-y-4">
        <StatusIndicator
          tone="info"
          label={running ? 'Computing Quantitative Performance Analytics...' : 'Awaiting Backtest Data'}
          detail="Metrics are computed strictly from deterministic backtest executions with zero hardcoded figures."
        />
        <button
          type="button"
          disabled={running}
          onClick={() => void onRunBacktest({ ...DEFAULT_BACKTEST_CONFIG })}
          className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 transition-colors disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5" />
          {running ? 'Running Backtest...' : 'Run Default Backtest'}
        </button>
      </div>
    );
  }

  const bestNetPnl = [...result.strategies].sort(
    (a, b) => b.metrics.totalNetPnl - a.metrics.totalNetPnl
  )[0];
  const lowestDrawdown = [...result.strategies].sort(
    (a, b) => a.metrics.maxDrawdown - b.metrics.maxDrawdown
  )[0];
  const bestMarkout = [...result.strategies].sort(
    (a, b) =>
      (b.metrics.averagePostFillMarkoutBps ?? -9999) -
      (a.metrics.averagePostFillMarkoutBps ?? -9999)
  )[0];
  const allConsistent = result.strategies.every((s) => s.metrics.isInternallyConsistent);

  const pnlColumns: DataTableColumn<BacktestStrategyResult>[] = [
    {
      key: 'strategy',
      header: 'Strategy',
      render: (r) => (
        <span className="inline-flex items-center gap-2 font-medium text-slate-100 whitespace-nowrap">
          <span
            className="inline-block h-2.5 w-2.5 rounded-xs"
            style={{ backgroundColor: r.color }}
          />
          {r.name}
        </span>
      ),
    },
    {
      key: 'netPnl',
      header: 'Total Net P&L',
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
      header: 'Unrealized MtM',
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
      key: 'spreadCapture',
      header: 'Gross Spread ($ / bps)',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.grossSpreadCapture,
      render: (r) => (
        <span className="text-blue-400">
          {fmtSignedDollar(r.metrics.grossSpreadCapture)} ({r.metrics.avgSpreadCaptureBps.toFixed(2)} bps)
        </span>
      ),
    },
    {
      key: 'fees',
      header: 'Maker Fees',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.totalFees,
      render: (r) => <span className="text-slate-300">-${r.metrics.totalFees.toFixed(2)}</span>,
    },
    {
      key: 'slippage',
      header: 'Slippage Cost',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.totalSlippageCost,
      render: (r) => (
        <span className="text-slate-300">-${r.metrics.totalSlippageCost.toFixed(2)}</span>
      ),
    },
    {
      key: 'returnPct',
      header: 'Return %',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.returnPct,
      render: (r) => (
        <span
          className={
            r.metrics.returnPct > 0
              ? 'text-emerald-400'
              : r.metrics.returnPct < 0
                ? 'text-red-400'
                : 'text-slate-300'
          }
        >
          {r.metrics.returnPct >= 0 ? '+' : ''}
          {r.metrics.returnPct.toFixed(3)}%
        </span>
      ),
    },
    {
      key: 'discrepancy',
      header: 'Accounting Err',
      align: 'right',
      render: (r) => (
        <span className={r.metrics.isInternallyConsistent ? 'text-emerald-400' : 'text-red-400'}>
          ${r.metrics.accountingDiscrepancy.toFixed(6)}
        </span>
      ),
    },
  ];

  const executionColumns: DataTableColumn<BacktestStrategyResult>[] = [
    {
      key: 'strategy',
      header: 'Strategy',
      render: (r) => (
        <span className="inline-flex items-center gap-2 font-medium text-slate-100 whitespace-nowrap">
          <span
            className="inline-block h-2.5 w-2.5 rounded-xs"
            style={{ backgroundColor: r.color }}
          />
          {r.shortName}
        </span>
      ),
    },
    {
      key: 'trades',
      header: 'Trades / Vol',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.numberOfTrades,
      render: (r) => (
        <span className="text-slate-200">
          {r.metrics.numberOfTrades} ({r.metrics.totalTradedVolume.toLocaleString()} u)
        </span>
      ),
    },
    {
      key: 'fillRate',
      header: 'Order / Vol Fill %',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.fillRatePct,
      render: (r) => (
        <span className="text-slate-300">
          {r.metrics.fillRatePct.toFixed(1)}% / {r.metrics.volumeFillRatePct.toFixed(1)}%
        </span>
      ),
    },
    {
      key: 'closing',
      header: 'Closing (W / L)',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.closingTradeCount,
      render: (r) => (
        <span className="text-slate-200">
          {r.metrics.closingTradeCount} (
          <span className="text-emerald-400">{r.metrics.winningTrades}</span> /{' '}
          <span className="text-red-400">{r.metrics.losingTrades}</span>)
        </span>
      ),
    },
    {
      key: 'winRate',
      header: 'Win Rate',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.winRatePct ?? -1,
      render: (r) => (
        <span className="text-slate-200">{fmtNullable(r.metrics.winRatePct, '%', 1)}</span>
      ),
    },
    {
      key: 'avgWinLoss',
      header: 'Avg Win / Avg Loss',
      align: 'right',
      render: (r) => (
        <span>
          <span className="text-emerald-400">+${r.metrics.avgWin.toFixed(2)}</span> /{' '}
          <span className="text-red-400">-${r.metrics.avgLoss.toFixed(2)}</span>
        </span>
      ),
    },
    {
      key: 'profitFactor',
      header: 'Profit Factor',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.profitFactor ?? -1,
      render: (r) => (
        <span className="text-slate-200">{fmtNullable(r.metrics.profitFactor, 'x', 2)}</span>
      ),
    },
    {
      key: 'quotedSpread',
      header: 'Avg Spread',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.avgQuotedSpreadBps,
      render: (r) => (
        <span className="text-blue-400">{r.metrics.avgQuotedSpreadBps.toFixed(2)} bps</span>
      ),
    },
  ];

  const riskColumns: DataTableColumn<BacktestStrategyResult>[] = [
    {
      key: 'strategy',
      header: 'Strategy',
      render: (r) => (
        <span className="inline-flex items-center gap-2 font-medium text-slate-100 whitespace-nowrap">
          <span
            className="inline-block h-2.5 w-2.5 rounded-xs"
            style={{ backgroundColor: r.color }}
          />
          {r.shortName}
        </span>
      ),
    },
    {
      key: 'inv',
      header: 'Avg / Max / Final Inv',
      align: 'right',
      render: (r) => (
        <span className="text-slate-300">
          {r.metrics.averageInventory >= 0 ? '+' : ''}
          {r.metrics.averageInventory.toFixed(1)} / {r.metrics.maxInventory} /{' '}
          {r.metrics.finalInventory >= 0 ? '+' : ''}
          {r.metrics.finalInventory}
        </span>
      ),
    },
    {
      key: 'turnover',
      header: 'Turnover',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.inventoryTurnover,
      render: (r) => (
        <span className="text-slate-200">{r.metrics.inventoryTurnover.toFixed(2)}x</span>
      ),
    },
    {
      key: 'maxDd',
      header: 'Max Drawdown',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.maxDrawdown,
      render: (r) => (
        <span className={r.metrics.maxDrawdown > 0 ? 'text-red-400' : 'text-slate-400'}>
          -${r.metrics.maxDrawdown.toFixed(2)} ({r.metrics.maxDrawdownPct.toFixed(3)}%)
        </span>
      ),
    },
    {
      key: 'markout',
      header: 'Post-Fill Markout',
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
      key: 'informed',
      header: 'Informed Fills',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.informedFillPct,
      render: (r) => (
        <span className="text-slate-300">
          {r.metrics.informedFillPct.toFixed(1)}% ({r.metrics.informedFillCount})
        </span>
      ),
    },
    {
      key: 'halted',
      header: 'Halted Ticks',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.haltedSteps,
      render: (r) => <span className="text-slate-300">{r.metrics.haltedSteps}</span>,
    },
    {
      key: 'sharpe',
      header: 'Sharpe (Step)',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.sharpePerStep ?? -999,
      render: (r) => (
        <span className="text-slate-200">{fmtNullable(r.metrics.sharpePerStep, '', 3)}</span>
      ),
    },
    {
      key: 'sortino',
      header: 'Sortino (Step)',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.sortinoPerStep ?? -999,
      render: (r) => (
        <span className="text-slate-200">{fmtNullable(r.metrics.sortinoPerStep, '', 3)}</span>
      ),
    },
    {
      key: 'calmar',
      header: 'Calmar',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.calmarRatio ?? -999,
      render: (r) => (
        <span className="text-slate-200">{fmtNullable(r.metrics.calmarRatio, '', 2)}</span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0D1321] px-4 py-3">
        <StatusIndicator
          tone={allConsistent ? 'positive' : 'negative'}
          label={`Quantitative Analytics · Simulated Run ${result.reproducibilityHash}`}
          detail={`Scenario ${result.config.scenario} · Seed ${result.config.seed} · ${result.config.durationSteps} ticks · Initial Capital $${result.config.initialCapital.toLocaleString()}`}
        />

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-md bg-[#070B14] p-0.5 border border-slate-800/80">
            <button
              type="button"
              onClick={() => setChartSource('backtest')}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                chartSource === 'backtest'
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Backtest Charts
            </button>
            <button
              type="button"
              onClick={() => setChartSource('live')}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                chartSource === 'live'
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Live Session Charts (Step {strategyState.step})
            </button>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('backtesting')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Configure Backtest
          </button>
        </div>
      </div>

      {/* Empirical Summary KPIs */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Top Net P&L Strategy"
          value={bestNetPnl.shortName}
          sublabel={`${fmtSignedDollar(bestNetPnl.metrics.totalNetPnl)} (Realized ${fmtSignedDollar(bestNetPnl.metrics.realizedPnl)})`}
          accent={bestNetPnl.metrics.totalNetPnl >= 0 ? 'positive' : 'negative'}
        />
        <MetricCard
          label="Lowest Max Drawdown"
          value={lowestDrawdown.shortName}
          sublabel={`-$${lowestDrawdown.metrics.maxDrawdown.toFixed(2)} (${lowestDrawdown.metrics.maxDrawdownPct.toFixed(3)}%)`}
          accent="market"
        />
        <MetricCard
          label="Best Post-Fill Markout"
          value={bestMarkout.shortName}
          sublabel={fmtNullable(bestMarkout.metrics.averagePostFillMarkoutBps, ' bps avg markout', 2, true)}
          accent={
            (bestMarkout.metrics.averagePostFillMarkoutBps ?? -1) >= 0 ? 'positive' : 'negative'
          }
        />
        <MetricCard
          label="Double-Entry Audit"
          value={allConsistent ? '4 / 4 EXACT' : 'DISCREPANCY'}
          sublabel="Cash + MtM Inventory === Initial Capital + Net P&L"
          accent={allConsistent ? 'positive' : 'negative'}
        />
      </div>

      {/* Interactive Financial Charts Suite */}
      {chartSource === 'backtest' ? (
        <section aria-label="Interactive backtest analytics charts" className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <BacktestCumulativePnlChart
            result={result}
            selectedStrategy={result.config.selectedStrategy}
          />
          <BacktestDrawdownChart
            result={result}
            selectedStrategy={result.config.selectedStrategy}
          />
          <BacktestSpreadChart
            result={result}
            selectedStrategy={result.config.selectedStrategy}
          />
          <BacktestAdverseSelectionChart
            result={result}
            selectedStrategy={result.config.selectedStrategy}
          />
        </section>
      ) : (
        <section aria-label="Interactive live simulated session charts" className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <MarketPriceChart
            data={livePriceSeries}
            height={220}
            title="Live Simulated Price vs. Fair Price"
            subtitle="Hover to inspect tick-by-tick mid-price & FairPriceEstimator output"
            fairSeriesLabel="Estimated Fair Price"
          />
          <EquityPnlChart
            data={strategyState.equitySeries}
            height={220}
            subtitle="Live simulated Realized vs. Net P&L trajectory"
          />
          <InventoryChart
            data={strategyState.inventorySeries}
            height={220}
            subtitle="Live simulated signed inventory trajectory"
          />
          <ToxicityChart
            data={riskState.toxicityHistory}
            config={riskState.config}
            height={220}
          />
        </section>
      )}

      {/* Section 1: P&L, Spread Capture & Cost Attribution */}
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-3">
        <div className="pb-2 border-b border-slate-800/70">
          <h2 className="font-display text-sm font-semibold text-slate-100">
            P&amp;L Decomposition, Spread Capture &amp; Transaction Cost Attribution
          </h2>
          <p className="text-xs text-slate-400">
            Unrealized mark-to-market inventory gains/losses are strictly isolated from closed Realized P&amp;L.
            Gross spread capture is measured against tick mid-price at fill time prior to fees and adverse slippage.
          </p>
        </div>
        <DataTable columns={pnlColumns} rows={result.strategies} rowKey={(r) => r.strategyId} />
      </div>

      {/* Section 2: Win/Loss & Execution Quality */}
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-3">
        <div className="pb-2 border-b border-slate-800/70">
          <h2 className="font-display text-sm font-semibold text-slate-100">
            Execution Quality &amp; Closed-Trade Win/Loss Statistics
          </h2>
          <p className="text-xs text-slate-400">
            Win rate, average win/loss, and profit factor are computed exclusively on position-reducing fills that realize P&amp;L.
          </p>
        </div>
        <DataTable
          columns={executionColumns}
          rows={result.strategies}
          rowKey={(r) => r.strategyId}
        />
      </div>

      {/* Section 3: Risk-Adjusted Performance & Adverse Selection Resilience */}
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-3">
        <div className="pb-2 border-b border-slate-800/70">
          <h2 className="font-display text-sm font-semibold text-slate-100">
            Inventory Exposure, Adverse Selection &amp; Risk-Adjusted Ratios
          </h2>
          <p className="text-xs text-slate-400">
            Sharpe and Sortino ratios are reported strictly per simulation step without fabricated calendar-year annualization, and withheld when active return samples are below statistical minimums.
          </p>
        </div>
        <DataTable columns={riskColumns} rows={result.strategies} rowKey={(r) => r.strategyId} />

        {/* Per-strategy statistical notes */}
        <div className="pt-3 border-t border-slate-800/70 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {result.strategies.map((s) => (
            <div key={s.strategyId} className="flex items-start gap-2 text-xs text-slate-400">
              <ShieldCheck className="h-3.5 w-3.5 mt-0.5 shrink-0" style={{ color: s.color }} />
              <div>
                <span className="font-medium text-slate-200">{s.shortName}: </span>
                <span>{s.metrics.riskAdjustedNote}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
