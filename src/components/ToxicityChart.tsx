import { useEffect, useRef, useState } from 'react';
import type { AdverseSelectionConfig, ToxicityHistoryPoint } from '../engine/types.ts';

function useContainerWidth(defaultWidth = 560) {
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

interface ToxicityChartProps {
  data: ToxicityHistoryPoint[];
  config: AdverseSelectionConfig;
  height?: number;
}

export function ToxicityChart({ data, config, height = 215 }: ToxicityChartProps) {
  const { ref, width } = useContainerWidth(560);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
        <div className="flex items-baseline gap-2 pb-3 border-b border-slate-800/70">
          <h3 className="font-display text-sm font-semibold text-slate-100">
            Toxicity Risk Score Trajectory
          </h3>
        </div>
        <div className="flex h-44 items-center justify-center text-xs text-slate-500">
          Step or run the simulator to populate live adverse-selection telemetry.
        </div>
      </div>
    );
  }

  const pad = { top: 14, right: 54, bottom: 26, left: 10 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const xFor = (i: number) =>
    pad.left + (data.length === 1 ? plotW / 2 : (i / (data.length - 1)) * plotW);
  const yFor = (val: number) => pad.top + (1 - Math.max(0, Math.min(1, val))) * plotH;

  const linePath = data
    .map(
      (d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(d.toxicityScore).toFixed(1)}`
    )
    .join(' ');

  const areaPath = `${linePath} L ${xFor(data.length - 1).toFixed(1)} ${yFor(0).toFixed(1)} L ${xFor(0).toFixed(1)} ${yFor(0).toFixed(1)} Z`;

  const active = hoverIdx !== null ? data[hoverIdx] : data[data.length - 1];
  const strokeColor =
    active.regime === 'CRITICAL'
      ? '#EF4444'
      : active.regime === 'HIGH'
        ? '#F97316'
        : active.regime === 'ELEVATED'
          ? '#F59E0B'
          : '#3B82F6';

  const thresholds = [
    { val: config.criticalThreshold, label: 'CRIT', color: '#EF4444' },
    { val: config.highThreshold, label: 'HIGH', color: '#F97316' },
    { val: config.elevatedThreshold, label: 'ELEV', color: '#F59E0B' },
  ];

  return (
    <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-800/70">
        <div className="flex flex-wrap items-baseline gap-2">
          <h3 className="font-display text-sm font-semibold text-slate-100">
            Toxicity Risk Score Trajectory
          </h3>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="text-xs text-slate-500">6-signal composite [0.00 – 1.00]</span>
        </div>
        <div className="font-mono text-xs tabular-nums flex flex-wrap items-center gap-3">
          <span className="text-slate-300">
            {active.timestamp} · Score{' '}
            <span style={{ color: strokeColor }}>{active.toxicityScore.toFixed(2)}</span> (
            {active.regime})
          </span>
          <span className="text-slate-400">
            Spread ×{active.spreadMultiplier.toFixed(2)} · Size ×{active.sizeMultiplier.toFixed(2)}
          </span>
        </div>
      </div>

      <div ref={ref} className="mt-3 w-full select-none">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="Live adverse selection toxicity risk score chart"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = e.clientX - rect.left - pad.left;
            const ratio = Math.max(0, Math.min(1, relX / plotW));
            setHoverIdx(Math.round(ratio * (data.length - 1)));
          }}
        >
          {[1, 0.5, 0].map((tick) => {
            const y = yFor(tick);
            return (
              <g key={tick}>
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
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick.toFixed(2)}
                </text>
              </g>
            );
          })}

          {thresholds.map((t) => {
            const y = yFor(t.val);
            return (
              <g key={t.label}>
                <line
                  x1={pad.left}
                  x2={width - pad.right}
                  y1={y}
                  y2={y}
                  stroke={t.color}
                  strokeOpacity={0.45}
                  strokeDasharray="3 3"
                />
                <text
                  x={pad.left + 4}
                  y={y - 3}
                  fill={t.color}
                  fillOpacity={0.85}
                  fontSize="9"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {t.label} {t.val.toFixed(2)}
                </text>
              </g>
            );
          })}

          <path d={areaPath} fill="rgba(59, 130, 246, 0.10)" />
          <path d={linePath} fill="none" stroke={strokeColor} strokeWidth={2} />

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
                cy={yFor(data[hoverIdx].toxicityScore)}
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
