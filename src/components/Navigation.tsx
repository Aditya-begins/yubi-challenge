import { Menu, RefreshCw } from 'lucide-react';
import type { NavSectionId, SimulatorRunState } from '../engine/types.ts';
import { NAV_ITEMS } from './Sidebar.tsx';

interface NavigationProps {
  activeSection: NavSectionId;
  symbol: string;
  seed: number;
  scenarioLabel: string;
  simulatorRunState: SimulatorRunState;
  isRefreshing: boolean;
  onOpenMobileMenu: () => void;
  onRefresh: () => void;
}

export function Navigation({
  activeSection,
  symbol,
  seed,
  scenarioLabel,
  simulatorRunState,
  isRefreshing,
  onOpenMobileMenu,
  onRefresh,
}: NavigationProps) {
  const currentItem = NAV_ITEMS.find((item) => item.id === activeSection);
  const sectionTitle = currentItem?.label ?? 'Overview';

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-6 border-b border-slate-800/80 bg-[#0A0F1C]/95 px-4 sm:px-6 backdrop-blur-sm">
      {/* Zone 1: Contextual breadcrumb */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-slate-800 text-slate-300 hover:bg-slate-800/70 hover:text-white transition-colors"
        >
          <Menu className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="hidden sm:inline text-slate-500 whitespace-nowrap">YubiMM</span>
          <span className="hidden sm:inline text-slate-700" aria-hidden="true">
            /
          </span>
          <h1 className="font-display text-sm sm:text-base font-semibold text-slate-100 whitespace-nowrap truncate">
            {sectionTitle}
          </h1>
        </div>
      </div>

      {/* Zone 2: Quiet inline context metadata (unboxed, zero pills) */}
      <div className="hidden md:flex items-center gap-2.5 text-xs text-slate-400 font-mono tabular-nums min-w-0">
        <span className="font-sans text-amber-400/90 whitespace-nowrap">Simulated Data</span>
        <span className="text-slate-700" aria-hidden="true">
          ·
        </span>
        <span className="text-blue-400 font-medium whitespace-nowrap">{symbol}</span>
        <span className="text-slate-700" aria-hidden="true">
          ·
        </span>
        <span className="whitespace-nowrap">Seed {seed}</span>
        <span className="text-slate-700" aria-hidden="true">
          ·
        </span>
        <span className="font-sans text-slate-300 whitespace-nowrap">{scenarioLabel}</span>
        <span className="text-slate-700" aria-hidden="true">
          ·
        </span>
        <span
          className={`font-sans whitespace-nowrap ${
            simulatorRunState === 'RUNNING'
              ? 'text-emerald-400'
              : simulatorRunState === 'PAUSED'
                ? 'text-amber-400'
                : 'text-slate-400'
          }`}
        >
          {simulatorRunState === 'RUNNING'
            ? 'Feed Running'
            : simulatorRunState === 'PAUSED'
              ? 'Feed Paused'
              : 'Feed Stopped'}
        </span>
      </div>

      {/* Zone 3: Single primary header action */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing}
          className="inline-flex items-center gap-2 rounded-md border border-slate-700/80 bg-[#121A2C] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>
    </header>
  );
}
