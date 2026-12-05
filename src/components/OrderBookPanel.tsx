import type { OrderBookSnapshot } from '../engine/types.ts';

interface OrderBookPanelProps {
  orderBook: OrderBookSnapshot;
  maxLevels?: number;
  title?: string;
}

export function OrderBookPanel({
  orderBook,
  maxLevels = 10,
  title = 'L2 Limit Order Book',
}: OrderBookPanelProps) {
  const bids = orderBook.bids.slice(0, maxLevels);
  const asks = orderBook.asks.slice(0, maxLevels);

  const maxSize = Math.max(
    ...bids.map((b) => b.size),
    ...asks.map((a) => a.size),
    1
  );

  // Cumulative sizes for institutional depth readout
  let bidCum = 0;
  const bidsWithCum = bids.map((b) => {
    bidCum += b.size;
    return { ...b, cumulative: bidCum };
  });

  let askCum = 0;
  const asksWithCum = asks.map((a) => {
    askCum += a.size;
    return { ...a, cumulative: askCum };
  });

  return (
    <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-800/70">
        <div className="flex items-baseline gap-2">
          <h3 className="font-display text-sm font-semibold text-slate-100">{title}</h3>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="font-mono text-xs text-blue-400 tabular-nums">
            {orderBook.symbol}
          </span>
        </div>

        <div className="flex items-center gap-3 font-mono text-xs tabular-nums text-slate-400">
          <span>
            Mid <span className="text-slate-100">${orderBook.midPrice.toFixed(2)}</span>
          </span>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <span>
            Spread{' '}
            <span className="text-blue-400">
              ${orderBook.spread.toFixed(2)} ({orderBook.spreadBps.toFixed(1)} bps)
            </span>
          </span>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <span>
            OBI{' '}
            <span
              className={
                orderBook.imbalance > 0
                  ? 'text-emerald-400'
                  : orderBook.imbalance < 0
                    ? 'text-red-400'
                    : 'text-slate-300'
              }
            >
              {orderBook.imbalance >= 0 ? '+' : ''}
              {(orderBook.imbalance * 100).toFixed(1)}%
            </span>
          </span>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* Bid Ladder */}
        <div>
          <div className="grid grid-cols-4 pb-1.5 mb-1.5 border-b border-slate-800/70 text-[11px] font-medium text-slate-500">
            <span>Bid Price</span>
            <span className="text-right">Size</span>
            <span className="text-right">Cum.</span>
            <span className="text-right">Orders</span>
          </div>
          <div className="space-y-1 font-mono text-xs tabular-nums">
            {bidsWithCum.map((lvl) => (
              <div
                key={lvl.price}
                className="relative grid grid-cols-4 items-center px-2 py-1 rounded"
              >
                <div
                  className="pointer-events-none absolute inset-y-0 right-0 rounded bg-emerald-500/12 transition-all duration-150"
                  style={{ width: `${Math.min(100, (lvl.size / maxSize) * 100)}%` }}
                />
                <span className="relative text-emerald-400 font-medium">
                  ${lvl.price.toFixed(2)}
                </span>
                <span className="relative text-right text-slate-200">{lvl.size}</span>
                <span className="relative text-right text-slate-400">{lvl.cumulative}</span>
                <span className="relative text-right text-slate-500">{lvl.orderCount}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Ask Ladder */}
        <div>
          <div className="grid grid-cols-4 pb-1.5 mb-1.5 border-b border-slate-800/70 text-[11px] font-medium text-slate-500">
            <span>Ask Price</span>
            <span className="text-right">Size</span>
            <span className="text-right">Cum.</span>
            <span className="text-right">Orders</span>
          </div>
          <div className="space-y-1 font-mono text-xs tabular-nums">
            {asksWithCum.map((lvl) => (
              <div
                key={lvl.price}
                className="relative grid grid-cols-4 items-center px-2 py-1 rounded"
              >
                <div
                  className="pointer-events-none absolute inset-y-0 left-0 rounded bg-red-500/12 transition-all duration-150"
                  style={{ width: `${Math.min(100, (lvl.size / maxSize) * 100)}%` }}
                />
                <span className="relative text-red-400 font-medium">
                  ${lvl.price.toFixed(2)}
                </span>
                <span className="relative text-right text-slate-200">{lvl.size}</span>
                <span className="relative text-right text-slate-400">{lvl.cumulative}</span>
                <span className="relative text-right text-slate-500">{lvl.orderCount}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-3 pt-2.5 border-t border-slate-800/70 flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
        <span>Seq #{orderBook.sequence}</span>
        <span>Updated {orderBook.timestamp}</span>
      </div>
    </div>
  );
}
