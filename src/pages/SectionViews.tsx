import type {
  ActiveQuote,
  MarketSimulatorState,
  NavSectionId,
  TradingAgentState,
} from '../engine/types.ts';
import { DataTable, type DataTableColumn } from '../components/DataTable.tsx';
import { MetricCard } from '../components/MetricCard.tsx';
import { OrderBookPanel } from '../components/OrderBookPanel.tsx';
import { StatusIndicator } from '../components/StatusIndicator.tsx';

interface SectionViewProps {
  marketState: MarketSimulatorState;
  strategyState: TradingAgentState;
  onNavigate: (section: NavSectionId) => void;
}

export function SectionViews({
  marketState,
  strategyState,
  onNavigate,
}: SectionViewProps) {
  const book = marketState.orderBook;

  const quoteColumns: DataTableColumn<ActiveQuote>[] = [
    {
      key: 'id',
      header: 'Order ID',
      render: (r) => <span className="font-mono text-slate-300">{r.id}</span>,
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
          {r.side === 'BUY' ? 'BID' : 'ASK'}
        </span>
      ),
    },
    {
      key: 'price',
      header: 'Agent Price',
      align: 'right',
      render: (r) => <span className="text-slate-100">${r.price.toFixed(2)}</span>,
    },
    {
      key: 'size',
      header: 'Size',
      align: 'right',
      render: (r) => <span className="text-slate-200">{r.size} u</span>,
    },
    {
      key: 'offset',
      header: 'Offset vs Mid',
      align: 'right',
      render: (r) => (
        <span className="text-blue-400">
          {r.offsetBps >= 0 ? '+' : ''}
          {r.offsetBps.toFixed(2)} bps
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      align: 'right',
      render: (r) => (
        <span className="text-slate-400">{r.status === 'OPEN' ? 'Resting' : 'Partial'}</span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0D1321] px-4 py-3">
        <StatusIndicator
          tone={marketState.runState === 'RUNNING' ? 'positive' : 'info'}
          label={`Simulated L2 Limit Order Book · ${marketState.runState}`}
          detail={`Scenario: ${marketState.config.scenario} · Step ${marketState.step} · ${book.bids.length} Bid / ${book.asks.length} Ask Levels`}
        />
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('live-simulator')}
            className="text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors whitespace-nowrap"
          >
            Simulator Controls
          </button>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <button
            type="button"
            onClick={() => onNavigate('trading-strategy')}
            className="text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors whitespace-nowrap"
          >
            Strategy Quotes
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Mid Price"
          value={`$${book.midPrice.toFixed(2)}`}
          sublabel={`Ref $${marketState.referencePrice.toFixed(2)} · Fair $${strategyState.latestDecision.fairPrice.toFixed(4)}`}
          accent="market"
        />
        <MetricCard
          label="Inside Spread"
          value={`$${book.spread.toFixed(2)}`}
          sublabel={`${book.spreadBps.toFixed(2)} bps · BBO $${book.bids[0]?.price.toFixed(2)} / $${book.asks[0]?.price.toFixed(2)}`}
          accent="market"
        />
        <MetricCard
          label="Order-Book Imbalance"
          value={`${book.imbalance >= 0 ? '+' : ''}${(book.imbalance * 100).toFixed(1)}%`}
          sublabel="Top-5 bid/ask depth ratio"
          accent={book.imbalance >= 0 ? 'positive' : 'negative'}
        />
        <MetricCard
          label="Agent Resting Quotes"
          value={String(strategyState.activeQuotes.length)}
          sublabel={`Book Seq #${book.sequence} · ${book.timestamp}`}
        />
      </div>

      <OrderBookPanel
        orderBook={book}
        maxLevels={10}
        title="Simulated L2 Order Book Depth (10 Levels)"
      />

      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-3">
        <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-slate-800/70">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-100">
              YubiMM Agent Resting Quotes on Book
            </h2>
            <p className="text-xs text-slate-400">
              Live limit orders posted by the adaptive market-making agent relative to market mid-price.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            Mode: {strategyState.config.mode}
          </span>
        </div>

        <DataTable
          columns={quoteColumns}
          rows={strategyState.activeQuotes}
          rowKey={(r) => r.id}
          compact
          emptyMessage="No active agent quotes resting on the book."
        />
      </div>
    </div>
  );
}
