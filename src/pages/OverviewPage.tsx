import { useMemo, useState } from 'react';
import { ArrowRight, Pause, Play, StepForward } from 'lucide-react';
import type {
  ActiveQuote,
  AlertSeverity,
  DashboardSnapshot,
  ExecutedTrade,
  ExecutionRiskState,
  MarketAnalysisState,
  MarketSimulatorState,
  NavSectionId,
  RiskAlert,
  RiskLevel,
  ToxicityRiskRegime,
  TradingAgentState,
} from '../engine/types.ts';
import { AlertBanner, RiskAlertList } from '../components/AlertBanner.tsx';
import { EquityPnlChart, InventoryChart, MarketPriceChart } from '../components/Charts.tsx';
import { DataTable, type DataTableColumn } from '../components/DataTable.tsx';
import { MetricCard } from '../components/MetricCard.tsx';
import { StatusIndicator, type IndicatorTone } from '../components/StatusIndicator.tsx';

interface OverviewPageProps {
  snapshot: DashboardSnapshot;
  marketState: MarketSimulatorState;
  analysisState: MarketAnalysisState;
  strategyState: TradingAgentState;
  riskState: ExecutionRiskState;
  alerts: RiskAlert[];
  controlBusy: boolean;
  onAcknowledgeAlert: (id: string) => void;
  onStartMarket: () => void;
  onPauseMarket: () => void;
  onResumeMarket: () => void;
  onStepMarket: (count: number) => void;
  onToggleQuoting: (enabled: boolean) => void;
  onNavigate: (section: NavSectionId) => void;
}

