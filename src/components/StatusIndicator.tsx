import { AlertTriangle, CheckCircle2, Info, OctagonAlert, PauseCircle } from 'lucide-react';

export type IndicatorTone = 'positive' | 'negative' | 'warning' | 'info' | 'neutral';

interface StatusIndicatorProps {
  tone: IndicatorTone;
  label: string;
  detail?: string;
}

const TONE_STYLES: Record<
  IndicatorTone,
  {
    text: string;
    icon: typeof CheckCircle2;
  }
> = {
  positive: { text: 'text-emerald-400', icon: CheckCircle2 },
  negative: { text: 'text-red-400', icon: OctagonAlert },
  warning: { text: 'text-amber-400', icon: AlertTriangle },
  info: { text: 'text-blue-400', icon: Info },
  neutral: { text: 'text-slate-300', icon: PauseCircle },
};

export function StatusIndicator({ tone, label, detail }: StatusIndicatorProps) {
  const { text, icon: Icon } = TONE_STYLES[tone];

  return (
    <div className="inline-flex items-center gap-1.5 min-w-0">
      <Icon className={`h-3.5 w-3.5 shrink-0 ${text}`} aria-hidden="true" />
      <span className={`text-xs font-medium whitespace-nowrap ${text}`}>{label}</span>
      {detail && (
        <>
          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>
          <span className="text-xs text-slate-400 truncate">{detail}</span>
        </>
      )}
    </div>
  );
}
