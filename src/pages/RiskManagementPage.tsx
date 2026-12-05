import { useEffect, useState } from 'react';
import {
  Ban,
  BookOpenCheck,
  OctagonPause,
  Pause,
  Play,
  PlayCircle,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  StepForward,
} from 'lucide-react';
import type {
  AdverseSelectionConfig,
  ExecutionRiskState,
  MarketScenarioId,
  MarketSimulatorState,
  OrderFillEvent,
  RiskAlert,
  RiskControlsConfig,
  SimulatedOrder,
  ToxicityRiskRegime,
} from '../engine/types.ts';
import { RiskAlertList } from '../components/AlertBanner.tsx';
import { DataTable, type DataTableColumn } from '../components/DataTable.tsx';
import { MetricCard } from '../components/MetricCard.tsx';
import { StatusIndicator, type IndicatorTone } from '../components/StatusIndicator.tsx';
import { ToxicityChart } from '../components/ToxicityChart.tsx';

interface RiskManagementPageProps {
  riskState: ExecutionRiskState;
  marketState: MarketSimulatorState;
  alerts: RiskAlert[];
  busy: boolean;
  onAcknowledgeAlert: (id: string) => void;
  onUpdateRiskConfig: (config: AdverseSelectionConfig) => Promise<void>;
  onResetRiskConfig: () => Promise<void>;
  onUpdateRiskControls: (controls: RiskControlsConfig) => Promise<void>;
  onResetRiskControls: () => Promise<void>;
  onPauseTrading: () => Promise<void>;
  onResumeTrading: () => Promise<void>;
  onResetCircuitBreaker: () => Promise<void>;
  onCancelAllOrders: () => Promise<void>;
  onStartMarket: () => void;
  onPauseMarket: () => void;
  onStepMarket: (count: number) => void;
  onSwitchScenario: (scenario: MarketScenarioId) => void;
}

function regimeTone(regime: ToxicityRiskRegime): IndicatorTone {
  switch (regime) {
    case 'NORMAL':
      return 'positive';
    case 'ELEVATED':
      return 'warning';
    case 'HIGH':
    case 'CRITICAL':
      return 'negative';
  }
}

function orderStatusColor(status: SimulatedOrder['status']): string {
  switch (status) {
    case 'ACTIVE':
    case 'NEW':
      return 'text-blue-400';
    case 'PARTIALLY_FILLED':
      return 'text-amber-400';
    case 'FILLED':
      return 'text-emerald-400';
    case 'CANCELLED':
      return 'text-red-400';
    case 'REPLACED':
      return 'text-slate-400';
  }
}

