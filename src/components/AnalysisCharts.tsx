import { useEffect, useRef, useState } from 'react';
import type { MarketAnalysisPoint } from '../engine/types.ts';

function useContainerWidth(defaultWidth = 540) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(defaultWidth);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      setWidth(Math.max(260, Math.floor(el.getBoundingClientRect().width)));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return { ref, width };
}

interface FairPriceComparisonChartProps {
  history: MarketAnalysisPoint[];
  height?: number;
}

/**
 * Multi-series price chart comparing Mid-Price, Microprice, and Estimated Fair Price
 * inside the live bid-ask spread channel.
 */
export function FairPriceComparisonChart({
  history,
  height = 260,
}: FairPriceComparisonChartProps) {
  const { ref, width } = useContainerWidth(680);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (history.length === 0) {
    return (
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
        <div className="text-sm font-semibold text-slate-100">
          Mid-Price vs. Microprice vs. Estimated Fair Price
        </div>
        <div className="flex h-48 items-center justify-center text-xs text-slate-500">
          No analysis observations available yet.
        </div>
      </div>
    );
  }

  const pad = { top: 16, right: 64, bottom: 26, left: 10 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const allVals = history.flatMap((d) => [
    d.bestBid,
    d.bestAsk,
    d.midPrice,
    d.microPrice,
    d.fairPrice,
  ]);
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const margin = Math.max(0.015, (rawMax - rawMin) * 0.14);
  const minY = rawMin - margin;
  const maxY = rawMax + margin;

  const xFor = (i: number) =>
    pad.left + (history.length === 1 ? plotW / 2 : (i / (history.length - 1)) * plotW);
  const yFor = (val: number) => pad.top + ((maxY - val) / (maxY - minY)) * plotH;

  const buildPath = (fn: (d: MarketAnalysisPoint) => number) =>
    history
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(fn(d)).toFixed(1)}`)
      .join(' ');

  const midPath = buildPath((d) => d.midPrice);
  const microPath = buildPath((d) => d.microPrice);
  const fairPath = buildPath((d) => d.fairPrice);

  const spreadBand = [
    ...history.map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(d.bestAsk).toFixed(1)}`),
    ...[...history]
      .reverse()
      .map((d, revI) => {
        const origI = history.length - 1 - revI;
        return `L ${xFor(origI).toFixed(1)} ${yFor(d.bestBid).toFixed(1)}`;
      }),
    'Z',
  ].join(' ');

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => maxY - t * (maxY - minY));
  const pt = hoverIdx !== null ? history[hoverIdx] : history[history.length - 1];

  return (
    <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/70">
        <div className="flex flex-wrap items-baseline gap-2">
          <h3 className="font-display text-sm font-semibold text-slate-100">
            Fair Price Estimation vs. Mid-Price & Microprice
          </h3>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="text-xs text-slate-500">{history.length} observations</span>
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums">
          <span className="text-slate-400">{pt.timestamp.slice(0, 8)}</span>
          <span className="text-blue-400">Mid ${pt.midPrice.toFixed(4)}</span>
          <span className="text-amber-300">Micro ${pt.microPrice.toFixed(4)}</span>
          <span className="text-emerald-400 font-semibold">Fair ${pt.fairPrice.toFixed(4)}</span>
        </div>
      </div>

      <div ref={ref} className="mt-3 w-full select-none">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="Mid-price, microprice, and estimated fair price comparison chart"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = e.clientX - rect.left - pad.left;
            const ratio = Math.max(0, Math.min(1, relX / plotW));
            setHoverIdx(Math.round(ratio * (history.length - 1)));
          }}
        >
          {yTicks.map((tick, idx) => {
            const y = yFor(tick);
            return (
              <g key={idx}>
                <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="#1E293B" strokeWidth={1} />
                <text
                  x={width - pad.right + 8}
                  y={y + 3.5}
                  fill="#64748B"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick.toFixed(3)}
                </text>
              </g>
            );
          })}

          <path d={spreadBand} fill="rgba(59, 130, 246, 0.08)" />
          <path d={midPath} fill="none" stroke="#3B82F6" strokeWidth={1.6} />
          <path d={microPath} fill="none" stroke="#FBBF24" strokeWidth={1.4} strokeDasharray="3 2" />
          <path d={fairPath} fill="none" stroke="#10B981" strokeWidth={2.2} />

          {[0, Math.floor(history.length / 2), history.length - 1]
            .filter((v, idx, arr) => arr.indexOf(v) === idx)
            .map((idx) => (
              <text
                key={idx}
                x={xFor(idx)}
                y={height - 6}
                textAnchor={idx === 0 ? 'start' : idx === history.length - 1 ? 'end' : 'middle'}
                fill="#64748B"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {history[idx].timestamp.slice(0, 8)}
              </text>
            ))}

          {hoverIdx !== null && (
            <g>
              <line
                x1={xFor(hoverIdx)}
                x2={xFor(hoverIdx)}
                y1={pad.top}
                y2={height - pad.bottom}
                stroke="#475569"
                strokeDasharray="3 3"
              />
              <circle
                cx={xFor(hoverIdx)}
                cy={yFor(history[hoverIdx].fairPrice)}
                r={3.5}
                fill="#10B981"
                stroke="#070B14"
                strokeWidth={1.5}
              />
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}

interface OscillatorChartProps {
  history: MarketAnalysisPoint[];
  height?: number;
}

/**
 * Normalized Order-Book Imbalance & Order Flow Imbalance oscillator in [-1, +1].
 */
export function ImbalanceOfiChart({ history, height = 195 }: OscillatorChartProps) {
  const { ref, width } = useContainerWidth(460);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (history.length === 0) return null;

  const pad = { top: 14, right: 48, bottom: 24, left: 10 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const xFor = (i: number) =>
    pad.left + (history.length === 1 ? plotW / 2 : (i / (history.length - 1)) * plotW);
  const yFor = (val: number) => pad.top + ((1 - Math.max(-1, Math.min(1, val))) / 2) * plotH;

  const obiPath = history
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(d.orderBookImbalance).toFixed(1)}`)
    .join(' ');
  const ofiPath = history
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(d.normalizedOfi).toFixed(1)}`)
    .join(' ');

  const pt = hoverIdx !== null ? history[hoverIdx] : history[history.length - 1];

  return (
    <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-800/70">
        <div className="flex items-baseline gap-2">
          <h3 className="font-display text-sm font-semibold text-slate-100">
            Order-Book & Order Flow Imbalance
          </h3>
          <span className="text-xs text-slate-500">Normalized [-1, +1]</span>
        </div>
        <div className="font-mono text-xs tabular-nums flex items-center gap-3">
          <span className="text-blue-400">
            OBI {pt.orderBookImbalance >= 0 ? '+' : ''}
            {pt.orderBookImbalance.toFixed(2)}
          </span>
          <span className="text-emerald-400">
            OFI {pt.normalizedOfi >= 0 ? '+' : ''}
            {pt.normalizedOfi.toFixed(2)}
          </span>
        </div>
      </div>

      <div ref={ref} className="mt-3 w-full select-none">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="Normalized order book imbalance and order flow imbalance history chart"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left - pad.left) / plotW));
            setHoverIdx(Math.round(ratio * (history.length - 1)));
          }}
        >
          {[1, 0, -1].map((tick) => {
            const y = yFor(tick);
            return (
              <g key={tick}>
                <line
                  x1={pad.left}
                  x2={width - pad.right}
                  y1={y}
                  y2={y}
                  stroke={tick === 0 ? '#334155' : '#1E293B'}
                  strokeWidth={tick === 0 ? 1.25 : 1}
                />
                <text
                  x={width - pad.right + 8}
                  y={y + 3.5}
                  fill="#64748B"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick > 0 ? '+1.0' : tick < 0 ? '-1.0' : '0.0'}
                </text>
              </g>
            );
          })}

          <path d={obiPath} fill="none" stroke="#3B82F6" strokeWidth={1.75} />
          <path d={ofiPath} fill="none" stroke="#10B981" strokeWidth={1.75} strokeDasharray="4 2" />

          {hoverIdx !== null && (
            <line
              x1={xFor(hoverIdx)}
              x2={xFor(hoverIdx)}
              y1={pad.top}
              y2={height - pad.bottom}
              stroke="#475569"
              strokeDasharray="3 3"
            />
          )}
        </svg>
      </div>
    </div>
  );
}