function formatCurrency(val: number): string {
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}$${Math.abs(val).toFixed(2)}`;
}

function riskTone(level: RiskLevel): IndicatorTone {
  switch (level) {
    case 'NOMINAL':
      return 'positive';
    case 'ELEVATED':
      return 'warning';
    case 'CRITICAL':
    case 'HALTED':
      return 'negative';
  }
}

function riskLabel(level: RiskLevel): string {
  switch (level) {
    case 'NOMINAL':
      return 'Nominal';
    case 'ELEVATED':
      return 'Elevated';
    case 'CRITICAL':
      return 'Critical';
    case 'HALTED':
      return 'Halted';
  }
}

function toxicityAccent(regime: ToxicityRiskRegime): 'positive' | 'warning' | 'negative' {
  if (regime === 'NORMAL') return 'positive';
  if (regime === 'ELEVATED') return 'warning';
  return 'negative';
}

export function OverviewPage({
  snapshot,
  marketState,
  analysisState,
  strategyState,
  riskState,
  alerts,
  controlBusy,
  onAcknowledgeAlert,
  onStartMarket,
  onPauseMarket,
  onResumeMarket,
  onStepMarket,
  onToggleQuoting,
  onNavigate,
}: OverviewPageProps) {
  const [tradeSideFilter, setTradeSideFilter] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');
  const [alertFilter, setAlertFilter] = useState<'all' | AlertSeverity>('all');

  const book = marketState.orderBook;
  const bestBid = book.bids[0]?.price ?? snapshot.metrics.bestBid;
  const bestAsk = book.asks[0]?.price ?? snapshot.metrics.bestAsk;
  const marketPrice = book.midPrice;
  const fairPrice = analysisState.latest.fairPrice;
  const fairEdgeBps = marketPrice > 0 ? ((fairPrice - marketPrice) / marketPrice) * 10000 : 0;

  const isHalted = riskState.tradingHalt.halted || riskState.circuitBreaker.tripped;
  const agentIsRunning =
    marketState.runState === 'RUNNING' && strategyState.quotingEnabled && !isHalted;

  const agentRunStatusText = isHalted
    ? 'Stopped (Risk Halted)'
    : !strategyState.quotingEnabled
      ? 'Stopped (Quoting Off)'
      : marketState.runState === 'RUNNING'
        ? 'Running'
        : marketState.runState === 'PAUSED'
          ? 'Stopped (Feed Paused)'
          : 'Stopped (Feed Idle)';

  const agentRunTone: IndicatorTone = isHalted
    ? 'negative'
    : agentIsRunning
      ? 'positive'
      : 'warning';

  const activeOrdersCount = riskState.activeOrders.length;
  const activeBidCount = riskState.activeOrders.filter((o) => o.side === 'BUY').length;
  const activeAskCount = riskState.activeOrders.filter((o) => o.side === 'SELL').length;

  const dailyLossPct = riskState.utilization.dailyLossUtilizationPct;
  const currentDailyLoss = riskState.utilization.currentDailyLoss;
  const maxDailyLoss = riskState.riskControls.maxDailyLoss;

  const toxicityScore = riskState.adverseSelection.toxicityScore;
  const toxicityRegime = riskState.adverseSelection.regime;

  const filteredTrades = useMemo(() => {
    if (tradeSideFilter === 'ALL') return strategyState.recentTrades;
    return strategyState.recentTrades.filter((t) => t.side === tradeSideFilter);
  }, [strategyState.recentTrades, tradeSideFilter]);

  const filteredAlerts = useMemo(() => {
    if (alertFilter === 'all') return alerts;
    return alerts.filter((a) => a.severity === alertFilter);
  }, [alerts, alertFilter]);

  const livePriceSeries = useMemo(() => {
    if (analysisState.history.length >= 2) {
      return analysisState.history.map((pt) => ({
        step: pt.step,
        timestamp: pt.timestamp.slice(0, 8),
        midPrice: pt.midPrice,
        fairPrice: pt.fairPrice,
        bestBid: pt.bestBid,
        bestAsk: pt.bestAsk,
      }));
    }
    return snapshot.priceSeries;
  }, [analysisState.history, snapshot.priceSeries]);

  const tradeColumns: DataTableColumn<ExecutedTrade>[] = [
    {
      key: 'timestamp',
      header: 'Time',
      sortable: true,
      sortValue: (row) => row.timestamp,
      render: (row) => <span className="font-mono text-slate-400 tabular-nums">{row.timestamp}</span>,
    },
    {
      key: 'id',
      header: 'Fill ID',
      render: (row) => <span className="font-mono text-slate-300">{row.id}</span>,
    },
    {
      key: 'side',
      header: 'Side',
      render: (row) => (
        <span
          className={`font-mono font-medium ${
            row.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'
          }`}
        >
          {row.side}
        </span>
      ),
    },
    {
      key: 'price',
      header: 'Price',
      align: 'right',
      sortable: true,
      sortValue: (row) => row.price,
      render: (row) => <span className="text-slate-200">${row.price.toFixed(2)}</span>,
    },
    {
      key: 'quantity',
      header: 'Qty',
      align: 'right',
      sortable: true,
      sortValue: (row) => row.quantity,
      render: (row) => <span className="text-slate-200">{row.quantity}</span>,
    },
    {
      key: 'realizedPnl',
      header: 'Realized P&L',
      align: 'right',
      sortable: true,
      sortValue: (row) => row.realizedPnl,
      render: (row) => (
        <span
          className={
            row.realizedPnl > 0
              ? 'text-emerald-400'
              : row.realizedPnl < 0
                ? 'text-red-400'
                : 'text-slate-400'
          }
        >
          {formatCurrency(row.realizedPnl)}
        </span>
      ),
    },
  ];

  const quoteColumns: DataTableColumn<ActiveQuote>[] = [
    {
      key: 'side',
      header: 'Side',
      render: (row) => (
        <span
          className={`font-mono font-medium ${
            row.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'
          }`}
        >
          {row.side === 'BUY' ? 'BID' : 'ASK'}
        </span>
      ),
    },
    {
      key: 'price',
      header: 'Quote Price',
      align: 'right',
      render: (row) => <span className="text-slate-100">${row.price.toFixed(2)}</span>,
    },
    {
      key: 'size',
      header: 'Size',
      align: 'right',
      render: (row) => <span className="text-slate-300">{row.size}</span>,
    },
    {
      key: 'offsetBps',
      header: 'Offset',
      align: 'right',
      render: (row) => (
        <span className="text-blue-400">
          {row.offsetBps >= 0 ? '+' : ''}
          {row.offsetBps.toFixed(2)} bps
        </span>
      ),
    },
    {
      key: 'status',
      header: 'State',
      align: 'right',
      render: (row) => (
        <span className="text-slate-400">{row.status === 'OPEN' ? 'Resting' : 'Partial'}</span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      {/* Data Provenance & Quick Terminal Control Bar */}
      <section className="rounded-lg border border-slate-800/80 bg-[#0D1321] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <StatusIndicator
            tone={agentRunTone}
            label={`Agent ${agentRunStatusText}`}
            detail={`${marketState.config.symbol} · ${marketState.config.scenario} · Step ${marketState.step} · Mode ${strategyState.config.mode}`}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {marketState.runState === 'RUNNING' ? (
            <button
              type="button"
              disabled={controlBusy}
              onClick={onPauseMarket}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Pause className="h-3.5 w-3.5" />
              Pause Feed
            </button>
          ) : marketState.runState === 'PAUSED' ? (
            <button
              type="button"
              disabled={controlBusy}
              onClick={onResumeMarket}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              Resume Feed
            </button>
          ) : (
            <button
              type="button"
              disabled={controlBusy}
              onClick={onStartMarket}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              Start Simulation
            </button>
          )}

          <button
            type="button"
            disabled={controlBusy}
            onClick={() => onStepMarket(10)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 hover:text-white transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <StepForward className="h-3.5 w-3.5" />
            Step +10
          </button>

          <button
            type="button"
            disabled={controlBusy || isHalted}
            onClick={() => onToggleQuoting(!strategyState.quotingEnabled)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-600 hover:text-white transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {strategyState.quotingEnabled ? 'Stop Quoting' : 'Enable Quoting'}
          </button>
        </div>
      </section>

      {/* Clear Simulated vs Competition Data Notice */}
      <AlertBanner
        severity={isHalted ? 'critical' : 'info'}
        title={
          isHalted
            ? `Trading Halted — ${riskState.tradingHalt.reasonCode}`
            : 'Simulated Market Environment (Not Live Competition Data)'
        }
        meta={`Deterministic Seed ${marketState.config.seed}`}
        message={
          isHalted
            ? riskState.tradingHalt.reason ??
              'Hard risk guardrail triggered. Inspect Risk Management to clear halt conditions.'
            : 'All market ticks, L2 order books, fills, and P&L telemetry below are generated locally by YubiMM’s deterministic simulation engine for strategy evaluation — separate from live competition exchange feeds.'
        }
      />

      {/* Core 12 Institutional Overview KPI Cards (Covering all 11 required Overview items) */}
      <section aria-label="Core trading terminal metrics">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          <MetricCard
            label="Agent State"
            value={agentIsRunning ? 'Running' : 'Stopped'}
            accent={agentIsRunning ? 'positive' : isHalted ? 'negative' : 'warning'}
            statusSlot={
              <StatusIndicator
                tone={agentRunTone}
                label={agentIsRunning ? 'Quoting Active' : agentRunStatusText}
                detail={`Mode: ${strategyState.config.mode}`}
              />
            }
          />
          <MetricCard
            label="Market Price"
            value={`$${marketPrice.toFixed(2)}`}
            sublabel={`${marketState.config.symbol} · Mid-Price`}
            accent="market"
          />
          <MetricCard
            label="Estimated Fair Price"
            value={`$${fairPrice.toFixed(4)}`}
            sublabel={`vs Mid: ${fairEdgeBps >= 0 ? '+' : ''}${fairEdgeBps.toFixed(2)} bps`}
            accent="market"
          />
          <MetricCard
            label="Current Bid / Ask"
            value={`$${bestBid.toFixed(2)} / $${bestAsk.toFixed(2)}`}
            sublabel={
              strategyState.latestDecision.bidPrice !== null &&
              strategyState.latestDecision.askPrice !== null
                ? `Agent: $${strategyState.latestDecision.bidPrice.toFixed(2)} / $${strategyState.latestDecision.askPrice.toFixed(2)}`
                : 'Agent quoting one-sided or off'
            }
            accent="market"
          />
          <MetricCard
            label="Bid-Ask Spread"
            value={`$${book.spread.toFixed(2)}`}
            sublabel={`Market ${book.spreadBps.toFixed(2)} bps${
              strategyState.latestDecision.quotedSpreadBps !== null
                ? ` · Agent ${strategyState.latestDecision.quotedSpreadBps.toFixed(1)} bps`
                : ''
            }`}
            accent="market"
          />
          <MetricCard
            label="Current Inventory"
            value={`${riskState.accounting.currentInventory >= 0 ? '+' : ''}${riskState.accounting.currentInventory} u`}
            sublabel={`${riskState.utilization.inventoryUtilizationPct.toFixed(1)}% of ±${riskState.riskControls.maxInventoryLimit} limit`}
            accent={
              riskState.utilization.inventoryUtilizationPct >= 80
                ? 'warning'
                : riskState.accounting.currentInventory === 0
                  ? 'default'
                  : 'market'
            }
          />
          <MetricCard
            label="Total Net P&L"
            value={formatCurrency(riskState.accounting.netPnl)}
            sublabel={`Realized ${formatCurrency(riskState.accounting.realizedPnl)} · Unrealized ${formatCurrency(riskState.accounting.unrealizedPnl)}`}
            accent={
              riskState.accounting.netPnl > 0
                ? 'positive'
                : riskState.accounting.netPnl < 0
                  ? 'negative'
                  : 'default'
            }
          />
          <MetricCard
            label="Daily Loss Utilization"
            value={`${dailyLossPct.toFixed(1)}%`}
            sublabel={`-$${currentDailyLoss.toFixed(2)} / $${maxDailyLoss.toFixed(0)} max loss`}
            accent={
              dailyLossPct >= 85 ? 'negative' : dailyLossPct >= 50 ? 'warning' : 'positive'
            }
          />
          <MetricCard
            label="Active Orders"
            value={String(activeOrdersCount)}
            sublabel={`${activeBidCount} Bid · ${activeAskCount} Ask resting`}
            accent={activeOrdersCount > 0 ? 'market' : 'default'}
          />
          <MetricCard
            label="Executed Trades"
            value={String(strategyState.agent.executedTradesCount)}
            sublabel={`Fees -$${riskState.accounting.transactionFees.toFixed(2)}`}
            accent="default"
          />
          <MetricCard
            label="Current Toxicity Level"
            value={`${toxicityRegime} (${(toxicityScore * 100).toFixed(0)}%)`}
            sublabel={`Spread ×${riskState.directive.spreadMultiplier.toFixed(2)} · Size ×${riskState.directive.sizeMultiplier.toFixed(2)}`}
            accent={toxicityAccent(toxicityRegime)}
          />
          <MetricCard
            label="Risk Guardrail Status"
            value={riskLabel(strategyState.riskStatus)}
            accent={
              strategyState.riskStatus === 'NOMINAL'
                ? 'positive'
                : strategyState.riskStatus === 'ELEVATED'
                  ? 'warning'
                  : 'negative'
            }
            statusSlot={
              <StatusIndicator
                tone={riskTone(strategyState.riskStatus)}
                label={riskLabel(strategyState.riskStatus)}
                detail={
                  riskState.accounting.isInternallyConsistent
                    ? 'Double-entry parity exact'
                    : 'Accounting discrepancy'
                }
              />
            }
          />
        </div>
      </section>

      {/* Primary Market Price Chart + Live Agent & Risk Telemetry Panel */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12 items-stretch">
        <div className="xl:col-span-8">
          <MarketPriceChart
            data={livePriceSeries}
            height={250}
            title="Market Price & Estimated Fair Price"
            subtitle="Simulated synthetic mid-price vs. live FairPriceEstimator output"
            fairSeriesLabel="Estimated Fair Price"
          />
        </div>

        <div className="xl:col-span-4 flex flex-col justify-between rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
          <div>
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800/70">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                Agent &amp; Risk Telemetry
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('risk-management')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors whitespace-nowrap"
              >
                Risk Desk
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>

            <dl className="mt-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-400">Reservation Price</dt>
                <dd className="font-mono text-blue-400 tabular-nums">
                  ${strategyState.latestDecision.reservationPrice.toFixed(4)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-400">Circuit Breaker</dt>
                <dd
                  className={`font-mono ${
                    riskState.circuitBreaker.tripped ? 'text-red-400' : 'text-emerald-400'
                  }`}
                >
                  {riskState.circuitBreaker.tripped
                    ? `TRIPPED (${riskState.circuitBreaker.cooldownRemainingSteps}t)`
                    : 'ARMED'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-400">Adverse Shield Action</dt>
                <dd className="font-mono text-slate-200 text-right">
                  {riskState.directive.suppressBid && riskState.directive.suppressAsk
                    ? 'Suppress Both Sides'
                    : riskState.directive.suppressBid
                      ? 'Suppress BID'
                      : riskState.directive.suppressAsk
                        ? 'Suppress ASK'
                        : `Spread ×${riskState.directive.spreadMultiplier.toFixed(2)}`}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-400">Max Drawdown</dt>
                <dd className="font-mono text-red-400 tabular-nums">
                  -${riskState.accounting.maxDrawdown.toFixed(2)} (
                  {riskState.utilization.drawdownUtilizationPct.toFixed(0)}%)
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-400">Notional Exposure</dt>
                <dd className="font-mono text-slate-200 tabular-nums">
                  ${riskState.accounting.inventoryExposureNotional.toFixed(0)} / $
                  {riskState.riskControls.maxNotionalExposure.toLocaleString()}
                </dd>
              </div>
            </dl>

            {/* Inventory & Daily Loss Utilization Bars */}
            <div className="mt-4 pt-3 border-t border-slate-800/70 space-y-3">
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Inventory Utilization</span>
                  <span className="font-mono text-slate-200 tabular-nums">
                    {riskState.utilization.inventoryUtilizationPct.toFixed(1)}%
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full rounded-full ${
                      riskState.utilization.inventoryUtilizationPct >= 85
                        ? 'bg-red-500'
                        : riskState.utilization.inventoryUtilizationPct >= 60
                          ? 'bg-amber-400'
                          : 'bg-blue-500'
                    }`}
                    style={{
                      width: `${Math.min(100, riskState.utilization.inventoryUtilizationPct)}%`,
                    }}
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Daily Loss Utilization</span>
                  <span className="font-mono text-slate-200 tabular-nums">
                    {dailyLossPct.toFixed(1)}%
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full rounded-full ${
                      dailyLossPct >= 85
                        ? 'bg-red-500'
                        : dailyLossPct >= 50
                          ? 'bg-amber-400'
                          : 'bg-emerald-500'
                    }`}
                    style={{ width: `${Math.min(100, dailyLossPct)}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-800/70 text-[11px] text-slate-500 flex items-center justify-between">
            <span>Last Tick</span>
            <span className="font-mono tabular-nums">
              {strategyState.timestamp.slice(0, 8)} (Step {strategyState.step})
            </span>
          </div>
        </div>
      </section>

      {/* Secondary Charts: Inventory & Equity/P&L */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <InventoryChart
          data={strategyState.inventorySeries}
          height={205}
          subtitle="Net position (units) · Simulated agent"
        />
        <EquityPnlChart
          data={strategyState.equitySeries}
          height={205}
          subtitle="Realized vs. mark-to-mid Net P&L · Simulated agent"
        />
      </section>

      {/* Operational Tables: Recent Executed Orders & Active Quotes */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-7 rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/70">
            <div className="flex items-baseline gap-2">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                Recent Executed Fills
              </h3>
              <span className="text-slate-700" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                onClick={() => onNavigate('trade-history')}
                className="text-xs text-blue-400 hover:text-blue-300 transition-colors"
              >
                Full Order &amp; Fill History
              </button>
            </div>

            <div className="flex items-center gap-1 rounded-md bg-[#070B14] p-0.5 border border-slate-800/80">
              {(['ALL', 'BUY', 'SELL'] as const).map((side) => (
                <button
                  key={side}
                  type="button"
                  onClick={() => setTradeSideFilter(side)}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    tradeSideFilter === side
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {side === 'ALL' ? 'All' : side === 'BUY' ? 'Buy' : 'Sell'}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-2">
            <DataTable
              columns={tradeColumns}
              rows={filteredTrades}
              rowKey={(row) => row.id}
              compact
              emptyMessage="No agent fills yet. Start or step the simulation above to generate live executions."
            />
          </div>
        </div>

        <div className="xl:col-span-5 rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
          <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-slate-800/70">
            <div className="flex items-baseline gap-2">
              <h3 className="font-display text-sm font-semibold text-slate-100">Active Quotes</h3>
              <span className="text-slate-700" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                onClick={() => onNavigate('trading-strategy')}
                className="text-xs text-blue-400 hover:text-blue-300 transition-colors"
              >
                Inspect Strategy
              </button>
            </div>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {activeOrdersCount} resting
            </span>
          </div>

          <div className="mt-2">
            <DataTable
              columns={quoteColumns}
              rows={strategyState.activeQuotes}
              rowKey={(row) => row.id}
              compact
              emptyMessage="No active quotes resting (quoting paused, halted, or at limit)."
            />
          </div>
        </div>
      </section>

      {/* Risk Alerts Feed */}
      <section className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/70">
          <div className="flex items-baseline gap-2">
            <h3 className="font-display text-sm font-semibold text-slate-100">Risk Alerts</h3>
            <span className="text-slate-700" aria-hidden="true">
              ·
            </span>
            <span className="text-xs text-slate-500">
              {alerts.filter((a) => !a.acknowledged).length} unacknowledged · Live risk &amp;
              adverse-selection monitor
            </span>
          </div>

          <div className="flex items-center gap-1 rounded-md bg-[#070B14] p-0.5 border border-slate-800/80">
            {(['all', 'info', 'warning', 'critical'] as const).map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setAlertFilter(sev)}
                className={`rounded px-2.5 py-1 text-[11px] font-medium capitalize transition-colors whitespace-nowrap ${
                  alertFilter === sev
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {sev}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-2">
          <RiskAlertList alerts={filteredAlerts} onAcknowledge={onAcknowledgeAlert} />
        </div>
      </section>
    </div>
  );
}
