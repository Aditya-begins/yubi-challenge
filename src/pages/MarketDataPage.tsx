import { useMemo } from 'react';
import type {
  MarketAnalysisState,
  MarketSimulatorState,
  MarketTrade,
  NavSectionId,
} from '../engine/types.ts';
import {
  FairPriceComparisonChart,
  ImbalanceOfiChart,
  VolatilityMomentumChart,
} from '../components/AnalysisCharts.tsx';
import { DataTable, type DataTableColumn } from '../components/DataTable.tsx';
import { MetricCard } from '../components/MetricCard.tsx';
import { StatusIndicator } from '../components/StatusIndicator.tsx';

interface MarketDataPageProps {
  marketState: MarketSimulatorState;
  analysisState: MarketAnalysisState;
  onNavigate: (section: NavSectionId) => void;
}

export function MarketDataPage({
  marketState,
  analysisState,
  onNavigate,
}: MarketDataPageProps) {
  const { latest, config } = analysisState;
  const { attribution } = latest;

  const activeScenario = useMemo(
    () => marketState.scenarios.find((s) => s.id === marketState.config.scenario),
    [marketState.scenarios, marketState.config.scenario]
  );

  const marketTradeColumns: DataTableColumn<MarketTrade>[] = [
    {
      key: 'id',
      header: 'Trade ID',
      sortable: true,
      sortValue: (r) => r.id,
      render: (r) => <span className="font-mono text-slate-200">{r.id}</span>,
    },
    {
      key: 'timestamp',
      header: 'Timestamp',
      sortable: true,
      sortValue: (r) => r.timestamp,
      render: (r) => <span className="font-mono text-slate-400 tabular-nums">{r.timestamp}</span>,
    },
    {
      key: 'side',
      header: 'Aggressor',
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
      header: 'Fill Price',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.price,
      render: (r) => <span className="text-slate-100">${r.price.toFixed(2)}</span>,
    },
    {
      key: 'quantity',
      header: 'Quantity',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.quantity,
      render: (r) => <span className="text-slate-200">{r.quantity}</span>,
    },
    {
      key: 'notional',
      header: 'Notional',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.notional,
      render: (r) => <span className="text-slate-300">${r.notional.toFixed(2)}</span>,
    },
    {
      key: 'flowType',
      header: 'Flow Class',
      align: 'right',
      render: (r) => (
        <span
          className={`font-sans text-xs ${
            r.flowType === 'INFORMED'
              ? 'text-red-400'
              : r.flowType === 'UNINFORMED'
                ? 'text-emerald-400'
                : 'text-slate-400'
          }`}
        >
          {r.flowType}
        </span>
      ),
    },
  ];

  const microOffsetBps =
    latest.midPrice > 0 ? ((latest.microPrice - latest.midPrice) / latest.midPrice) * 10000 : 0;

  return (
    <div className="space-y-6">
      {/* Context header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0D1321] px-4 py-3">
        <StatusIndicator
          tone={marketState.runState === 'RUNNING' ? 'positive' : 'info'}
          label={`Market Analysis Engine · ${marketState.runState}`}
          detail={`${activeScenario?.name ?? marketState.config.scenario} · Step ${analysisState.step} · Seed ${marketState.config.seed}`}
        />
        <div className="flex items-center gap-4 text-xs">
          <button
            type="button"
            onClick={() => onNavigate('live-simulator')}
            className="font-medium text-blue-400 hover:text-blue-300 transition-colors whitespace-nowrap"
          >
            Simulator Controls
          </button>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap"
          >
            Tune Estimator Weights
          </button>
        </div>
      </div>

      {/* 8 Core Microstructure & Fair Price KPIs */}
      <section aria-label="Microstructure indicators">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Mid-Price"
            value={`$${latest.midPrice.toFixed(4)}`}
            sublabel={`Bid $${latest.bestBid.toFixed(2)} · Ask $${latest.bestAsk.toFixed(2)}`}
            accent="market"
          />
          <MetricCard
            label="Microprice"
            value={`$${latest.microPrice.toFixed(4)}`}
            sublabel={`${microOffsetBps >= 0 ? '+' : ''}${microOffsetBps.toFixed(2)} bps vs mid`}
            accent="warning"
          />
          <MetricCard
            label="Estimated Fair Price"
            value={`$${latest.fairPrice.toFixed(4)}`}
            sublabel={`${attribution.deviationFromMidBps >= 0 ? '+' : ''}${attribution.deviationFromMidBps.toFixed(2)} bps vs mid`}
            accent={
              attribution.deviationFromMidBps > 0
                ? 'positive'
                : attribution.deviationFromMidBps < 0
                  ? 'negative'
                  : 'market'
            }
          />
          <MetricCard
            label="Order-Book Imbalance"
            value={`${latest.orderBookImbalance >= 0 ? '+' : ''}${(latest.orderBookImbalance * 100).toFixed(1)}%`}
            sublabel={`Top ${config.depthLevels} L2 levels`}
            accent={
              latest.orderBookImbalance > 0
                ? 'positive'
                : latest.orderBookImbalance < 0
                  ? 'negative'
                  : 'default'
            }
          />
          <MetricCard
            label="Short-Term Volatility"
            value={`${latest.shortTermVolatilityBps.toFixed(2)} bps`}
            sublabel={`Window ${config.volatilityWindow} ticks · σ=${latest.shortTermVolatility.toFixed(5)}`}
            accent="warning"
          />
          <MetricCard
            label="Price Momentum"
            value={`${latest.priceMomentumBps >= 0 ? '+' : ''}${latest.priceMomentumBps.toFixed(2)} bps`}
            sublabel={`Norm ${latest.normalizedMomentum >= 0 ? '+' : ''}${latest.normalizedMomentum.toFixed(2)} · W=${config.momentumWindow}`}
            accent={
              latest.priceMomentumBps > 0
                ? 'positive'
                : latest.priceMomentumBps < 0
                  ? 'negative'
                  : 'default'
            }
          />
          <MetricCard
            label="Order Flow Imbalance"
            value={`${latest.orderFlowImbalance >= 0 ? '+' : ''}${Math.round(latest.orderFlowImbalance)}`}
            sublabel={`Norm ${latest.normalizedOfi >= 0 ? '+' : ''}${latest.normalizedOfi.toFixed(2)} · W=${config.ofiWindow}`}
            accent={
              latest.orderFlowImbalance > 0
                ? 'positive'
                : latest.orderFlowImbalance < 0
                  ? 'negative'
                  : 'default'
            }
          />
          <MetricCard
            label="Recent Trading Volume"
            value={`${Math.round(latest.recentVolume).toLocaleString()} u`}
            sublabel={`Buy ${Math.round(latest.recentBuyVolume)} · Sell ${Math.round(latest.recentSellVolume)} (W=${config.volumeWindow})`}
            accent="market"
          />
        </div>
      </section>

      {/* Primary Multi-Series Fair Price Chart */}
      <FairPriceComparisonChart history={analysisState.history} height={270} />

      {/* Historical Indicator Charts */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ImbalanceOfiChart history={analysisState.history} height={205} />
        <VolatilityMomentumChart history={analysisState.history} height={205} />
      </section>

      {/* Transparent Fair Price Attribution & Mathematical Formulation */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-6 rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800/70">
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Fair Price Signal Attribution
            </h3>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              Half-Spread ${attribution.halfSpread.toFixed(4)}
            </span>
          </div>

          <dl className="mt-3 space-y-2.5 text-xs font-mono tabular-nums">
            <div className="flex items-center justify-between">
              <dt className="font-sans text-slate-400">
                Base Anchor ({(attribution.normalizedMidWeight * 100).toFixed(0)}% Mid +{' '}
                {(attribution.normalizedMicroWeight * 100).toFixed(0)}% Micro)
              </dt>
              <dd className="text-slate-100">${attribution.baseAnchor.toFixed(5)}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="font-sans text-slate-400">
                OBI Adjustment (α={config.imbalanceAlpha.toFixed(2)} × {attribution.normalizedImbalance.toFixed(2)})
              </dt>
              <dd
                className={
                  attribution.imbalanceAdjustment >= 0 ? 'text-emerald-400' : 'text-red-400'
                }
              >
                {attribution.imbalanceAdjustment >= 0 ? '+' : ''}
                {attribution.imbalanceAdjustment.toFixed(5)}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="font-sans text-slate-400">
                Momentum Adjustment (β={config.momentumBeta.toFixed(2)} × {attribution.normalizedMomentum.toFixed(2)})
              </dt>
              <dd
                className={
                  attribution.momentumAdjustment >= 0 ? 'text-emerald-400' : 'text-red-400'
                }
              >
                {attribution.momentumAdjustment >= 0 ? '+' : ''}
                {attribution.momentumAdjustment.toFixed(5)}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="font-sans text-slate-400">
                OFI Adjustment (γ={config.ofiGamma.toFixed(2)} × {attribution.normalizedOfi.toFixed(2)})
              </dt>
              <dd
                className={attribution.ofiAdjustment >= 0 ? 'text-emerald-400' : 'text-red-400'}
              >
                {attribution.ofiAdjustment >= 0 ? '+' : ''}
                {attribution.ofiAdjustment.toFixed(5)}
              </dd>
            </div>
            <div className="pt-2.5 border-t border-slate-800/70 flex items-center justify-between font-semibold">
              <dt className="font-sans text-slate-200">
                Estimated Fair Price {attribution.wasClamped ? '(Clamped)' : ''}
              </dt>
              <dd className="text-emerald-400">${attribution.fairPrice.toFixed(5)}</dd>
            </div>
          </dl>
        </div>

        <div className="xl:col-span-6 rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800/70">
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Mathematical Formulation
            </h3>
            <span className="text-xs text-slate-500">Zero hidden constants</span>
          </div>

          <div className="mt-3 space-y-2.5 text-xs text-slate-300 leading-relaxed">
            <div className="rounded bg-[#070B14] border border-slate-800/70 px-3 py-2 font-mono text-[11px] text-slate-200">
              P_anchor = w_mid · P_mid + w_micro · P_micro
            </div>
            <div className="rounded bg-[#070B14] border border-slate-800/70 px-3 py-2 font-mono text-[11px] text-slate-200">
              P_fair = P_anchor + clamp(α·OBI + β·tanh(Mom/σ_scale) + γ·OFI_norm, ±{config.maxFairAdjustmentHalfSpreads}) · (Spread / 2)
            </div>
            <p className="text-slate-400">
              All microstructure signals are explicitly normalized onto dimensionless [-1, +1]
              scales before spread-scaled combination, ensuring stability across arbitrary price
              magnitudes, volatility regimes, and zero-liquidity edge cases.
            </p>
          </div>
        </div>
      </section>

      {/* Live Synthetic Market Trades */}
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800/70">
          <h3 className="font-display text-sm font-semibold text-slate-100">
            Recent Synthetic Market Trades ({marketState.stats.totalTrades})
          </h3>
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            Total Buy {marketState.stats.buyVolume.toLocaleString()} · Sell{' '}
            {marketState.stats.sellVolume.toLocaleString()}
          </span>
        </div>
        <div className="mt-2">
          <DataTable
            columns={marketTradeColumns}
            rows={marketState.recentTrades.slice(0, 20)}
            rowKey={(r) => r.id}
            compact
            emptyMessage="No synthetic market trades yet. Start or step the simulator in Live Simulator."
          />
        </div>
      </div>
    </div>
  );
}