/**
 * Short-Term Volatility (bps) & Momentum (bps) historical chart.
 */
export function VolatilityMomentumChart({ history, height = 195 }: OscillatorChartProps) {
  const { ref, width } = useContainerWidth(460);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [mode, setMode] = useState<'volatility' | 'momentum'>('volatility');

  if (history.length === 0) return null;

  const pad = { top: 14, right: 54, bottom: 24, left: 10 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const values = history.map((d) =>
    mode === 'volatility' ? d.shortTermVolatilityBps : d.priceMomentumBps
  );
  const rawMin = mode === 'volatility' ? 0 : Math.min(0, ...values);
  const rawMax = Math.max(mode === 'volatility' ? 5 : 2, ...values);
  const span = Math.max(1, rawMax - rawMin);
  const minY = mode === 'volatility' ? 0 : rawMin - span * 0.12;
  const maxY = rawMax + span * 0.12;

  const xFor = (i: number) =>
    pad.left + (history.length === 1 ? plotW / 2 : (i / (history.length - 1)) * plotW);
  const yFor = (val: number) => pad.top + ((maxY - val) / (maxY - minY)) * plotH;

  const linePath = values
    .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(v).toFixed(1)}`)
    .join(' ');

  const pt = hoverIdx !== null ? history[hoverIdx] : history[history.length - 1];
  const stroke =
    mode === 'volatility'
      ? '#F59E0B'
      : pt.priceMomentumBps >= 0
        ? '#10B981'
        : '#EF4444';

  const yTicks = mode === 'volatility' ? [maxY, maxY / 2, 0] : [maxY, 0, minY];

  return (
    <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/70">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-md bg-[#070B14] p-0.5 border border-slate-800/80">
            <button
              type="button"
              onClick={() => setMode('volatility')}
              className={`rounded px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                mode === 'volatility' ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Volatility
            </button>
            <button
              type="button"
              onClick={() => setMode('momentum')}
              className={`rounded px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                mode === 'momentum' ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Momentum
            </button>
          </div>
        </div>

        <div className="font-mono text-xs tabular-nums text-slate-300">
          {mode === 'volatility' ? (
            <span className="text-amber-400">{pt.shortTermVolatilityBps.toFixed(2)} bps</span>
          ) : (
            <span className={pt.priceMomentumBps >= 0 ? 'text-emerald-400' : 'text-red-400'}>
              {pt.priceMomentumBps >= 0 ? '+' : ''}
              {pt.priceMomentumBps.toFixed(2)} bps (norm {pt.normalizedMomentum >= 0 ? '+' : ''}
              {pt.normalizedMomentum.toFixed(2)})
            </span>
          )}
        </div>
      </div>

      <div ref={ref} className="mt-3 w-full select-none">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="Short-term volatility and price momentum historical chart"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left - pad.left) / plotW));
            setHoverIdx(Math.round(ratio * (history.length - 1)));
          }}
        >
          {yTicks.map((tick, idx) => {
            const y = yFor(tick);
            return (
              <g key={idx}>
                <line
                  x1={pad.left}
                  x2={width - pad.right}
                  y1={y}
                  y2={y}
                  stroke={Math.abs(tick) < 0.01 ? '#334155' : '#1E293B'}
                  strokeWidth={Math.abs(tick) < 0.01 ? 1.25 : 1}
                />
                <text
                  x={width - pad.right + 8}
                  y={y + 3.5}
                  fill="#64748B"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick.toFixed(1)}
                </text>
              </g>
            );
          })}

          <path d={linePath} fill="none" stroke={stroke} strokeWidth={2} />

          {hoverIdx !== null && (
            <line
              x1={xFor(hoverIdx)}
              x2={xFor(hoverIdx)}
              y1={pad.top}
              y2={height - pad.bottom}
              stroke="#475569"
              strokeDasharray="3 3"
            />
          )}
        </svg>
      </div>
    </div>
  );
}
