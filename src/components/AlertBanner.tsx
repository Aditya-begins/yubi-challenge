import { AlertTriangle, Check, Info, OctagonAlert } from 'lucide-react';
import type { AlertSeverity, RiskAlert } from '../engine/types.ts';

interface AlertBannerProps {
  severity: AlertSeverity;
  title: string;
  message: string;
  meta?: string;
}

const SEVERITY_CONFIG: Record<
  AlertSeverity,
  {
    container: string;
    title: string;
    iconColor: string;
    icon: typeof Info;
    label: string;
  }
> = {
  info: {
    container: 'border-blue-500/25 bg-blue-950/25',
    title: 'text-blue-200',
    iconColor: 'text-blue-400',
    icon: Info,
    label: 'Notice',
  },
  warning: {
    container: 'border-amber-500/25 bg-amber-950/20',
    title: 'text-amber-200',
    iconColor: 'text-amber-400',
    icon: AlertTriangle,
    label: 'Warning',
  },
  critical: {
    container: 'border-red-500/30 bg-red-950/25',
    title: 'text-red-200',
    iconColor: 'text-red-400',
    icon: OctagonAlert,
    label: 'Critical',
  },
};

export function AlertBanner({ severity, title, message, meta }: AlertBannerProps) {
  const cfg = SEVERITY_CONFIG[severity];
  const Icon = cfg.icon;

  return (
    <div
      role="status"
      className={`flex items-start gap-3 rounded-lg border px-4 py-3 ${cfg.container}`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${cfg.iconColor}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`text-xs font-semibold ${cfg.title}`}>{title}</span>
          {meta && (
            <>
              <span className="text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-slate-400">{meta}</span>
            </>
          )}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-slate-300">{message}</p>
      </div>
    </div>
  );
}

interface RiskAlertListProps {
  alerts: RiskAlert[];
  onAcknowledge?: (id: string) => void;
}

export function RiskAlertList({ alerts, onAcknowledge }: RiskAlertListProps) {
  if (alerts.length === 0) {
    return (
      <div className="py-8 text-center text-xs text-slate-500">
        No risk alerts matching the selected filter.
      </div>
    );
  }

  return (
    <ul className="divide-y divide-slate-800/70">
      {alerts.map((alert) => {
        const cfg = SEVERITY_CONFIG[alert.severity];
        const Icon = cfg.icon;
        return (
          <li
            key={alert.id}
            className={`flex items-start justify-between gap-3 py-3 first:pt-1 last:pb-1 transition-opacity ${
              alert.acknowledged ? 'opacity-60' : 'opacity-100'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${cfg.iconColor}`} aria-hidden="true" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className={`font-medium ${cfg.title}`}>{cfg.label}</span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-200 font-medium">{alert.title}</span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {alert.timestamp}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-400 leading-relaxed">{alert.message}</p>
              </div>
            </div>

            {onAcknowledge && !alert.acknowledged && (
              <button
                type="button"
                onClick={() => onAcknowledge(alert.id)}
                className="inline-flex items-center gap-1 rounded border border-slate-700/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                <Check className="h-3 w-3" />
                <span>Ack</span>
              </button>
            )}
            {alert.acknowledged && (
              <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0">
                Acknowledged
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