function formatSignedUsd(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}$${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatUsd(value: number): string {
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function utilizationAccent(pct: number): 'positive' | 'warning' | 'negative' {
  if (pct >= 85) return 'negative';
  if (pct >= 60) return 'warning';
  return 'positive';
}

export function RiskManagementPage({
  riskState,
  marketState,
  alerts,
  busy,
  onAcknowledgeAlert,
  onUpdateRiskConfig,
  onResetRiskConfig,
  onUpdateRiskControls,
  onResetRiskControls,
  onPauseTrading,
  onResumeTrading,
  onResetCircuitBreaker,
  onCancelAllOrders,
  onStartMarket,
  onPauseMarket,
  onStepMarket,
  onSwitchScenario,
}: RiskManagementPageProps) {
  const [orderTab, setOrderTab] = useState<'active' | 'fills' | 'cancelled' | 'history'>('active');
  const [draft, setDraft] = useState<AdverseSelectionConfig>(riskState.config);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [controlsDraft, setControlsDraft] = useState<RiskControlsConfig>(riskState.riskControls);
  const [savingControls, setSavingControls] = useState(false);
  const [controlsMessage, setControlsMessage] = useState<string | null>(null);
  const [controlsError, setControlsError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(riskState.config);
  }, [riskState.config]);

  useEffect(() => {
    setControlsDraft(riskState.riskControls);
  }, [riskState.riskControls]);

  const {
    adverseSelection: adv,
    directive,
    circuitBreaker,
    executionSummary: exec,
    riskControls,
    tradingHalt,
    accounting,
    utilization,
  } = riskState;

  const orderColumns: DataTableColumn<SimulatedOrder>[] = [
    {
      key: 'orderId',
      header: 'Order ID',
      render: (r) => <span className="font-mono text-slate-200">{r.orderId}</span>,
    },
    {
      key: 'side',
      header: 'Side',
      render: (r) => (
        <span className={`font-mono font-medium ${r.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'}`}>
          {r.side}
        </span>
      ),
    },
    {
      key: 'price',
      header: 'Limit Price',
      align: 'right',
      render: (r) => <span className="text-slate-100">${r.price.toFixed(2)}</span>,
    },
    {
      key: 'quantity',
      header: 'Qty',
      align: 'right',
      render: (r) => <span className="text-slate-300">{r.quantity}</span>,
    },
    {
      key: 'filledQuantity',
      header: 'Filled',
      align: 'right',
      render: (r) => <span className="text-emerald-400">{r.filledQuantity}</span>,
    },
    {
      key: 'remainingQuantity',
      header: 'Remaining',
      align: 'right',
      render: (r) => <span className="text-slate-300">{r.remainingQuantity}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <span className={`font-mono text-xs ${orderStatusColor(r.status)}`}>{r.status}</span>
      ),
    },
    {
      key: 'createdAt',
      header: 'Created',
      render: (r) => <span className="font-mono text-slate-400 tabular-nums">{r.createdAt.slice(0, 8)}</span>,
    },
    {
      key: 'reason',
      header: 'Lifecycle Detail',
      render: (r) => (
        <span className="text-xs text-slate-400">
          {r.replacedByOrderId
            ? `Replaced by ${r.replacedByOrderId}`
            : r.cancelReason ?? (r.averageFillPrice > 0 ? `Avg fill $${r.averageFillPrice.toFixed(2)}` : 'Resting')}
        </span>
      ),
    },
  ];

  const fillColumns: DataTableColumn<OrderFillEvent>[] = [
    {
      key: 'fillId',
      header: 'Fill ID',
      render: (r) => <span className="font-mono text-slate-200">{r.fillId}</span>,
    },
    {
      key: 'orderId',
      header: 'Order ID',
      render: (r) => <span className="font-mono text-slate-400">{r.orderId}</span>,
    },
    {
      key: 'timestamp',
      header: 'Time',
      render: (r) => <span className="font-mono text-slate-400 tabular-nums">{r.timestamp}</span>,
    },
    {
      key: 'side',
      header: 'Side',
      render: (r) => (
        <span className={`font-mono font-medium ${r.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'}`}>
          {r.side}
        </span>
      ),
    },
    {
      key: 'price',
      header: 'Exec Price',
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
      key: 'fee',
      header: 'Fee',
      align: 'right',
      render: (r) => (
        <span className="text-slate-400">${(r.fee ?? 0).toFixed(4)}</span>
      ),
    },
    {
      key: 'cashDelta',
      header: 'Cash Flow',
      align: 'right',
      render: (r) => (
        <span className={r.cashDelta >= 0 ? 'text-emerald-400' : 'text-slate-300'}>
          {r.cashDelta >= 0 ? '+' : '-'}${Math.abs(r.cashDelta).toFixed(2)}
        </span>
      ),
    },
    {
      key: 'markoutBps',
      header: 'Post-Fill Markout',
      align: 'right',
      render: (r) =>
        r.markoutBps === null ? (
          <span className="text-slate-500">Pending</span>
        ) : (
          <span className={r.markoutBps >= 0 ? 'text-emerald-400' : 'text-red-400'}>
            {r.markoutBps >= 0 ? '+' : ''}
            {r.markoutBps.toFixed(2)} bps
          </span>
        ),
    },
    {
      key: 'flowType',
      header: 'Flow',
      render: (r) => (
        <span className={r.flowType === 'INFORMED' ? 'text-red-400' : 'text-slate-400'}>
          {r.flowType}
        </span>
      ),
    },
  ];

  const handleNumberChange = (field: keyof AdverseSelectionConfig, raw: string) => {
    const val = Number(raw);
    if (Number.isNaN(val)) return;
    setDraft((prev) => ({ ...prev, [field]: val }));
  };

  const handleControlNumberChange = (field: keyof RiskControlsConfig, raw: string) => {
    const val = Number(raw);
    if (Number.isNaN(val)) return;
    setControlsDraft((prev) => ({ ...prev, [field]: val }));
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);
    try {
      await onUpdateRiskConfig(draft);
      setSaveMessage('Adverse selection detector & circuit breaker settings applied.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to update risk configuration.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRiskControls = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingControls(true);
    setControlsMessage(null);
    setControlsError(null);
    try {
      await onUpdateRiskControls(controlsDraft);
      setControlsMessage('Hard risk limits and accounting parameters applied.');
    } catch (err) {
      setControlsError(err instanceof Error ? err.message : 'Failed to update risk controls.');
    } finally {
      setSavingControls(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Trading Halt, Pause/Resume & Circuit Breaker Header Strip */}
      <section className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <StatusIndicator
              tone={
                tradingHalt.halted || circuitBreaker.tripped
                  ? 'negative'
                  : regimeTone(adv.regime)
              }
              label={
                tradingHalt.halted
                  ? `TRADING HALTED: ${tradingHalt.reasonCode.replace(/_/g, ' ')}`
                  : circuitBreaker.tripped
                    ? 'CIRCUIT BREAKER TRIPPED'
                    : `Risk Guard Active · ${adv.regime}`
              }
              detail={
                tradingHalt.halted
                  ? `${tradingHalt.reason ?? 'New order placement blocked'} · Halted step ${tradingHalt.haltedAtStep ?? riskState.step} · Rejected ${tradingHalt.rejectedOrdersCount}`
                  : circuitBreaker.tripped
                    ? `${circuitBreaker.reason} · Cooldown ${circuitBreaker.cooldownRemainingSteps} steps`
                    : `Toxicity ${adv.toxicityScore.toFixed(2)} · Scenario ${marketState.config.scenario} · Step ${riskState.step}`
              }
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {tradingHalt.halted ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onResumeTrading()}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 transition-colors whitespace-nowrap"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                Resume Trading
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onPauseTrading()}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20 transition-colors whitespace-nowrap"
              >
                <OctagonPause className="h-3.5 w-3.5" />
                Pause Trading
              </button>
            )}

            {circuitBreaker.tripped && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onResetCircuitBreaker()}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 transition-colors whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Breaker
              </button>
            )}

            <button
              type="button"
              disabled={busy || riskState.activeOrders.length === 0}
              onClick={() => void onCancelAllOrders()}
              className="inline-flex items-center gap-1.5 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <Ban className="h-3.5 w-3.5" />
              Cancel All ({riskState.activeOrders.length})
            </button>

            <span className="hidden sm:inline-block h-5 w-px bg-slate-800" aria-hidden="true" />

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                onSwitchScenario(
                  marketState.config.scenario === 'TOXIC_FLOW' ? 'NORMAL' : 'TOXIC_FLOW'
                )
              }
              className="rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 transition-colors whitespace-nowrap"
            >
              {marketState.config.scenario === 'TOXIC_FLOW'
                ? 'Switch to Normal Market'
                : 'Stress Test: Toxic Flow'}
            </button>

            {marketState.runState === 'RUNNING' ? (
              <button
                type="button"
                disabled={busy}
                onClick={onPauseMarket}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <Pause className="h-3.5 w-3.5" />
                Pause Sim
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={onStartMarket}
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/40 bg-blue-500/15 px-3 py-1.5 text-xs font-medium text-blue-300 hover:bg-blue-500/25 transition-colors whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" />
                Run Sim
              </button>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => onStepMarket(10)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 transition-colors whitespace-nowrap"
            >
              <StepForward className="h-3.5 w-3.5" />
              Step +10
            </button>
          </div>
        </div>

        {/* Detector Explanation & Active Protective Measures */}
        <div className="mt-4 pt-3 border-t border-slate-800/70 grid grid-cols-1 gap-4 lg:grid-cols-12 text-xs">
          <div className="lg:col-span-7">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">
              Adverse Selection &amp; Risk Assessment
            </div>
            <p className="mt-1 text-slate-200 leading-relaxed">{adv.explanation}</p>
          </div>
          <div className="lg:col-span-5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">
              Active Protective Measures
            </div>
            <div className="mt-1 font-mono text-slate-300">
              {tradingHalt.halted
                ? `HALTED (${tradingHalt.reasonCode}) · Zero active quotes permitted`
                : directive.activeMeasures.join(' · ')}
            </div>
          </div>
        </div>
      </section>

      {/* Phase 6: Risk Utilization, Exposure, Drawdown & Loss Limit Strip */}
      <section aria-label="Phase 6 risk utilization and exposure metrics">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <MetricCard
            label="Notional Exposure"
            value={formatUsd(accounting.inventoryExposureNotional)}
            sublabel={`${utilization.notionalExposureUtilizationPct.toFixed(1)}% of ${formatUsd(riskControls.maxNotionalExposure)} cap`}
            accent={utilizationAccent(utilization.notionalExposureUtilizationPct)}
          />
          <MetricCard
            label="Inventory Utilization"
            value={`${utilization.inventoryUtilizationPct.toFixed(1)}%`}
            sublabel={`Pos ${accounting.currentInventory >= 0 ? '+' : ''}${accounting.currentInventory} / ±${riskControls.maxInventoryLimit} units`}
            accent={utilizationAccent(utilization.inventoryUtilizationPct)}
          />
          <MetricCard
            label="Current Drawdown"
            value={formatUsd(accounting.currentDrawdown)}
            sublabel={`${utilization.drawdownUtilizationPct.toFixed(1)}% of ${formatUsd(riskControls.maxDrawdownLimit)} · Max ${formatUsd(accounting.maxDrawdown)}`}
            accent={utilizationAccent(utilization.drawdownUtilizationPct)}
          />
          <MetricCard
            label="Daily Loss Utilization"
            value={`${utilization.dailyLossUtilizationPct.toFixed(1)}%`}
            sublabel={`Loss ${formatUsd(utilization.currentDailyLoss)} / ${formatUsd(riskControls.maxDailyLoss)} limit`}
            accent={utilizationAccent(utilization.dailyLossUtilizationPct)}
          />
          <MetricCard
            label="Vol & Spread Guard"
            value={`${utilization.currentVolatilityBps.toFixed(1)} bps`}
            sublabel={`Vol cap ${riskControls.maxVolatilityThresholdBps} · Spread ${utilization.currentQuotedSpreadBps.toFixed(1)}/${riskControls.maxPermittedSpreadBps} bps`}
            accent={utilizationAccent(
              Math.max(utilization.volatilityUtilizationPct, utilization.spreadUtilizationPct)
            )}
          />
          <MetricCard
            label="Trading Status"
            value={tradingHalt.halted ? 'HALTED' : 'ACTIVE'}
            sublabel={
              tradingHalt.halted
                ? `${tradingHalt.reasonCode} · Rejected ${tradingHalt.rejectedOrdersCount}`
                : `Rejected orders: ${tradingHalt.rejectedOrdersCount}`
            }
            accent={tradingHalt.halted ? 'negative' : 'positive'}
          />
        </div>
      </section>

      {/* Phase 6: Financial Accounting Ledger & Double-Entry Reconciliation */}
      <section className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/70">
          <div className="flex items-center gap-2">
            <BookOpenCheck className="h-4 w-4 text-blue-400" />
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Financial Accounting Ledger &amp; Double-Entry Reconciliation
            </h2>
          </div>
          <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
            <ShieldCheck
              className={`h-4 w-4 ${accounting.isInternallyConsistent ? 'text-emerald-400' : 'text-red-400'}`}
            />
            <span className={accounting.isInternallyConsistent ? 'text-emerald-400' : 'text-red-400'}>
              {accounting.isInternallyConsistent
                ? `Reconciled (Δ $${accounting.accountingDiscrepancy.toFixed(6)})`
                : `Discrepancy Detected ($${accounting.accountingDiscrepancy.toFixed(4)})`}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 text-xs">
          {/* Left: Cash, Inventory & Equity Balance */}
          <div className="divide-y divide-slate-800/70">
            <div className="pb-2 text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Cash, Inventory &amp; Equity Balance
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-400">Starting Cash Capital</span>
              <span className="font-mono text-slate-200 tabular-nums">
                {formatUsd(accounting.startingCash)}
              </span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-400">Cash Balance (Post-Fill &amp; Fees)</span>
              <span className="font-mono text-slate-100 tabular-nums">
                {formatUsd(accounting.cashBalance)}
              </span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-400">Current Inventory / Avg Entry Price</span>
              <span className="font-mono text-slate-100 tabular-nums">
                {accounting.currentInventory >= 0 ? '+' : ''}
                {accounting.currentInventory} units @{' '}
                {accounting.averageEntryPrice > 0 ? `$${accounting.averageEntryPrice.toFixed(4)}` : '—'}
              </span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-400">
                Position Market Value (Mark ${accounting.markPrice.toFixed(2)})
              </span>
              <span className="font-mono text-blue-400 tabular-nums">
                {formatSignedUsd(accounting.positionMarketValue)}
              </span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-400">Total Purchased / Sold Quantity</span>
              <span className="font-mono text-slate-200 tabular-nums">
                <span className="text-emerald-400">+{accounting.totalPurchasedQuantity}</span>
                {' / '}
                <span className="text-red-400">-{accounting.totalSoldQuantity}</span> units
              </span>
            </div>
            <div className="pt-2.5 flex items-center justify-between font-medium">
              <span className="text-slate-200">Total Equity (Cash + Position Value)</span>
              <span className="font-mono text-sm text-slate-100 tabular-nums">
                {formatUsd(accounting.totalEquity)}
              </span>
            </div>
          </div>

          {/* Right: Realized, Unrealized, Gross, Fees & Net P&L */}
          <div className="divide-y divide-slate-800/70">
            <div className="pb-2 text-[11px] font-medium uppercase tracking-wider text-slate-500">
              P&amp;L Attribution &amp; Fee Audit
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-400">Realized P&amp;L (Gross, Before Fees)</span>
              <span
                className={`font-mono tabular-nums ${
                  accounting.realizedPnl >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {formatSignedUsd(accounting.realizedPnl)}
              </span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-400">Unrealized P&amp;L (Mark-to-Market)</span>
              <span
                className={`font-mono tabular-nums ${
                  accounting.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {formatSignedUsd(accounting.unrealizedPnl)}
              </span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-300">Gross P&amp;L (Realized + Unrealized)</span>
              <span
                className={`font-mono tabular-nums ${
                  accounting.grossPnl >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {formatSignedUsd(accounting.grossPnl)}
              </span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-400">
                Transaction Fees ({riskControls.makerFeeBps.toFixed(2)} bps maker, deducted once)
              </span>
              <span className="font-mono text-amber-400 tabular-nums">
                -{formatUsd(accounting.transactionFees)}
              </span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-400">Peak Net P&amp;L / Max Drawdown</span>
              <span className="font-mono text-slate-300 tabular-nums">
                {formatSignedUsd(accounting.peakNetPnl)} / {formatUsd(accounting.maxDrawdown)}
              </span>
            </div>
            <div className="pt-2.5 flex items-center justify-between font-medium">
              <span className="text-slate-200">Net P&amp;L (Gross P&amp;L − Fees)</span>
              <span
                className={`font-mono text-sm tabular-nums ${
                  accounting.netPnl >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {formatSignedUsd(accounting.netPnl)}
              </span>
            </div>
          </div>
        </div>

        {/* Accounting Conventions */}
        <div className="pt-3 border-t border-slate-800/70">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Accounting Conventions
          </div>
          <ul className="mt-2 space-y-1 text-xs text-slate-400 list-disc pl-4">
            {accounting.conventions.map((conv, idx) => (
              <li key={idx}>{conv}</li>
            ))}
          </ul>
        </div>
      </section>

      {/* Phase 6: Editable Hard Risk Controls Form (All 9 Controls) */}
      <section className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-800/70">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-emerald-400" />
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Configurable Hard Risk Limits &amp; Fee Parameters
            </h2>
          </div>
          <button
            type="button"
            disabled={busy || savingControls}
            onClick={() => void onResetRiskControls()}
            className="text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors"
          >
            Restore Default Limits
          </button>
        </div>

        <form onSubmit={handleSaveRiskControls} className="mt-4 space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1">
              <span className="text-slate-400">Max Inventory Limit (units)</span>
              <input
                type="number"
                step="10"
                min={1}
                max={100000}
                value={controlsDraft.maxInventoryLimit}
                onChange={(e) => handleControlNumberChange('maxInventoryLimit', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Max Order Quantity (units)</span>
              <input
                type="number"
                step="5"
                min={1}
                max={50000}
                value={controlsDraft.maxOrderQuantity}
                onChange={(e) => handleControlNumberChange('maxOrderQuantity', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Max Notional Exposure ($)</span>
              <input
                type="number"
                step="1000"
                min={100}
                max={10000000}
                value={controlsDraft.maxNotionalExposure}
                onChange={(e) => handleControlNumberChange('maxNotionalExposure', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Max Daily Simulated Loss ($)</span>
              <input
                type="number"
                step="50"
                min={1}
                max={1000000}
                value={controlsDraft.maxDailyLoss}
                onChange={(e) => handleControlNumberChange('maxDailyLoss', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Max Drawdown Limit ($)</span>
              <input
                type="number"
                step="50"
                min={1}
                max={1000000}
                value={controlsDraft.maxDrawdownLimit}
                onChange={(e) => handleControlNumberChange('maxDrawdownLimit', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Max Permitted Spread (bps)</span>
              <input
                type="number"
                step="1"
                min={1}
                max={500}
                value={controlsDraft.maxPermittedSpreadBps}
                onChange={(e) => handleControlNumberChange('maxPermittedSpreadBps', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Max Volatility Threshold (bps)</span>
              <input
                type="number"
                step="1"
                min={1}
                max={500}
                value={controlsDraft.maxVolatilityThresholdBps}
                onChange={(e) =>
                  handleControlNumberChange('maxVolatilityThresholdBps', e.target.value)
                }
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Maker Transaction Fee (bps)</span>
              <input
                type="number"
                step="0.1"
                min={0}
                max={50}
                value={controlsDraft.makerFeeBps}
                onChange={(e) => handleControlNumberChange('makerFeeBps', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/70">
            <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={controlsDraft.circuitBreakerEnabled}
                onChange={(e) =>
                  setControlsDraft((prev) => ({
                    ...prev,
                    circuitBreakerEnabled: e.target.checked,
                  }))
                }
                className="rounded border-slate-700 bg-[#070B14] text-blue-500"
              />
              Circuit Breaker Armed (Synchronized with Adverse Selection Shield)
            </label>

            <div className="flex items-center gap-3">
              {controlsMessage && <span className="text-emerald-400">{controlsMessage}</span>}
              {controlsError && <span className="text-red-400">{controlsError}</span>}
              <button
                type="submit"
                disabled={savingControls || busy}
                className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 transition-colors"
              >
                {savingControls ? 'Applying...' : 'Apply Risk Controls'}
              </button>
            </div>
          </div>
        </form>
      </section>

      {/* Core Execution & Toxicity KPI Strip */}
      <section aria-label="Execution and toxicity summary metrics">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <MetricCard
            label="Toxicity Score"
            value={adv.toxicityScore.toFixed(2)}
            sublabel={`Regime: ${adv.regime} · Threat: ${adv.dominantThreatSide.replace(/_/g, ' ')}`}
            accent={
              adv.regime === 'NORMAL'
                ? 'positive'
                : adv.regime === 'ELEVATED'
                  ? 'warning'
                  : 'negative'
            }
          />
          <MetricCard
            label="Active Orders"
            value={String(exec.activeOrderCount)}
            sublabel={`${exec.totalOrdersCreated} total created`}
            accent="market"
          />
          <MetricCard
            label="Recent Fills"
            value={String(exec.totalFills)}
            sublabel={`${exec.completeFillCount} full · ${exec.partialFillCount} partial`}
            accent="positive"
          />
          <MetricCard
            label="Cancelled / Replaced"
            value={`${exec.cancelledOrderCount} / ${exec.replacedOrderCount}`}
            sublabel="Terminal lifecycle exits"
            accent={exec.cancelledOrderCount > 0 ? 'warning' : 'default'}
          />
          <MetricCard
            label="Avg Execution Price"
            value={exec.averageExecutionPrice > 0 ? `$${exec.averageExecutionPrice.toFixed(2)}` : '—'}
            sublabel={
              exec.averageBuyPrice > 0 || exec.averageSellPrice > 0
                ? `Buy ${exec.averageBuyPrice > 0 ? exec.averageBuyPrice.toFixed(2) : '—'} · Sell ${exec.averageSellPrice > 0 ? exec.averageSellPrice.toFixed(2) : '—'}`
                : 'Awaiting fills'
            }
            accent="market"
          />
          <MetricCard
            label="Post-Fill Markout"
            value={`${adv.recentPostFillMarkoutBps >= 0 ? '+' : ''}${adv.recentPostFillMarkoutBps.toFixed(2)} bps`}
            sublabel={`Cash ${formatUsd(accounting.cashBalance)}`}
            accent={adv.recentPostFillMarkoutBps >= 0 ? 'positive' : 'negative'}
          />
        </div>
      </section>

      {/* Toxicity Trajectory Chart + 6-Signal Attribution Breakdown */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-7">
          <ToxicityChart data={riskState.toxicityHistory} config={riskState.config} height={240} />
        </div>

        <div className="xl:col-span-5 rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
          <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-slate-800/70">
            <h2 className="font-display text-sm font-semibold text-slate-100">
              6-Signal Toxicity Breakdown
            </h2>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              CB Trips: {circuitBreaker.tripCount}
            </span>
          </div>

          <div className="mt-3 space-y-3">
            {adv.signals.map((sig) => {
              const barPct = Math.round(sig.normalizedScore * 100);
              const barColor =
                sig.normalizedScore >= 0.7
                  ? 'bg-red-500'
                  : sig.normalizedScore >= 0.45
                    ? 'bg-amber-400'
                    : 'bg-blue-500';
              return (
                <div key={sig.key} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-200">
                      {sig.label}{' '}
                      <span className="text-slate-500 font-normal">
                        ({Math.round(sig.weight * 100)}% wt)
                      </span>
                    </span>
                    <span className="font-mono text-slate-300 tabular-nums">{sig.rawValue}</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full transition-all ${barColor}`}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Simulated Order Execution Lifecycle Tables */}
      <section className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/70">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Simulated Order Execution Ledger
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Deterministic maker lifecycle: NEW → ACTIVE → PARTIALLY_FILLED → FILLED / CANCELLED / REPLACED
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-md bg-[#070B14] p-0.5 border border-slate-800/80">
            {(
              [
                { id: 'active', label: `Active Orders (${riskState.activeOrders.length})` },
                { id: 'fills', label: `Recent Fills (${riskState.recentFills.length})` },
                { id: 'cancelled', label: `Cancelled / Replaced (${riskState.cancelledOrders.length})` },
                { id: 'history', label: `All Orders (${riskState.orderHistory.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setOrderTab(tab.id)}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  orderTab === tab.id
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {orderTab === 'active' && (
          <DataTable
            columns={orderColumns}
            rows={riskState.activeOrders}
            rowKey={(r) => r.orderId}
            compact
            emptyMessage="No active resting orders (trading halted, paused, or side suppressed)."
          />
        )}
        {orderTab === 'fills' && (
          <DataTable
            columns={fillColumns}
            rows={riskState.recentFills}
            rowKey={(r) => r.fillId}
            compact
            emptyMessage="No fills executed yet. Start or step the market simulator to match orders."
          />
        )}
        {orderTab === 'cancelled' && (
          <DataTable
            columns={orderColumns}
            rows={riskState.cancelledOrders}
            rowKey={(r) => r.orderId}
            compact
            emptyMessage="No cancelled or replaced orders yet."
          />
        )}
        {orderTab === 'history' && (
          <DataTable
            columns={orderColumns}
            rows={riskState.orderHistory}
            rowKey={(r) => r.orderId}
            compact
            emptyMessage="No orders created yet."
          />
        )}
      </section>

      {/* Risk Alerts & Protective Actions Audit Feed */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-6 rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
          <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-slate-800/70">
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Live Risk &amp; Adverse Selection Alerts
            </h2>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {alerts.filter((a) => !a.acknowledged).length} unacknowledged
            </span>
          </div>
          <div className="mt-2">
            <RiskAlertList alerts={alerts} onAcknowledge={onAcknowledgeAlert} />
          </div>
        </div>

        <div className="xl:col-span-6 rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
          <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-slate-800/70">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-400" />
              <h2 className="font-display text-sm font-semibold text-slate-100">
                Protective Actions Log
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {riskState.protectiveActions.length} events
            </span>
          </div>

          {riskState.protectiveActions.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No protective overrides triggered yet. Switch to Toxic Flow or High Volatility to test defensive actions.
            </div>
          ) : (
            <div className="mt-2 divide-y divide-slate-800/60 max-h-72 overflow-y-auto text-xs">
              {riskState.protectiveActions.slice(0, 20).map((act) => (
                <div key={act.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-mono">
                      <span className="text-slate-500 tabular-nums">{act.timestamp}</span>
                      <span
                        className={
                          act.type === 'CIRCUIT_BREAKER_PAUSE' || act.type === 'CANCEL_VULNERABLE_QUOTES'
                            ? 'text-red-400'
                            : act.type === 'CIRCUIT_BREAKER_RESUME'
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                        }
                      >
                        {act.type}
                      </span>
                    </div>
                    <p className="mt-0.5 text-slate-300 leading-relaxed">{act.description}</p>
                  </div>
                  <span className="font-mono text-slate-400 tabular-nums shrink-0">
                    {act.toxicityScore.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Configurable Detector Weights & Circuit Breaker Panel */}
      <section className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-800/70">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-blue-400" />
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Adverse Selection Detector &amp; Circuit Breaker Configuration
            </h2>
          </div>
          <button
            type="button"
            disabled={busy || saving}
            onClick={() => void onResetRiskConfig()}
            className="text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors"
          >
            Restore Defaults
          </button>
        </div>

        <form onSubmit={handleSaveConfig} className="mt-4 space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1">
              <span className="text-slate-400">Elevated / High / Critical Thresholds</span>
              <div className="grid grid-cols-3 gap-1.5">
                <input
                  type="number"
                  step="0.02"
                  min={0.05}
                  max={0.9}
                  value={draft.elevatedThreshold}
                  onChange={(e) => handleNumberChange('elevatedThreshold', e.target.value)}
                  className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-2 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                />
                <input
                  type="number"
                  step="0.02"
                  min={0.1}
                  max={0.95}
                  value={draft.highThreshold}
                  onChange={(e) => handleNumberChange('highThreshold', e.target.value)}
                  className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-2 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                />
                <input
                  type="number"
                  step="0.02"
                  min={0.2}
                  max={0.99}
                  value={draft.criticalThreshold}
                  onChange={(e) => handleNumberChange('criticalThreshold', e.target.value)}
                  className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-2 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">CB Toxicity Trigger / Ticks</span>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.02"
                  min={0.2}
                  max={1.0}
                  value={draft.circuitBreakerToxicityThreshold}
                  onChange={(e) =>
                    handleNumberChange('circuitBreakerToxicityThreshold', e.target.value)
                  }
                  className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                />
                <input
                  type="number"
                  step="1"
                  min={1}
                  max={20}
                  value={draft.circuitBreakerConsecutiveTicks}
                  onChange={(e) =>
                    handleNumberChange('circuitBreakerConsecutiveTicks', e.target.value)
                  }
                  className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">CB Max Drawdown ($) / Cooldown</span>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="50"
                  min={0}
                  max={100000}
                  value={draft.circuitBreakerMaxDrawdown}
                  onChange={(e) => handleNumberChange('circuitBreakerMaxDrawdown', e.target.value)}
                  className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                />
                <input
                  type="number"
                  step="1"
                  min={1}
                  max={100}
                  value={draft.circuitBreakerCooldownSteps}
                  onChange={(e) =>
                    handleNumberChange('circuitBreakerCooldownSteps', e.target.value)
                  }
                  className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Markout Horizon (steps)</span>
              <input
                type="number"
                step="1"
                min={1}
                max={30}
                value={draft.markoutHorizonSteps}
                onChange={(e) => handleNumberChange('markoutHorizonSteps', e.target.value)}
                className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-1">
            <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.circuitBreakerEnabled}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, circuitBreakerEnabled: e.target.checked }))
                }
                className="rounded border-slate-700 bg-[#070B14] text-blue-500"
              />
              Circuit Breaker Armed
            </label>
            <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.autoResumeAfterCooldown}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, autoResumeAfterCooldown: e.target.checked }))
                }
                className="rounded border-slate-700 bg-[#070B14] text-blue-500"
              />
              Auto-Resume After Cooldown When Normalized
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/70">
            <div>
              {saveMessage && <span className="text-emerald-400">{saveMessage}</span>}
              {saveError && <span className="text-red-400">{saveError}</span>}
            </div>
            <button
              type="submit"
              disabled={saving || busy}
              className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 transition-colors"
            >
              {saving ? 'Applying...' : 'Apply Detector Settings'}
            </button>
          </div>
        </form>
      </section>

      {/* Explicit Deterministic Matching Model Assumptions */}
      <section className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
        <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-slate-400">
          Deterministic Order Matching Assumptions
        </h3>
        <ul className="mt-2.5 space-y-1.5 text-xs text-slate-400 list-disc pl-4">
          {exec.matchingModelAssumptions.map((assumption, idx) => (
            <li key={idx}>{assumption}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
