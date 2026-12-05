import { useEffect, useState } from 'react';
import { Pause, Play, RotateCcw, SlidersHorizontal, StepForward } from 'lucide-react';
import type {
  ExecutionRiskState,
  MarketSimulatorState,
  NavSectionId,
  QuoteStatusLabel,
  StrategyMode,
  StrategyParameters,
  TradingAgentState,
} from '../engine/types.ts';
import { MetricCard } from '../components/MetricCard.tsx';
import { StatusIndicator, type IndicatorTone } from '../components/StatusIndicator.tsx';
import {
  StrategyEquityComparisonChart,
  StrategyInventoryComparisonChart,
} from '../components/StrategyComparisonCharts.tsx';

interface TradingStrategyPageProps {
  strategyState: TradingAgentState;
  marketState: MarketSimulatorState;
  riskState: ExecutionRiskState;
  busy: boolean;
  onSetMode: (mode: StrategyMode) => Promise<void>;
  onUpdateConfig: (params: StrategyParameters) => Promise<void>;
  onToggleQuoting: (enabled: boolean) => Promise<void>;
  onResetAgent: () => Promise<void>;
  onStartMarket: () => void;
  onPauseMarket: () => void;
  onStepMarket: (count: number) => void;
  onNavigate: (section: NavSectionId) => void;
}

