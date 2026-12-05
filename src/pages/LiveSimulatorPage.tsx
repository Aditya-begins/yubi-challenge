import { useEffect, useMemo, useState } from 'react';
import { FastForward, Pause, Play, RotateCcw, StepForward } from 'lucide-react';
import type {
  MarketAnalysisState,
  MarketScenarioId,
  MarketSimulatorState,
  MarketTrade,
} from '../engine/types.ts';
import { AlertBanner } from '../components/AlertBanner.tsx';
import { MarketPriceChart } from '../components/Charts.tsx';
import { DataTable, type DataTableColumn } from '../components/DataTable.tsx';
import { MetricCard } from '../components/MetricCard.tsx';
import { OrderBookPanel } from '../components/OrderBookPanel.tsx';
import { StatusIndicator } from '../components/StatusIndicator.tsx';

interface LiveSimulatorPageProps {
  marketState: MarketSimulatorState;
  analysisState: MarketAnalysisState;
  busy: boolean;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onReset: (opts?: { scenario?: MarketScenarioId; seed?: number; speedMs?: number }) => void;
  onStep: (count: number) => void;
  onChangeScenario: (scenario: MarketScenarioId) => void;
  onChangeSpeed: (speedMs: number) => void;
}

const SPEED_OPTIONS = [
  { label: '100 ms (10x)', value: 100 },
  { label: '250 ms (4x)', value: 250 },
  { label: '500 ms (2x)', value: 500 },
  { label: '1000 ms (1x)', value: 1000 },
  { label: '2000 ms (0.5x)', value: 2000 },
];

