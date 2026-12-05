import { useMemo, useState } from 'react';
import type {
  BacktestRunResult,
  BacktestStrategyId,
  BacktestStrategyResult,
  BacktestStrategySeriesPoint,
} from '../engine/types.ts';

interface MultiLineSeries {
  id: string;
  label: string;
  color: string;
  emphasis: boolean;
  values: number[];
}

interface MultiStrategyChartProps {
  title: string;
  subtitle: string;
  steps: number[];
  series: MultiLineSeries[];
  valueFormatter: (value: number) => string;
  yAxisFormatter?: (value: number) => string;
  referenceLines?: Array<{ value: number; label: string; color: string; dashed?: boolean }>;
  backgroundBars?: { values: number[]; color: string; label: string };
  headerRight?: React.ReactNode;
  footer?: React.ReactNode;
}

const CHART_WIDTH = 620;
const CHART_HEIGHT = 230;
const PAD = { top: 14, right: 16, bottom: 26, left: 60 };

function computeSparseIndices(length: number): number[] {
  if (length <= 0) return [];
  if (length === 1) return [0];
  if (length === 2) return [0, 1];
  return Array.from(
    new Set([
      0,
      Math.floor((length - 1) * 0.25),
      Math.floor((length - 1) * 0.5),
      Math.floor((length - 1) * 0.75),
      length - 1,
    ])
  );
}

