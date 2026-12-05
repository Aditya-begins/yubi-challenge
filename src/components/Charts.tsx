import { useEffect, useRef, useState } from 'react';
import type { EquityPoint, InventoryPoint, MarketPricePoint } from '../engine/types.ts';

function useContainerWidth(defaultWidth = 560) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(defaultWidth);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const update = () => {
      const next = Math.max(260, Math.floor(el.getBoundingClientRect().width));
      setWidth(next);
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return { ref, width };
}

interface ChartHeaderProps {
  title: string;
  subtitle: string;
  readout?: string;
}

function ChartHeader({ title, subtitle, readout }: ChartHeaderProps) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-800/70">
      <div className="flex flex-wrap items-baseline gap-2 min-w-0">
        <h3 className="font-display text-sm font-semibold text-slate-100">{title}</h3>
        <span className="text-slate-700" aria-hidden="true">
          ·
        </span>
        <span className="text-xs text-slate-500">{subtitle}</span>
      </div>
      {readout && (
        <div className="font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
          {readout}
        </div>
      )}
    </div>
  );
}

interface MarketPriceChartProps {
  data: MarketPricePoint[];
  height?: number;
  title?: string;
  subtitle?: string;
  fairSeriesLabel?: string;
}

export function MarketPriceChart({
  data,
  height = 230,
  title = 'Market Price & Fair Value',
  subtitle = 'Live synthetic series',
  fairSeriesLabel = 'Fair Value',
}: MarketPriceChartProps) {
  const { ref, width } = useContainerWidth(640);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showFairValue, setShowFairValue] = useState(true);

  if (data.length === 0) {
    return (
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
        <ChartHeader title={title} subtitle={subtitle} />
        <div className="flex h-48 items-center justify-center text-xs text-slate-500">
          No market price observations loaded.
        </div>
      </div>
    );
  }

  const pad = { top: 16, right: 58, bottom: 26, left: 10 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const allPrices = data.flatMap((d) => [d.bestBid, d.bestAsk, d.midPrice, d.fairPrice]);
  const rawMin = Math.min(...allPrices);
  const rawMax = Math.max(...allPrices);
  const rangePad = Math.max(0.02, (rawMax - rawMin) * 0.14);
  const minY = rawMin - rangePad;
  const maxY = rawMax + rangePad;

  const xFor = (i: number) =>
    pad.left + (data.length === 1 ? plotW / 2 : (i / (data.length - 1)) * plotW);
  const yFor = (val: number) => pad.top + ((maxY - val) / (maxY - minY)) * plotH;

  const midPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(d.midPrice).toFixed(1)}`)
    .join(' ');

  const fairPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(d.fairPrice).toFixed(1)}`)
    .join(' ');

  const spreadBandPath = [
    ...data.map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(d.bestAsk).toFixed(1)}`),
    ...[...data]
      .reverse()
      .map((d, revI) => {
        const origI = data.length - 1 - revI;
        return `L ${xFor(origI).toFixed(1)} ${yFor(d.bestBid).toFixed(1)}`;
      }),
    'Z',
  ].join(' ');

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => maxY - t * (maxY - minY));
  const activePoint = hoverIdx !== null ? data[hoverIdx] : data[data.length - 1];

  return (
    <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/70">
        <div className="flex flex-wrap items-baseline gap-2">
          <h3 className="font-display text-sm font-semibold text-slate-100">{title}</h3>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="text-xs text-slate-500">{subtitle}</span>
        </div>

        <div className="flex items-center gap-4 text-xs">
          <button
            type="button"
            onClick={() => setShowFairValue((v) => !v)}
            className={`text-xs transition-colors whitespace-nowrap ${
              showFairValue ? 'text-sky-300' : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            {showFairValue ? `Hide ${fairSeriesLabel}` : `Show ${fairSeriesLabel}`}
          </button>
          <span className="font-mono text-slate-200 tabular-nums whitespace-nowrap">
            {activePoint.timestamp} · Mid {activePoint.midPrice.toFixed(2)} · Bid{' '}
            <span className="text-emerald-400">{activePoint.bestBid.toFixed(2)}</span> · Ask{' '}
            <span className="text-red-400">{activePoint.bestAsk.toFixed(2)}</span>
          </span>
        </div>
      </div>

      <div ref={ref} className="mt-3 w-full select-none">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="Market price and bid-ask spread preview chart"
          className="overflow-visible"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = e.clientX - rect.left - pad.left;
            const ratio = Math.max(0, Math.min(1, relX / plotW));
            setHoverIdx(Math.round(ratio * (data.length - 1)));
          }}
        >
          {/* Gridlines and right axis */}
          {yTicks.map((tick, i) => {
            const y = yFor(tick);
            return (
              <g key={i}>
                <line
                  x1={pad.left}
                  x2={width - pad.right}
                  y1={y}
                  y2={y}
                  stroke="#1E293B"
                  strokeWidth={1}
                />
                <text
                  x={width - pad.right + 8}
                  y={y + 3.5}
                  fill="#64748B"
                  fontSize="10.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick.toFixed(2)}
                </text>
              </g>
            );
          })}

          {/* Bid-ask channel */}
          <path d={spreadBandPath} fill="rgba(59, 130, 246, 0.10)" />

          {/* Mid-price line */}
          <path d={midPath} fill="none" stroke="#3B82F6" strokeWidth={2} />

          {/* Fair value estimate line */}
          {showFairValue && (
            <path
              d={fairPath}
              fill="none"
              stroke="#38BDF8"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
          )}

          {/* X-axis sparse timestamps */}
          {Array.from(new Set([0, Math.floor(data.length / 2), data.length - 1])).map((idx) => (
            <text
              key={idx}
              x={xFor(idx)}
              y={height - 6}
              textAnchor={idx === 0 ? 'start' : idx === data.length - 1 ? 'end' : 'middle'}
              fill="#64748B"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              {data[idx].timestamp}
            </text>
          ))}

          {/* Interactive crosshair */}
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
                cy={yFor(data[hoverIdx].midPrice)}
                r={3.5}
                fill="#3B82F6"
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