export function LiveSimulatorPage({
  marketState,
  analysisState,
  busy,
  onStart,
  onPause,
  onResume,
  onReset,
  onStep,
  onChangeScenario,
  onChangeSpeed,
}: LiveSimulatorPageProps) {
  const [seedInput, setSeedInput] = useState(String(marketState.config.seed));
  const [sideFilter, setSideFilter] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');

  useEffect(() => {
    setSeedInput(String(marketState.config.seed));
  }, [marketState.config.seed]);

  const activeScenario = useMemo(
    () =>
      marketState.scenarios.find((s) => s.id === marketState.config.scenario) ??
      marketState.scenarios[0],
    [marketState.scenarios, marketState.config.scenario]
  );

  const chartSeries = useMemo(() => {
    if (analysisState.history.length > 0) {
      return analysisState.history.map((pt) => ({
        step: pt.step,
        timestamp: pt.timestamp.slice(0, 8),
        midPrice: pt.midPrice,
        fairPrice: pt.fairPrice,
        bestBid: pt.bestBid,
        bestAsk: pt.bestAsk,
      }));
    }
    return marketState.priceHistory.map((pt) => ({
      step: pt.step,
      timestamp: pt.timestamp.slice(0, 8),
      midPrice: pt.midPrice,
      fairPrice: pt.referencePrice,
      bestBid: pt.bestBid,
      bestAsk: pt.bestAsk,
    }));
  }, [analysisState.history, marketState.priceHistory]);

  const filteredTrades = useMemo(() => {
    if (sideFilter === 'ALL') return marketState.recentTrades;
    return marketState.recentTrades.filter((t) => t.side === sideFilter);
  }, [marketState.recentTrades, sideFilter]);

  const bestBid = marketState.orderBook.bids[0]?.price ?? 0;
  const bestAsk = marketState.orderBook.asks[0]?.price ?? 0;
  const { stats, runState } = marketState;

  const handleApplySeedReset = () => {
    const parsed = Number.parseInt(seedInput, 10);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 2147483647) {
      onReset({ seed: parsed });
    }
  };

  const tradeColumns: DataTableColumn<MarketTrade>[] = [
    {
      key: 'timestamp',
      header: 'Time',
      render: (r) => <span className="font-mono text-slate-400 tabular-nums">{r.timestamp}</span>,
    },
    {
      key: 'side',
      header: 'Side',
      render: (r) => (
        <span
          className={`font-mono font-semibold ${
            r.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'
          }`}
        >
          {r.side}
        </span>
      ),
    },
    {
      key: 'price',
      header: 'Price',
      align: 'right',
      render: (r) => <span className="text-slate-100">${r.price.toFixed(2)}</span>,
    },
    {
      key: 'quantity',
      header: 'Qty',
      align: 'right',
      render: (r) => <span className="text-slate-200">{r.quantity}</span>,
    },
    {
      key: 'flowType',
      header: 'Flow',
      align: 'right',
      render: (r) => (
        <span
          className={`font-sans text-[11px] font-medium ${
            r.flowType === 'INFORMED'
              ? 'text-red-400'
              : r.flowType === 'UNINFORMED'
                ? 'text-emerald-400'
                : 'text-slate-400'
          }`}
        >
          {r.flowType === 'INFORMED'
            ? 'Informed'
            : r.flowType === 'UNINFORMED'
              ? 'Uninformed'
              : 'Noise'}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      {/* Control Deck */}
      <section
        aria-label="Market simulator controls"
        className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-800/70">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Synthetic Market Control Deck
            </h2>
            <span className="text-slate-700" aria-hidden="true">
              ·
            </span>
            <StatusIndicator
              tone={
                runState === 'RUNNING'
                  ? 'positive'
                  : runState === 'PAUSED'
                    ? 'warning'
                    : 'neutral'
              }
              label={
                runState === 'RUNNING'
                  ? 'Running'
                  : runState === 'PAUSED'
                    ? 'Paused'
                    : 'Idle'
              }
              detail={`Step ${marketState.step} · ${marketState.timestamp}`}
            />
            {marketState.activeToxicBurst && (
              <>
                <span className="text-slate-700" aria-hidden="true">
                  ·
                </span>
                <StatusIndicator tone="negative" label="Toxic Flow Burst Active" />
              </>
            )}
          </div>

          {/* Primary playback controls */}
          <div className="flex flex-wrap items-center gap-2">
            {runState === 'IDLE' && (
              <button
                type="button"
                onClick={onStart}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Start Simulation</span>
              </button>
            )}

            {runState === 'RUNNING' && (
              <button
                type="button"
                onClick={onPause}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Pause className="h-3.5 w-3.5" />
                <span>Pause</span>
              </button>
            )}

            {runState === 'PAUSED' && (
              <button
                type="button"
                onClick={onResume}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Resume</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onStep(1)}
              disabled={busy || runState === 'RUNNING'}
              title="Advance exactly 1 deterministic tick"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-[#121A2C] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <StepForward className="h-3.5 w-3.5" />
              <span>Step +1</span>
            </button>

            <button
              type="button"
              onClick={() => onStep(10)}
              disabled={busy || runState === 'RUNNING'}
              title="Advance 10 deterministic ticks"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-[#121A2C] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <FastForward className="h-3.5 w-3.5" />
              <span>Step +10</span>
            </button>

            <button
              type="button"
              onClick={() => onReset()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-transparent px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {/* Scenario selector + Speed + Seed reproducibility */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-end">
          <div className="lg:col-span-6 space-y-1.5">
            <span className="block text-xs font-medium text-slate-400">Market Scenario Regime</span>
            <div className="flex flex-wrap gap-1.5">
              {marketState.scenarios.map((sc) => {
                const selected = sc.id === marketState.config.scenario;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => onChangeScenario(sc.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap border ${
                      selected
                        ? sc.id === 'TOXIC_FLOW'
                          ? 'bg-red-500/15 text-red-300 border-red-500/40'
                          : 'bg-blue-500/15 text-blue-300 border-blue-500/40'
                        : 'bg-[#070B14] text-slate-400 border-slate-800 hover:text-slate-200 hover:border-slate-700'
                    }`}
                  >
                    {sc.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-3 space-y-1.5">
            <label className="block text-xs font-medium text-slate-400" htmlFor="sim-speed">
              Tick Interval Speed
            </label>
            <select
              id="sim-speed"
              value={marketState.config.speedMs}
              onChange={(e) => onChangeSpeed(Number(e.target.value))}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            >
              {SPEED_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-3 space-y-1.5">
            <label className="block text-xs font-medium text-slate-400" htmlFor="sim-seed">
              Deterministic Seed
            </label>
            <div className="flex gap-1.5">
              <input
                id="sim-seed"
                type="number"
                min={1}
                max={2147483647}
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-xs text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleApplySeedReset}
                disabled={busy}
                className="rounded-md border border-slate-700/80 bg-[#121A2C] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Apply
              </button>
            </div>
          </div>
        </div>

        {activeScenario && (
          <p className="text-xs text-slate-400 pt-1">
            <span className="font-medium text-slate-200">{activeScenario.name}:</span>{' '}
            {activeScenario.description}
          </p>
        )}
      </section>

      {marketState.activeToxicBurst && (
        <AlertBanner
          severity="critical"
          title="Adverse / Toxic Order-Flow Burst In Progress"
          meta={activeScenario?.name}
          message="Informed directional market orders are aggressively sweeping resting liquidity ahead of reference-price shifts."
        />
      )}

      {/* Live Market & Analysis KPIs */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <MetricCard
          label="Mid / Fair Price"
          value={`$${analysisState.latest.fairPrice.toFixed(3)}`}
          sublabel={`Mid $${marketState.orderBook.midPrice.toFixed(2)} · Micro $${analysisState.latest.microPrice.toFixed(3)}`}
          accent="market"
        />
        <MetricCard
          label="Session Change"
          value={`${stats.priceChangePct >= 0 ? '+' : ''}${stats.priceChangePct.toFixed(2)}%`}
          sublabel={`Vol ${analysisState.latest.shortTermVolatilityBps.toFixed(1)} bps`}
          accent={stats.priceChangePct >= 0 ? 'positive' : 'negative'}
        />
        <MetricCard
          label="Best Bid"
          value={`$${bestBid.toFixed(2)}`}
          sublabel={`Size ${marketState.orderBook.bids[0]?.size ?? 0}`}
          accent="positive"
        />
        <MetricCard
          label="Best Ask"
          value={`$${bestAsk.toFixed(2)}`}
          sublabel={`Size ${marketState.orderBook.asks[0]?.size ?? 0}`}
          accent="negative"
        />
        <MetricCard
          label="Bid-Ask Spread"
          value={`$${marketState.orderBook.spread.toFixed(2)}`}
          sublabel={`${marketState.orderBook.spreadBps.toFixed(2)} bps`}
          accent="market"
        />
        <MetricCard
          label="Market Trades"
          value={String(stats.totalTrades)}
          sublabel={`Vol ${stats.totalVolume.toLocaleString()} · Inf ${stats.informedTradeCount}`}
          accent="default"
        />
      </section>

      {/* Live Price Movement Chart */}
      <MarketPriceChart
        data={chartSeries}
        height={265}
        title="Live Market Price & Estimated Fair Price"
        subtitle={`${activeScenario?.name ?? marketState.config.scenario} · Seed ${marketState.config.seed}`}
        fairSeriesLabel="Estimated Fair Price"
      />

      {/* Order Book Depth + Live Market Trades Tape */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12 items-start">
        <div className="xl:col-span-7">
          <OrderBookPanel
            orderBook={marketState.orderBook}
            maxLevels={10}
            title="Live L2 Limit Order Book"
          />
        </div>

        <div className="xl:col-span-5 rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/70">
            <div className="flex items-baseline gap-2">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                Market Trades Tape
              </h3>
              <span className="text-slate-700" aria-hidden="true">
                ·
              </span>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {stats.totalTrades} fills
              </span>
            </div>

            <div className="flex items-center gap-1 rounded-md bg-[#070B14] p-0.5 border border-slate-800/80">
              {(['ALL', 'BUY', 'SELL'] as const).map((side) => (
                <button
                  key={side}
                  type="button"
                  onClick={() => setSideFilter(side)}
                  className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    sideFilter === side
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {side === 'ALL' ? 'All' : side === 'BUY' ? 'Buy' : 'Sell'}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-2 max-h-[410px] overflow-y-auto">
            <DataTable
              columns={tradeColumns}
              rows={filteredTrades.slice(0, 30)}
              rowKey={(r) => r.id}
              compact
              emptyMessage="Start or step the simulator to generate incoming market orders."
            />
          </div>
        </div>
      </section>
    </div>
  );
}