function MultiStrategyLineChart({
  title,
  subtitle,
  steps,
  series,
  valueFormatter,
  yAxisFormatter,
  referenceLines = [],
  backgroundBars,
  headerRight,
  footer,
}: MultiStrategyChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const count = steps.length;
  const innerW = CHART_WIDTH - PAD.left - PAD.right;
  const innerH = CHART_HEIGHT - PAD.top - PAD.bottom;

  const { minVal, maxVal } = useMemo(() => {
    const all: number[] = [];
    for (const s of series) {
      for (const v of s.values) {
        if (Number.isFinite(v)) all.push(v);
      }
    }
    for (const ref of referenceLines) {
      if (Number.isFinite(ref.value)) all.push(ref.value);
    }
    if (all.length === 0) return { minVal: -1, maxVal: 1 };
    let lo = Math.min(...all);
    let hi = Math.max(...all);
    if (hi - lo < 1e-6) {
      lo -= 1;
      hi += 1;
    }
    const pad = (hi - lo) * 0.08;
    return { minVal: lo - pad, maxVal: hi + pad };
  }, [series, referenceLines]);

  const xAt = (idx: number): number => {
    if (count <= 1) return PAD.left + innerW / 2;
    return PAD.left + (idx / (count - 1)) * innerW;
  };

  const yAt = (v: number): number => {
    const ratio = (v - minVal) / (maxVal - minVal);
    return PAD.top + innerH - ratio * innerH;
  };

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => minVal + (maxVal - minVal) * t);
  const xTickIndices = computeSparseIndices(count);

  const maxBgBar = useMemo(() => {
    if (!backgroundBars || backgroundBars.values.length === 0) return 1;
    return Math.max(1, ...backgroundBars.values);
  }, [backgroundBars]);

  const activeIdx = hoverIdx !== null && hoverIdx < count ? hoverIdx : count - 1;

  return (
    <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-100">{title}</h3>
          <p className="text-[11px] text-slate-400">{subtitle}</p>
        </div>
        {headerRight}
      </div>

      {/* Live legend readout for hovered or latest step */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums border-b border-slate-800/70 pb-2">
        <span className="text-slate-500">
          {count > 0 ? `Tick ${steps[activeIdx]}` : 'No data'}
        </span>
        {series.map((s) => {
          const val = s.values[activeIdx] ?? 0;
          return (
            <span key={s.id} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-2 w-2 rounded-xs shrink-0"
                style={{ backgroundColor: s.color }}
              />
              <span className={s.emphasis ? 'text-slate-100 font-semibold' : 'text-slate-400'}>
                {s.label}:
              </span>
              <span className={s.emphasis ? 'text-slate-100 font-semibold' : 'text-slate-200'}>
                {valueFormatter(val)}
              </span>
            </span>
          );
        })}
        {backgroundBars && count > 0 && (
          <span className="inline-flex items-center gap-1.5 text-slate-400">
            <span
              className="inline-block h-2 w-2 rounded-xs shrink-0"
              style={{ backgroundColor: backgroundBars.color }}
            />
            {backgroundBars.label}: {backgroundBars.values[activeIdx] ?? 0}
          </span>
        )}
      </div>

      {count < 2 ? (
        <div className="flex h-[220px] items-center justify-center text-xs text-slate-500">
          Run a backtest to populate time-series curves.
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          className="w-full h-auto select-none"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * CHART_WIDTH;
            const norm = Math.max(0, Math.min(1, (relX - PAD.left) / innerW));
            setHoverIdx(Math.round(norm * (count - 1)));
          }}
        >
          {/* Horizontal gridlines */}
          {yTicks.map((tick, i) => {
            const y = yAt(tick);
            const label = yAxisFormatter ? yAxisFormatter(tick) : valueFormatter(tick);
            return (
              <g key={`y-${i}`}>
                <line
                  x1={PAD.left}
                  y1={y}
                  x2={CHART_WIDTH - PAD.right}
                  y2={y}
                  stroke="#1E293B"
                  strokeWidth={1}
                />
                <text
                  x={PAD.left - 8}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-slate-500 font-mono text-[10px]"
                >
                  {label}
                </text>
              </g>
            );
          })}

          {/* Optional background bars */}
          {backgroundBars &&
            backgroundBars.values.map((v, idx) => {
              const barW = Math.max(1.5, innerW / Math.max(count, 1) - 0.5);
              const barH = (v / maxBgBar) * (innerH * 0.45);
              const x = xAt(idx) - barW / 2;
              const y = PAD.top + innerH - barH;
              return (
                <rect
                  key={`bg-${steps[idx]}-${idx}`}
                  x={x}
                  y={y}
                  width={barW}
                  height={Math.max(0, barH)}
                  fill={backgroundBars.color}
                  opacity={0.28}
                />
              );
            })}

          {/* Reference lines */}
          {referenceLines.map((ref, i) => {
            const y = yAt(ref.value);
            if (y < PAD.top - 2 || y > PAD.top + innerH + 2) return null;
            return (
              <g key={`ref-${i}-${ref.label}`}>
                <line
                  x1={PAD.left}
                  y1={y}
                  x2={CHART_WIDTH - PAD.right}
                  y2={y}
                  stroke={ref.color}
                  strokeWidth={1}
                  strokeDasharray={ref.dashed ? '4 4' : undefined}
                  opacity={0.75}
                />
                <text
                  x={CHART_WIDTH - PAD.right - 2}
                  y={y - 3}
                  textAnchor="end"
                  fill={ref.color}
                  className="font-mono text-[9px]"
                >
                  {ref.label}
                </text>
              </g>
            );
          })}

          {/* Strategy lines (render emphasized strategy last so it sits on top) */}
          {[...series]
            .sort((a, b) => Number(a.emphasis) - Number(b.emphasis))
            .map((s) => {
              const pathD = s.values
                .map((v, idx) => `${idx === 0 ? 'M' : 'L'}${xAt(idx).toFixed(1)},${yAt(v).toFixed(1)}`)
                .join(' ');
              return (
                <path
                  key={s.id}
                  d={pathD}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.emphasis ? 2.3 : 1.5}
                  opacity={s.emphasis ? 1 : 0.8}
                  strokeLinejoin="round"
                />
              );
            })}

          {/* Hover vertical rule & markers */}
          {hoverIdx !== null && hoverIdx < count && (
            <g>
              <line
                x1={xAt(hoverIdx)}
                y1={PAD.top}
                x2={xAt(hoverIdx)}
                y2={PAD.top + innerH}
                stroke="#475569"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              {series.map((s) => {
                const v = s.values[hoverIdx];
                if (v === undefined) return null;
                return (
                  <circle
                    key={`pt-${s.id}`}
                    cx={xAt(hoverIdx)}
                    cy={yAt(v)}
                    r={s.emphasis ? 3.5 : 2.5}
                    fill={s.color}
                    stroke="#070B14"
                    strokeWidth={1.2}
                  />
                );
              })}
            </g>
          )}

          {/* X-axis labels */}
          {xTickIndices.map((idx) => (
            <text
              key={`x-${idx}`}
              x={xAt(idx)}
              y={CHART_HEIGHT - 6}
              textAnchor="middle"
              className="fill-slate-500 font-mono text-[10px]"
            >
              T{steps[idx]}
            </text>
          ))}
        </svg>
      )}

      {footer}
    </div>
  );
}

function fmtSignedDollar(v: number): string {
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toFixed(2)}`;
}

function fmtCompactDollar(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(1)}k`;
  return `${sign}$${abs.toFixed(0)}`;
}