function formatSignedCurrency(val: number): string {
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}$${Math.abs(val).toFixed(2)}`;
}

function quoteStatusMeta(status: QuoteStatusLabel): { label: string; tone: IndicatorTone } {
  switch (status) {
    case 'ACTIVE_TWO_SIDED':
      return { label: 'Two-Sided Active', tone: 'positive' };
    case 'ONE_SIDED_MAX_LONG':
      return { label: 'One-Sided (Max Long)', tone: 'warning' };
    case 'ONE_SIDED_MAX_SHORT':
      return { label: 'One-Sided (Max Short)', tone: 'warning' };
    case 'PAUSED_STANDBY':
      return { label: 'Paused / Standby', tone: 'neutral' };
    case 'RISK_HALTED':
      return { label: 'Risk Halted', tone: 'negative' };
  }
}

export function TradingStrategyPage({
  strategyState,
  marketState,
  riskState,
  busy,
  onSetMode,
  onUpdateConfig,
  onToggleQuoting,
  onResetAgent,
  onStartMarket,
  onPauseMarket,
  onStepMarket,
  onNavigate,
}: TradingStrategyPageProps) {
  const [draft, setDraft] = useState<StrategyParameters>(strategyState.config);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(strategyState.config);
  }, [strategyState.config]);

  const { latestDecision: dec, agent, baseline, config } = strategyState;
  const statusInfo = quoteStatusMeta(dec.quoteStatus);

  const inventoryCap =
    agent.position >= 0 ? config.maxLongInventory : config.maxShortInventory;
  const invUtilPct = inventoryCap > 0 ? (Math.abs(agent.position) / inventoryCap) * 100 : 0;

  const totalQuoteCycles = agent.quoteRefreshes + agent.quoteRefreshSkips;
  const skipRatioPct =
    totalQuoteCycles > 0 ? (agent.quoteRefreshSkips / totalQuoteCycles) * 100 : 0;

  const pnlEdge = agent.totalNetPnl - baseline.totalNetPnl;

  const handleFieldChange = (field: keyof StrategyParameters, raw: string) => {
    const parsed = Number(raw);
    if (Number.isNaN(parsed)) return;
    setDraft((prev) => ({ ...prev, [field]: parsed }));
  };

  const handleSaveParameters = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);
    try {
      await onUpdateConfig(draft);
      setSaveMessage('Strategy parameters validated and applied to live quoting engine.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to update strategy parameters.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Control Strip */}
      <section className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <StatusIndicator
              tone={statusInfo.tone}
              label={statusInfo.label}
              detail={`${strategyState.symbol} · Mode: ${config.mode} · Step ${strategyState.step}`}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Strategy Mode Selector */}
            <div className="flex items-center rounded-md border border-slate-800/90 bg-[#070B14] p-0.5">
              {strategyState.presets.map((preset) => {
                const active = config.mode === preset.mode;
                return (
                  <button
                    key={preset.mode}
                    type="button"
                    disabled={busy}
                    onClick={() => void onSetMode(preset.mode)}
                    className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-blue-500/20 text-blue-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {preset.name}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => void onToggleQuoting(!strategyState.quotingEnabled)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                strategyState.quotingEnabled
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
              }`}
            >
              {strategyState.quotingEnabled ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  Pause Quoting
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  Enable Quoting
                </>
              )}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => void onResetAgent()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 hover:border-slate-600 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Agent
            </button>

            <span className="hidden sm:inline-block h-5 w-px bg-slate-800" aria-hidden="true" />

            {marketState.runState === 'RUNNING' ? (
              <button
                type="button"
                disabled={busy}
                onClick={onPauseMarket}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <Pause className="h-3.5 w-3.5" />
                Pause Market
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={onStartMarket}
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/40 bg-blue-500/15 px-3 py-1.5 text-xs font-medium text-blue-300 hover:bg-blue-500/25 transition-colors whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" />
                Run Market
              </button>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => onStepMarket(10)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 hover:border-slate-600 transition-colors whitespace-nowrap"
            >
              <StepForward className="h-3.5 w-3.5" />
              Step +10
            </button>
          </div>
        </div>

        {/* Mode Preset Descriptions */}
        <div className="mt-4 pt-3 border-t border-slate-800/70 grid grid-cols-1 gap-3 md:grid-cols-3 text-xs">
          {strategyState.presets.map((preset) => {
            const isActive = preset.mode === config.mode;
            return (
              <div
                key={preset.mode}
                className={`rounded-md border px-3 py-2.5 transition-colors ${
                  isActive
                    ? 'border-blue-500/40 bg-blue-500/5'
                    : 'border-slate-800/70 bg-[#070B14]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`font-medium ${isActive ? 'text-blue-300' : 'text-slate-200'}`}>
                    {preset.name}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                    Base {preset.parameters.baseHalfSpreadBps} bps · Cap ±
                    {preset.parameters.maxLongInventory}
                  </span>
                </div>
                <p className="mt-1 text-slate-400 leading-relaxed">{preset.description}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* 10 Required Live Strategy & Quoting Readouts */}
      <section aria-label="Live market-making quote telemetry">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <MetricCard
            label="Estimated Fair Price"
            value={`$${dec.fairPrice.toFixed(4)}`}
            sublabel="Phase 3 FairPriceEstimator"
            accent="market"
          />
          <MetricCard
            label="Reservation Price"
            value={`$${dec.reservationPrice.toFixed(4)}`}
            sublabel={`Skew ${dec.inventorySkewOffset >= 0 ? '-' : '+'}$${Math.abs(dec.inventorySkewOffset).toFixed(4)}`}
            accent="market"
          />
          <MetricCard
            label="Current Bid"
            value={dec.bidPrice !== null ? `$${dec.bidPrice.toFixed(2)}` : 'DISABLED'}
            sublabel={dec.bidEnabled ? `Tick-floored · Active` : 'Max long limit or paused'}
            accent={dec.bidPrice !== null ? 'positive' : 'warning'}
          />
          <MetricCard
            label="Current Ask"
            value={dec.askPrice !== null ? `$${dec.askPrice.toFixed(2)}` : 'DISABLED'}
            sublabel={dec.askEnabled ? `Tick-ceiled · Active` : 'Max short limit or paused'}
            accent={dec.askPrice !== null ? 'negative' : 'warning'}
          />
          <MetricCard
            label="Quoted Spread"
            value={
              dec.quotedSpread !== null ? `$${dec.quotedSpread.toFixed(2)}` : 'ONE-SIDED / OFF'
            }
            sublabel={
              dec.quotedSpreadBps !== null
                ? `${dec.quotedSpreadBps.toFixed(2)} bps (Half ${dec.halfSpreadBps.toFixed(1)} bps)`
                : `Half ${dec.halfSpreadBps.toFixed(1)} bps`
            }
            accent="market"
          />
          <MetricCard
            label="Bid Quantity"
            value={String(dec.bidSize)}
            sublabel={`Inv ×${dec.sizingFactors.bidInventoryFactor.toFixed(2)} · Cap ${dec.sizingFactors.liquidityCapBid}`}
            accent={dec.bidSize > 0 ? 'positive' : 'default'}
          />
          <MetricCard
            label="Ask Quantity"
            value={String(dec.askSize)}
            sublabel={`Inv ×${dec.sizingFactors.askInventoryFactor.toFixed(2)} · Cap ${dec.sizingFactors.liquidityCapAsk}`}
            accent={dec.askSize > 0 ? 'negative' : 'default'}
          />
          <MetricCard
            label="Current Inventory"
            value={`${agent.position >= 0 ? '+' : ''}${agent.position}`}
            sublabel={`+${config.maxLongInventory} / -${config.maxShortInventory} (${invUtilPct.toFixed(0)}% util)`}
            accent={invUtilPct >= 80 ? 'warning' : 'market'}
          />
          <MetricCard
            label="Strategy Mode"
            value={config.mode}
            sublabel={`Scenario: ${marketState.config.scenario}`}
            accent="default"
          />
          <MetricCard
            label="Quote Status"
            value={statusInfo.label}
            statusSlot={
              <StatusIndicator
                tone={statusInfo.tone}
                label={dec.refreshed ? 'Refreshed' : 'Held (Hysteresis)'}
                detail={`${skipRatioPct.toFixed(0)}% cancels avoided`}
              />
            }
          />
        </div>
      </section>

      {/* Quote Formulation, Spread Attribution & Refresh Hysteresis */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-6 rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-4">
          <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-slate-800/70">
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Pricing &amp; Dynamic Spread Decomposition
            </h2>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              Half-Spread = ${dec.halfSpread.toFixed(4)} ({dec.halfSpreadBps.toFixed(2)} bps)
            </span>
          </div>

          <div className="rounded-md border border-slate-800/80 bg-[#070B14] px-3.5 py-2.5 font-mono text-xs text-slate-300 space-y-1">
            <div>
              Reservation = Fair ({dec.fairPrice.toFixed(4)}) − [q ({agent.position}) × k (
              {dec.inventorySkewPerUnit.toFixed(6)})] ={' '}
              <span className="text-blue-400">{dec.reservationPrice.toFixed(4)}</span>
            </div>
            <div>
              Half-Spread = Base ({dec.baseHalfSpread.toFixed(4)}) + Vol (
              {dec.volatilityAdjustment.toFixed(4)}) + Tox ({dec.toxicityAdjustment.toFixed(4)})
            </div>
          </div>

          <dl className="divide-y divide-slate-800/60 text-xs">
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Base Half-Spread</dt>
              <dd className="font-mono text-slate-200 tabular-nums">
                ${dec.baseHalfSpread.toFixed(4)} ({config.baseHalfSpreadBps.toFixed(1)} bps)
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Volatility Spread Adjustment</dt>
              <dd className="font-mono text-blue-400 tabular-nums">
                +${dec.volatilityAdjustment.toFixed(4)} (×{config.volatilitySpreadMultiplier.toFixed(2)})
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">
                Toxicity Spread Adjustment (Score {dec.toxicityScore.toFixed(2)})
              </dt>
              <dd className="font-mono text-amber-400 tabular-nums">
                +${dec.toxicityAdjustment.toFixed(4)} (Max +{config.toxicitySpreadBps.toFixed(1)} bps)
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Spread Bounds</dt>
              <dd className="font-mono text-slate-300 tabular-nums">
                [{config.minHalfSpreadBps.toFixed(1)}, {config.maxHalfSpreadBps.toFixed(1)}] bps
              </dd>
            </div>
          </dl>
        </div>

        <div className="xl:col-span-6 rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-4">
          <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-slate-800/70">
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Dynamic Sizing &amp; Quote Refresh Discipline
            </h2>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              Refreshes {agent.quoteRefreshes} · Skips {agent.quoteRefreshSkips}
            </span>
          </div>

          <dl className="divide-y divide-slate-800/60 text-xs">
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Bid / Ask Inventory Scaling</dt>
              <dd className="font-mono text-slate-200 tabular-nums">
                Bid ×{dec.sizingFactors.bidInventoryFactor.toFixed(2)} · Ask ×
                {dec.sizingFactors.askInventoryFactor.toFixed(2)}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Volatility Size Scaling</dt>
              <dd className="font-mono text-blue-400 tabular-nums">
                ×{dec.sizingFactors.volatilityFactor.toFixed(2)}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Risk Status Scaling ({strategyState.riskStatus})</dt>
              <dd className="font-mono text-slate-200 tabular-nums">
                ×{dec.sizingFactors.riskFactor.toFixed(2)}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Top-3 Book Liquidity Caps</dt>
              <dd className="font-mono text-slate-200 tabular-nums">
                Bid ≤ {dec.sizingFactors.liquidityCapBid} · Ask ≤ {dec.sizingFactors.liquidityCapAsk}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Refresh Hysteresis Threshold</dt>
              <dd className="font-mono text-slate-200 tabular-nums">
                ≥ {config.quoteRefreshThresholdTicks} ticks · {skipRatioPct.toFixed(1)}% churn saved
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Last Refresh Decision</dt>
              <dd className="font-mono text-slate-300 text-right truncate max-w-[300px]">
                {dec.refreshReason}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Active Risk & Adverse-Selection Adjustments */}
      <section className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/70">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Current Risk &amp; Adverse-Selection Adjustments
            </h2>
            <p className="text-xs text-slate-400">
              Real-time protective overlays applied by the Adverse Selection Detector and Hard Risk Engine before quotes enter the book.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('risk-management')}
            className="text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors whitespace-nowrap"
          >
            Configure Risk Limits
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 text-xs font-mono tabular-nums">
          <div>
            <div className="font-sans text-slate-400">Toxicity Regime</div>
            <div
              className={`mt-1 font-semibold ${
                riskState.adverseSelection.regime === 'NORMAL'
                  ? 'text-emerald-400'
                  : riskState.adverseSelection.regime === 'ELEVATED'
                    ? 'text-amber-400'
                    : 'text-red-400'
              }`}
            >
              {riskState.adverseSelection.regime} ({(riskState.adverseSelection.toxicityScore * 100).toFixed(0)}%)
            </div>
          </div>
          <div>
            <div className="font-sans text-slate-400">Spread Multiplier</div>
            <div className="mt-1 text-blue-400">
              ×{riskState.directive.spreadMultiplier.toFixed(2)}
            </div>
          </div>
          <div>
            <div className="font-sans text-slate-400">Size Multiplier</div>
            <div className="mt-1 text-slate-200">
              ×{riskState.directive.sizeMultiplier.toFixed(2)}
            </div>
          </div>
          <div>
            <div className="font-sans text-slate-400">Suppressed Side</div>
            <div
              className={`mt-1 ${
                riskState.directive.suppressBid || riskState.directive.suppressAsk
                  ? 'text-amber-400'
                  : 'text-slate-400'
              }`}
            >
              {riskState.directive.suppressBid && riskState.directive.suppressAsk
                ? 'BOTH SIDES'
                : riskState.directive.suppressBid
                  ? 'BID SUPPRESSED'
                  : riskState.directive.suppressAsk
                    ? 'ASK SUPPRESSED'
                    : 'None (Two-Sided)'}
            </div>
          </div>
          <div>
            <div className="font-sans text-slate-400">Hard Halt State</div>
            <div
              className={`mt-1 ${
                riskState.tradingHalt.halted ? 'text-red-400 font-semibold' : 'text-emerald-400'
              }`}
            >
              {riskState.tradingHalt.halted ? riskState.tradingHalt.reasonCode : 'CLEAR'}
            </div>
          </div>
          <div>
            <div className="font-sans text-slate-400">Max Order / Spread Cap</div>
            <div className="mt-1 text-slate-200">
              {riskState.riskControls.maxOrderQuantity} u · {riskState.riskControls.maxPermittedSpreadBps} bps
            </div>
          </div>
        </div>

        {riskState.directive.activeMeasures.length > 0 && (
          <div className="pt-2 border-t border-slate-800/70 text-xs text-slate-400">
            <span className="text-slate-300 font-medium">Active overlays: </span>
            {riskState.directive.activeMeasures.join(' · ')}
          </div>
        )}
      </section>

      {/* Strategy Comparison View: YubiMM Adaptive vs. Fixed-Spread Baseline */}
      <section className="space-y-4">
        <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-800/70">
            <div className="flex flex-wrap items-baseline gap-2">
              <h2 className="font-display text-sm font-semibold text-slate-100">
                Strategy Comparison: YubiMM Adaptive Agent vs. Fixed-Spread Baseline
              </h2>
              <span className="text-slate-700" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-slate-500">
                Parallel execution on identical order flow (Baseline ±
                {config.fixedBaselineHalfSpreadBps} bps, {config.fixedBaselineQuoteSize} qty)
              </span>
            </div>
            <span
              className={`font-mono text-xs font-medium tabular-nums ${
                pnlEdge >= 0 ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              Adaptive Net P&amp;L Edge: {formatSignedCurrency(pnlEdge)}
            </span>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-4 font-medium">Metric</th>
                  <th className="py-2 px-4 text-right font-medium text-emerald-400">
                    YubiMM Adaptive ({config.mode})
                  </th>
                  <th className="py-2 px-4 text-right font-medium text-amber-400">
                    Fixed-Spread Baseline
                  </th>
                  <th className="py-2 pl-4 text-right font-medium">Delta (Adaptive − Base)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                <tr>
                  <td className="py-2.5 pr-4 font-sans text-slate-300">Total Net P&amp;L</td>
                  <td
                    className={`py-2.5 px-4 text-right font-semibold ${
                      agent.totalNetPnl >= 0 ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {formatSignedCurrency(agent.totalNetPnl)}
                  </td>
                  <td
                    className={`py-2.5 px-4 text-right ${
                      baseline.totalNetPnl >= 0 ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {formatSignedCurrency(baseline.totalNetPnl)}
                  </td>
                  <td
                    className={`py-2.5 pl-4 text-right font-medium ${
                      pnlEdge >= 0 ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {formatSignedCurrency(pnlEdge)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-sans text-slate-300">Realized P&amp;L</td>
                  <td className="py-2.5 px-4 text-right text-slate-200">
                    {formatSignedCurrency(agent.realizedPnl)}
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-300">
                    {formatSignedCurrency(baseline.realizedPnl)}
                  </td>
                  <td className="py-2.5 pl-4 text-right text-slate-400">
                    {formatSignedCurrency(agent.realizedPnl - baseline.realizedPnl)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-sans text-slate-300">Unrealized P&amp;L</td>
                  <td className="py-2.5 px-4 text-right text-slate-200">
                    {formatSignedCurrency(agent.unrealizedPnl)}
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-300">
                    {formatSignedCurrency(baseline.unrealizedPnl)}
                  </td>
                  <td className="py-2.5 pl-4 text-right text-slate-400">
                    {formatSignedCurrency(agent.unrealizedPnl - baseline.unrealizedPnl)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-sans text-slate-300">Current Inventory</td>
                  <td className="py-2.5 px-4 text-right text-blue-400">
                    {agent.position >= 0 ? '+' : ''}
                    {agent.position}
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-300">
                    {baseline.position >= 0 ? '+' : ''}
                    {baseline.position}
                  </td>
                  <td className="py-2.5 pl-4 text-right text-slate-400">
                    {Math.abs(agent.position) <= Math.abs(baseline.position)
                      ? 'Lower Abs Exposure'
                      : 'Higher Abs Exposure'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-sans text-slate-300">Peak |Inventory|</td>
                  <td className="py-2.5 px-4 text-right text-slate-200">
                    {agent.peakAbsInventory}
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-300">
                    {baseline.peakAbsInventory}
                  </td>
                  <td
                    className={`py-2.5 pl-4 text-right ${
                      agent.peakAbsInventory <= baseline.peakAbsInventory
                        ? 'text-emerald-400'
                        : 'text-amber-400'
                    }`}
                  >
                    {agent.peakAbsInventory - baseline.peakAbsInventory}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-sans text-slate-300">Max Drawdown</td>
                  <td className="py-2.5 px-4 text-right text-red-400">
                    -${agent.maxDrawdown.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-4 text-right text-red-400">
                    -${baseline.maxDrawdown.toFixed(2)}
                  </td>
                  <td
                    className={`py-2.5 pl-4 text-right ${
                      agent.maxDrawdown <= baseline.maxDrawdown
                        ? 'text-emerald-400'
                        : 'text-red-400'
                    }`}
                  >
                    {agent.maxDrawdown <= baseline.maxDrawdown ? 'Lower DD' : 'Higher DD'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-sans text-slate-300">
                    Executed Fills / Informed Flow %
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-200">
                    {agent.executedTradesCount} ({agent.informedFillPct.toFixed(1)}%)
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-300">
                    {baseline.executedTradesCount} ({baseline.informedFillPct.toFixed(1)}%)
                  </td>
                  <td className="py-2.5 pl-4 text-right text-slate-400">
                    {(agent.informedFillPct - baseline.informedFillPct).toFixed(1)}% pts
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-sans text-slate-300">Avg Quoted Spread</td>
                  <td className="py-2.5 px-4 text-right text-blue-400">
                    {agent.avgQuotedSpreadBps.toFixed(2)} bps
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-300">
                    {baseline.avgQuotedSpreadBps.toFixed(2)} bps
                  </td>
                  <td className="py-2.5 pl-4 text-right text-slate-400">
                    {(agent.avgQuotedSpreadBps - baseline.avgQuotedSpreadBps).toFixed(2)} bps
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-sans text-slate-300">
                    Quote Refreshes / Skips
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-200">
                    {agent.quoteRefreshes} / {agent.quoteRefreshSkips}
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-300">
                    {baseline.quoteRefreshes} / {baseline.quoteRefreshSkips}
                  </td>
                  <td className="py-2.5 pl-4 text-right text-emerald-400">
                    {agent.quoteRefreshSkips} cancels avoided
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <StrategyEquityComparisonChart data={strategyState.comparisonSeries} />
          <StrategyInventoryComparisonChart
            data={strategyState.comparisonSeries}
            maxLongLimit={config.maxLongInventory}
            maxShortLimit={config.maxShortInventory}
          />
        </div>
      </section>

      {/* Parameter Editor */}
      <section className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-800/70">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-blue-400" />
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Quantitative Quoting Parameters
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('live-simulator')}
            className="text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors"
          >
            Switch Market Scenario in Live Simulator
          </button>
        </div>

        <form onSubmit={handleSaveParameters} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400">Base Half-Spread (bps)</span>
              <input
                type="number"
                step="0.5"
                min={0.5}
                max={200}
                value={draft.baseHalfSpreadBps}
                onChange={(e) => handleFieldChange('baseHalfSpreadBps', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Min / Max Half-Spread (bps)</span>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.5"
                  min={0.5}
                  max={100}
                  value={draft.minHalfSpreadBps}
                  onChange={(e) => handleFieldChange('minHalfSpreadBps', e.target.value)}
                  className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                />
                <input
                  type="number"
                  step="1"
                  min={1}
                  max={400}
                  value={draft.maxHalfSpreadBps}
                  onChange={(e) => handleFieldChange('maxHalfSpreadBps', e.target.value)}
                  className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Inventory Skew (bps / unit)</span>
              <input
                type="number"
                step="0.005"
                min={0}
                max={5}
                value={draft.inventorySkewBpsPerUnit}
                onChange={(e) => handleFieldChange('inventorySkewBpsPerUnit', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Volatility Multiplier</span>
              <input
                type="number"
                step="0.1"
                min={0}
                max={10}
                value={draft.volatilitySpreadMultiplier}
                onChange={(e) => handleFieldChange('volatilitySpreadMultiplier', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Max Toxicity Spread (+bps)</span>
              <input
                type="number"
                step="1"
                min={0}
                max={200}
                value={draft.toxicitySpreadBps}
                onChange={(e) => handleFieldChange('toxicitySpreadBps', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Base Quote Size (units)</span>
              <input
                type="number"
                step="1"
                min={1}
                max={1000}
                value={draft.baseQuoteSize}
                onChange={(e) => handleFieldChange('baseQuoteSize', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Max Long / Short Limits</span>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="10"
                  min={10}
                  max={50000}
                  value={draft.maxLongInventory}
                  onChange={(e) => handleFieldChange('maxLongInventory', e.target.value)}
                  className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                />
                <input
                  type="number"
                  step="10"
                  min={10}
                  max={50000}
                  value={draft.maxShortInventory}
                  onChange={(e) => handleFieldChange('maxShortInventory', e.target.value)}
                  className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Refresh Hysteresis (ticks)</span>
              <input
                type="number"
                step="1"
                min={0}
                max={50}
                value={draft.quoteRefreshThresholdTicks}
                onChange={(e) => handleFieldChange('quoteRefreshThresholdTicks', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/70">
            <div className="text-xs">
              {saveMessage && <span className="text-emerald-400">{saveMessage}</span>}
              {saveError && <span className="text-red-400">{saveError}</span>}
            </div>
            <button
              type="submit"
              disabled={saving || busy}
              className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 transition-colors"
            >
              {saving ? 'Applying...' : 'Apply Strategy Parameters'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
