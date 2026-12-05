import type { ReactNode } from 'react';

export type MetricAccent = 'default' | 'market' | 'positive' | 'negative' | 'warning';

interface MetricCardProps {
  label: string;
  value: string;
  sublabel?: string;
  accent?: MetricAccent;
  statusSlot?: ReactNode;
  isPlaceholder?: boolean;
}

const VALUE_COLOR: Record<MetricAccent, string> = {
  default: 'text-slate-100',
  market: 'text-blue-400',
  positive: 'text-emerald-400',
  negative: 'text-red-400',
  warning: 'text-amber-400',
};

export function MetricCard({
  label,
  value,
  sublabel,
  accent = 'default',
  statusSlot,
  isPlaceholder = false,
}: MetricCardProps) {
  return (
    <div className="flex flex-col justify-between rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 transition-colors hover:border-slate-700/80">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-400 truncate">{label}</span>
        {isPlaceholder && (
          <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0">
            Sample
          </span>
        )}
      </div>

      <div className="mt-2.5 flex items-baseline justify-between gap-2">
        <span
          className={`font-mono text-lg sm:text-xl font-semibold tracking-tight tabular-nums ${VALUE_COLOR[accent]}`}
        >
          {value}
        </span>
      </div>

      <div className="mt-2 min-h-[18px]">
        {statusSlot ? (
          statusSlot
        ) : sublabel ? (
          <p className="text-xs text-slate-500 font-mono tabular-nums truncate">{sublabel}</p>
        ) : null}
      </div>
    </div>
  );
}