function buildStrategySeries(
  strategies: BacktestStrategyResult[],
  selectedStrategy: BacktestStrategyId,
  extractor: (pt: BacktestStrategySeriesPoint) => number
): MultiLineSeries[] {
  return strategies.map((s) => ({
    id: s.strategyId,
    label: s.shortName,
    color: s.color,
    emphasis: s.strategyId === selectedStrategy,
    values: s.series.map(extractor),
  }));
}

export function BacktestCumulativePnlChart({
  result,
  selectedStrategy,
}: {
  result: BacktestRunResult;
  selectedStrategy: BacktestStrategyId;
}) {
  const [mode, setMode] = useState<'NET' | 'REALIZED' | 'EQUITY'>('NET');
  const steps = result.strategies[0]?.series.map((p) => p.step) ?? [];

  const series = useMemo(
    () =>
      buildStrategySeries(result.strategies, selectedStrategy, (pt) =>
        mode === 'NET' ? pt.netPnl : mode === 'REALIZED' ? pt.realizedPnl : pt.equity
      ),
    [result.strategies, selectedStrategy, mode]
  );

  return (
    <MultiStrategyLineChart
      title="Cumulative P&L & Equity Curves"
      subtitle={
        mode === 'NET'
          ? 'Total Net P&L (Realized + Mark-to-Market Unrealized, net of fees & slippage)'
          : mode === 'REALIZED'
            ? 'Closed Realized P&L only (strictly excludes open unrealized mark-to-market)'
            : 'Total Account Equity (Cash + Mark-to-Market Position Value)'
      }
      steps={steps}
      series={series}
      valueFormatter={(v) =>
        mode === 'EQUITY' ? `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : fmtSignedDollar(v)
      }
      yAxisFormatter={(v) => (mode === 'EQUITY' ? fmtCompactDollar(v) : fmtCompactDollar(v))}
      referenceLines={
        mode === 'EQUITY'
          ? [{ value: result.config.initialCapital, label: 'Initial Capital', color: '#475569', dashed: true }]
          : [{ value: 0, label: 'Breakeven $0', color: '#475569', dashed: true }]
      }
      headerRight={
        <div className="flex items-center gap-1 rounded-md bg-[#070B14] p-0.5 border border-slate-800/80">
          {(['NET', 'REALIZED', 'EQUITY'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors whitespace-nowrap ${
                mode === m ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {m === 'NET' ? 'Net P&L' : m === 'REALIZED' ? 'Realized Only' : 'Equity'}
            </button>
          ))}
        </div>
      }
    />
  );
}

export function BacktestInventoryChart({
  result,
  selectedStrategy,
}: {
  result: BacktestRunResult;
  selectedStrategy: BacktestStrategyId;
}) {
  const steps = result.strategies[0]?.series.map((p) => p.step) ?? [];
  const limit = result.config.maxInventoryLimit;

  const series = useMemo(
    () => buildStrategySeries(result.strategies, selectedStrategy, (pt) => pt.inventory),
    [result.strategies, selectedStrategy]
  );

  return (
    <MultiStrategyLineChart
      title="Inventory Over Time"
      subtitle={`Net signed position across all 4 strategies vs. hard ±${limit} unit limit`}
      steps={steps}
      series={series}
      valueFormatter={(v) => `${v > 0 ? '+' : ''}${v.toFixed(0)} u`}
      yAxisFormatter={(v) => `${v.toFixed(0)}`}
      referenceLines={[
        { value: limit, label: `+${limit} Limit`, color: '#EF4444', dashed: true },
        { value: 0, label: 'Flat 0', color: '#475569', dashed: true },
        { value: -limit, label: `-${limit} Limit`, color: '#EF4444', dashed: true },
      ]}
    />
  );
}

export function BacktestDrawdownChart({
  result,
  selectedStrategy,
}: {
  result: BacktestRunResult;
  selectedStrategy: BacktestStrategyId;
}) {
  const steps = result.strategies[0]?.series.map((p) => p.step) ?? [];

  const series = useMemo(
    () => buildStrategySeries(result.strategies, selectedStrategy, (pt) => -pt.drawdown),
    [result.strategies, selectedStrategy]
  );

  return (
    <MultiStrategyLineChart
      title="Drawdown Curve"
      subtitle="Peak-to-trough Net P&L drawdown ($ below high-water mark)"
      steps={steps}
      series={series}
      valueFormatter={(v) => (v === 0 ? '$0.00' : `-$${Math.abs(v).toFixed(2)}`)}
      yAxisFormatter={(v) => (Math.abs(v) < 0.01 ? '$0' : `-$${Math.abs(v).toFixed(0)}`)}
      referenceLines={[{ value: 0, label: 'Peak Equity', color: '#475569', dashed: true }]}
    />
  );
}

export function BacktestSpreadChart({
  result,
  selectedStrategy,
}: {
  result: BacktestRunResult;
  selectedStrategy: BacktestStrategyId;
}) {
  const steps = result.strategies[0]?.series.map((p) => p.step) ?? [];

  const series = useMemo(
    () => buildStrategySeries(result.strategies, selectedStrategy, (pt) => pt.quotedSpreadBps),
    [result.strategies, selectedStrategy]
  );

  return (
    <MultiStrategyLineChart
      title="Quoted Spread Over Time"
      subtitle="Full bid-ask spread (bps); 0 bps indicates one-sided quote suppression or risk halt"
      steps={steps}
      series={series}
      valueFormatter={(v) => `${v.toFixed(2)} bps`}
      yAxisFormatter={(v) => `${v.toFixed(1)}`}
      referenceLines={[
        {
          value: result.config.baseHalfSpreadBps * 2,
          label: `Base ${(result.config.baseHalfSpreadBps * 2).toFixed(1)} bps`,
          color: '#64748B',
          dashed: true,
        },
      ]}
    />
  );
}

export function BacktestTradingActivityChart({
  result,
  selectedStrategy,
}: {
  result: BacktestRunResult;
  selectedStrategy: BacktestStrategyId;
}) {
  const steps = result.strategies[0]?.series.map((p) => p.step) ?? [];

  const series = useMemo(
    () => buildStrategySeries(result.strategies, selectedStrategy, (pt) => pt.cumulativeTrades),
    [result.strategies, selectedStrategy]
  );

  const selectedObj =
    result.strategies.find((s) => s.strategyId === selectedStrategy) ?? result.strategies[0];

  const bgBars = useMemo(
    () => ({
      values: selectedObj ? selectedObj.series.map((p) => p.stepVolume) : [],
      color: '#3B82F6',
      label: `${selectedObj?.shortName ?? 'Selected'} Tick Vol`,
    }),
    [selectedObj]
  );

  return (
    <MultiStrategyLineChart
      title="Trading Activity & Fill Accumulation"
      subtitle="Cumulative executed fills across strategies with selected strategy per-tick fill volume"
      steps={steps}
      series={series}
      valueFormatter={(v) => `${v.toFixed(0)} fills`}
      yAxisFormatter={(v) => `${v.toFixed(0)}`}
      backgroundBars={bgBars}
    />
  );
}

export function BacktestAdverseSelectionChart({
  result,
  selectedStrategy,
}: {
  result: BacktestRunResult;
  selectedStrategy: BacktestStrategyId;
}) {
  const steps = result.strategies[0]?.series.map((p) => p.step) ?? [];

  const series = useMemo(
    () =>
      buildStrategySeries(result.strategies, selectedStrategy, (pt) => pt.adverseFillsCumulative),
    [result.strategies, selectedStrategy]
  );

  const toxicityBg = useMemo(
    () => ({
      values: result.marketToxicitySeries.map((pt) => Number((pt.toxicityScore * 100).toFixed(1))),
      color: '#EF4444',
      label: 'Market Toxicity (%)',
    }),
    [result.marketToxicitySeries]
  );

  return (
    <MultiStrategyLineChart
      title="Adverse Selection & Toxic Fill Exposure"
      subtitle="Cumulative informed-flow fills per strategy overlaid on tick-by-tick market toxicity"
      steps={steps}
      series={series}
      valueFormatter={(v) => `${v.toFixed(0)} toxic`}
      yAxisFormatter={(v) => `${v.toFixed(0)}`}
      backgroundBars={toxicityBg}
      footer={
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-800/70 text-[11px] font-mono tabular-nums">
          {result.strategies.map((s) => {
            const mk = s.metrics.averagePostFillMarkoutBps;
            return (
              <div key={s.strategyId} className="flex flex-col gap-0.5">
                <span className="truncate text-slate-400" style={{ color: s.color }}>
                  {s.shortName}
                </span>
                <span className="text-slate-200">
                  Markout:{' '}
                  <span
                    className={
                      mk === null
                        ? 'text-slate-500'
                        : mk >= 0
                          ? 'text-emerald-400'
                          : 'text-red-400'
                    }
                  >
                    {mk === null ? 'N/A' : `${mk >= 0 ? '+' : ''}${mk.toFixed(2)} bps`}
                  </span>
                </span>
                <span className="text-slate-500">
                  Informed: {s.metrics.informedFillPct.toFixed(1)}% ({s.metrics.informedFillCount})
                </span>
              </div>
            );
          })}
        </div>
      }
    />
  );
}