interface InventoryChartProps {
  data: InventoryPoint[];
  height?: number;
  subtitle?: string;
}

export function InventoryChart({
  data,
  height = 200,
  subtitle = 'Live adaptive agent',
}: InventoryChartProps) {
  const { ref, width } = useContainerWidth(420);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
        <ChartHeader title="Inventory Position" subtitle={subtitle} />
        <div className="flex h-44 items-center justify-center text-xs text-slate-500">
          No inventory history available.
        </div>
      </div>
    );
  }

  const pad = { top: 14, right: 52, bottom: 26, left: 10 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxAbs = Math.max(
    100,
    ...data.map((d) => Math.abs(d.position) * 1.25)
  );
  const yFor = (val: number) => pad.top + ((maxAbs - val) / (2 * maxAbs)) * plotH;
  const zeroY = yFor(0);
  const barSlot = plotW / data.length;
  const barW = Math.max(4, Math.min(20, barSlot * 0.58));

  const activePoint = hoverIdx !== null ? data[hoverIdx] : data[data.length - 1];
  const readout = `${activePoint.timestamp} · ${activePoint.position >= 0 ? '+' : ''}${activePoint.position} units (Limit ±${activePoint.limit})`;

  return (
    <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
      <ChartHeader
        title="Inventory Position"
        subtitle={subtitle}
        readout={readout}
      />

      <div ref={ref} className="mt-3 w-full select-none">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="Inventory position preview chart"
          onMouseLeave={() => setHoverIdx(null)}
        >
          {[maxAbs, 0, -maxAbs].map((tick, i) => {
            const y = yFor(tick);
            return (
              <g key={i}>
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
                  {tick > 0 ? `+${Math.round(tick)}` : Math.round(tick)}
                </text>
              </g>
            );
          })}

          {data.map((d, i) => {
            const cx = pad.left + i * barSlot + barSlot / 2;
            const y = yFor(d.position);
            const rectY = d.position >= 0 ? y : zeroY;
            const rectH = Math.max(2, Math.abs(y - zeroY));
            const isHovered = hoverIdx === i;
            const fill =
              d.position >= 0
                ? isHovered
                  ? '#34D399'
                  : '#10B981'
                : isHovered
                  ? '#F87171'
                  : '#EF4444';

            return (
              <g
                key={`${d.step}-${i}`}
                onMouseEnter={() => setHoverIdx(i)}
                className="cursor-crosshair"
              >
                <rect
                  x={cx - barSlot / 2}
                  y={pad.top}
                  width={barSlot}
                  height={plotH}
                  fill="transparent"
                />
                <rect
                  x={cx - barW / 2}
                  y={rectY}
                  width={barW}
                  height={rectH}
                  rx={1.5}
                  fill={fill}
                  fillOpacity={0.85}
                />
              </g>
            );
          })}

          {Array.from(new Set([0, Math.floor(data.length / 2), data.length - 1])).map((idx) => (
            <text
              key={idx}
              x={pad.left + idx * barSlot + barSlot / 2}
              y={height - 6}
              textAnchor={idx === 0 ? 'start' : idx === data.length - 1 ? 'end' : 'middle'}
              fill="#64748B"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              {data[idx].timestamp}
            </text>
          ))}
        </svg>
      </div>
    </div>
  );
}

