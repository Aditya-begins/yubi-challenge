import { useEffect, useRef, useState } from 'react';
import type { ComparisonHistoryPoint } from '../engine/types.ts';

function useContainerWidth(defaultWidth = 520) {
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

function fmtCurrency(val: number): string {
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}$${Math.abs(val).toFixed(2)}`;
}

interface ComparisonChartProps {
  data: ComparisonHistoryPoint[];
  height?: number;
}

export function StrategyEquityComparisonChart({ data, height = 225 }: ComparisonChartProps) {
  const { ref, width } = useContainerWidth(560);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
        <div className="flex items-baseline gap-2 pb-3 border-b border-slate-800/70">
          <h3 className="font-display text-sm font-semibold text-slate-100">
            Net P&amp;L: Adaptive Agent vs. Fixed-Spread Baseline
          </h3>
        </div>
        <div className="flex h-48 items-center justify-center text-xs text-slate-500">
          Run or step the simulator to compare live strategy performance.
        </div>
      </div>
    );
  }

  const pad = { top: 14, right: 62, bottom: 26, left: 10 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const vals = data.flatMap((d) => [d.agentNetPnl, d.baselineNetPnl, 0]);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const span = Math.max(5, (rawMax - rawMin) * 0.16);
  const minY = rawMin - span;
  const maxY = rawMax + span;

  const xFor = (i: number) =>
    pad.left + (data.length === 1 ? plotW / 2 : (i / (data.length - 1)) * plotW);
  const yFor = (v: number) => pad.top + ((maxY - v) / (maxY - minY)) * plotH;

  const agentPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(d.agentNetPnl).toFixed(1)}`)
    .join(' ');
  const baselinePath = data
    .map(
      (d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(d.baselineNetPnl).toFixed(1)}`
    )
    .join(' ');

  const yTicks = [maxY, (maxY + minY) / 2, 0, minY].filter(
    (v, idx, arr) => arr.findIndex((x) => Math.abs(x - v) < Math.max(0.5, span * 0.15)) === idx
  );
  const active = hoverIdx !== null ? data[hoverIdx] : data[data.length - 1];
  const delta = active.agentNetPnl - active.baselineNetPnl;

  return (
    <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-800/70">
        <div className="flex flex-wrap items-baseline gap-2">
          <h3 className="font-display text-sm font-semibold text-slate-100">
            Cumulative Net P&amp;L Comparison
          </h3>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="text-xs text-slate-500">Same market tape</span>
        </div>
        <div className="font-mono text-xs tabular-nums flex flex-wrap items-center gap-3">
          <span className="text-emerald-400">
            Adaptive {fmtCurrency(active.agentNetPnl)}
          </span>
          <span className="text-amber-400">
            Baseline {fmtCurrency(active.baselineNetPnl)}
          </span>
          <span className={delta >= 0 ? 'text-blue-400' : 'text-red-400'}>
            Edge {fmtCurrency(delta)}
          </span>
        </div>
      </div>

      <div ref={ref} className="mt-3 w-full select-none">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="Adaptive agent versus fixed-spread baseline cumulative net P&L chart"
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
            const isZero = Math.abs(tick) < 0.01;
            return (
              <g key={i}>
                <line
                  x1={pad.left}
                  x2={width - pad.right}
                  y1={y}
                  y2={y}
                  stroke={isZero ? '#334155' : '#1E293B'}
                  strokeWidth={isZero ? 1.25 : 1}
                />
                <text
                  x={width - pad.right + 8}
                  y={y + 3.5}
                  fill="#64748B"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick >= 0 ? `+$${tick.toFixed(0)}` : `-$${Math.abs(tick).toFixed(0)}`}
                </text>
              </g>
            );
          })}

          <path
            d={baselinePath}
            fill="none"
            stroke="#F59E0B"
            strokeWidth={1.6}
            strokeDasharray="4 3"
          />
          <path d={agentPath} fill="none" stroke="#10B981" strokeWidth={2.1} />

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
                cy={yFor(data[hoverIdx].agentNetPnl)}
                r={3.5}
                fill="#10B981"
                stroke="#070B14"
                strokeWidth={1.5}
              />
              <circle
                cx={xFor(hoverIdx)}
                cy={yFor(data[hoverIdx].baselineNetPnl)}
                r={3}
                fill="#F59E0B"
                stroke="#070B14"
                strokeWidth={1.5}
              />
            </g>
          )}
        </svg>
      </div>

      <div className="mt-2 flex items-center gap-4 text-[11px] text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-3.5 bg-emerald-400 inline-block" />
          YubiMM Adaptive Agent
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-3.5 border-t border-dashed border-amber-400 inline-block" />
          Fixed-Spread Baseline
        </span>
      </div>
    </div>
  );
}

interface InventoryComparisonProps extends ComparisonChartProps {
  maxLongLimit: number;
  maxShortLimit: number;
}

export function StrategyInventoryComparisonChart({
  data,
  maxLongLimit,
  maxShortLimit,
  height = 225,
}: InventoryComparisonProps) {
  const { ref, width } = useContainerWidth(560);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
        <div className="flex items-baseline gap-2 pb-3 border-b border-slate-800/70">
          <h3 className="font-display text-sm font-semibold text-slate-100">
            Inventory Exposure Comparison
          </h3>
        </div>
        <div className="flex h-48 items-center justify-center text-xs text-slate-500">
          No inventory observations yet.
        </div>
      </div>
    );
  }

  const pad = { top: 14, right: 56, bottom: 26, left: 10 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxDataAbs = Math.max(
    maxLongLimit,
    maxShortLimit,
    ...data.flatMap((d) => [Math.abs(d.agentInventory), Math.abs(d.baselineInventory)])
  );
  const bound = Math.max(50, Math.ceil(maxDataAbs * 1.15));
  const minY = -bound;
  const maxY = bound;

  const xFor = (i: number) =>
    pad.left + (data.length === 1 ? plotW / 2 : (i / (data.length - 1)) * plotW);
  const yFor = (v: number) => pad.top + ((maxY - v) / (maxY - minY)) * plotH;

  const agentPath = data
    .map(
      (d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(d.agentInventory).toFixed(1)}`
    )
    .join(' ');
  const baselinePath = data
    .map(
      (d, i) =>
        `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(d.baselineInventory).toFixed(1)}`
    )
    .join(' ');

  const active = hoverIdx !== null ? data[hoverIdx] : data[data.length - 1];

  return (
    <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-800/70">
        <div className="flex flex-wrap items-baseline gap-2">
          <h3 className="font-display text-sm font-semibold text-slate-100">
            Inventory Exposure Comparison
          </h3>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="text-xs text-slate-500">
            Limits +{maxLongLimit} / -{maxShortLimit}
          </span>
        </div>
        <div className="font-mono text-xs tabular-nums flex items-center gap-3">
          <span className="text-blue-400">
            Adaptive {active.agentInventory >= 0 ? '+' : ''}
            {active.agentInventory}
          </span>
          <span className="text-slate-400">
            Baseline {active.baselineInventory >= 0 ? '+' : ''}
            {active.baselineInventory}
          </span>
        </div>
      </div>

      <div ref={ref} className="mt-3 w-full select-none">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="Adaptive agent versus fixed-spread baseline inventory exposure chart"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = e.clientX - rect.left - pad.left;
            const ratio = Math.max(0, Math.min(1, relX / plotW));
            setHoverIdx(Math.round(ratio * (data.length - 1)));
          }}
        >
          {[maxLongLimit, 0, -maxShortLimit].map((tick, i) => {
            const y = yFor(tick);
            const isZero = tick === 0;
            return (
              <g key={i}>
                <line
                  x1={pad.left}
                  x2={width - pad.right}
                  y1={y}
                  y2={y}
                  stroke={isZero ? '#334155' : 'rgba(239, 68, 68, 0.35)'}
                  strokeWidth={isZero ? 1.25 : 1}
                  strokeDasharray={isZero ? undefined : '3 3'}
                />
                <text
                  x={width - pad.right + 8}
                  y={y + 3.5}
                  fill={isZero ? '#64748B' : '#94A3B8'}
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick > 0 ? `+${tick}` : tick}
                </text>
              </g>
            );
          })}

          <path
            d={baselinePath}
            fill="none"
            stroke="#94A3B8"
            strokeWidth={1.5}
            strokeDasharray="4 3"
          />
          <path d={agentPath} fill="none" stroke="#3B82F6" strokeWidth={2.1} />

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
                cy={yFor(data[hoverIdx].agentInventory)}
                r={3.5}
                fill="#3B82F6"
                stroke="#070B14"
                strokeWidth={1.5}
              />
              <circle
                cx={xFor(hoverIdx)}
                cy={yFor(data[hoverIdx].baselineInventory)}
                r={3}
                fill="#94A3B8"
                stroke="#070B14"
                strokeWidth={1.5}
              />
            </g>
          )}
        </svg>
      </div>

      <div className="mt-2 flex items-center gap-4 text-[11px] text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-3.5 bg-blue-500 inline-block" />
          YubiMM Inventory-Skewed Position
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-3.5 border-t border-dashed border-slate-400 inline-block" />
          Fixed-Spread Baseline Position
        </span>
      </div>
    </div>
  );
}