interface EquityPnlChartProps {
  data: EquityPoint[];
  height?: number;
  subtitle?: string;
}

export function EquityPnlChart({
  data,
  height = 200,
  subtitle = 'Live mark-to-mid curve',
}: EquityPnlChartProps) {
  const { ref, width } = useContainerWidth(420);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
        <ChartHeader title="Equity / Cumulative P&L" subtitle={subtitle} />
        <div className="flex h-44 items-center justify-center text-xs text-slate-500">
          No P&L series available.
        </div>
      </div>
    );
  }

  const pad = { top: 14, right: 56, bottom: 26, left: 10 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const vals = data.flatMap((d) => [d.netPnl, d.realizedPnl, 0]);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const spread = Math.max(10, (rawMax - rawMin) * 0.14);
  const minY = rawMin - spread;
  const maxY = rawMax + spread;

  const xFor = (i: number) =>
    pad.left + (data.length === 1 ? plotW / 2 : (i / (data.length - 1)) * plotW);
  const yFor = (val: number) => pad.top + ((maxY - val) / (maxY - minY)) * plotH;

  const netPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(d.netPnl).toFixed(1)}`)
    .join(' ');
  const realizedPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(d.realizedPnl).toFixed(1)}`)
    .join(' ');

  const areaPath = `${netPath} L ${xFor(data.length - 1).toFixed(1)} ${yFor(0).toFixed(1)} L ${xFor(0).toFixed(1)} ${yFor(0).toFixed(1)} Z`;

  const activePoint = hoverIdx !== null ? data[hoverIdx] : data[data.length - 1];
  const isPositive = activePoint.netPnl >= 0;
  const strokeColor = isPositive ? '#10B981' : '#EF4444';
  const fillColor = isPositive ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)';
  const yTicks = [maxY, (maxY + minY) / 2, 0].filter(
    (v, idx, arr) => arr.findIndex((x) => Math.abs(x - v) < 1) === idx
  );

  const readout = `${activePoint.timestamp} · Net ${activePoint.netPnl >= 0 ? '+' : '-'}$${Math.abs(activePoint.netPnl).toFixed(2)} · Realized $${activePoint.realizedPnl.toFixed(2)}`;

  return (
    <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
      <ChartHeader
        title="Equity / Cumulative P&L"
        subtitle={subtitle}
        readout={readout}
      />

      <div ref={ref} className="mt-3 w-full select-none">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="Equity and cumulative P&L preview chart"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = e.clientX - rect.left - pad.left;
            const ratio = Math.max(0, Math.min(1, relX / plotW));
            setHoverIdx(Math.round(ratio * (data.length - 1)));
          }}
        >
          {yTicks.map((tick, i) => {
            const y = yFor(tick);
            return (
              <g key={i}>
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
                  {tick >= 0 ? `+$${Math.round(tick)}` : `-$${Math.abs(Math.round(tick))}`}
                </text>
              </g>
            );
          })}

          <path d={areaPath} fill={fillColor} />
          <path d={realizedPath} fill="none" stroke="#64748B" strokeWidth={1.25} strokeDasharray="3 3" />
          <path d={netPath} fill="none" stroke={strokeColor} strokeWidth={2} />

          {Array.from(new Set([0, Math.floor(data.length / 2), data.length - 1])).map((idx) => (
            <text
              key={idx}
              x={xFor(idx)}
              y={height - 6}
              textAnchor={idx === 0 ? 'start' : idx === data.length - 1 ? 'end' : 'middle'}
              fill="#64748B"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              {data[idx].timestamp}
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
                cy={yFor(data[hoverIdx].netPnl)}
                r={3.5}
                fill={strokeColor}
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
