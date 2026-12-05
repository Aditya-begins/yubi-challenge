import type { ComponentType } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  History,
  LayoutDashboard,
  PlayCircle,
  Settings,
  ShieldAlert,
  Sliders,
  TrendingUp,
  X,
} from 'lucide-react';
import type { NavSectionId } from '../engine/types.ts';

export interface NavItemConfig {
  id: NavSectionId;
  label: string;
  group: 'Workspace' | 'Market & Book' | 'Strategy & Risk' | 'Evaluation';
  icon: ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItemConfig[] = [
  { id: 'overview', label: 'Overview', group: 'Workspace', icon: LayoutDashboard },
  { id: 'live-simulator', label: 'Live Simulator', group: 'Workspace', icon: PlayCircle },
  { id: 'market-data', label: 'Market Data', group: 'Market & Book', icon: Activity },
  { id: 'order-book', label: 'Order Book', group: 'Market & Book', icon: BookOpen },
  { id: 'trading-strategy', label: 'Trading Strategy', group: 'Strategy & Risk', icon: Sliders },
  { id: 'risk-management', label: 'Risk Management', group: 'Strategy & Risk', icon: ShieldAlert },
  { id: 'backtesting', label: 'Backtesting', group: 'Evaluation', icon: TrendingUp },
  { id: 'performance-analytics', label: 'Performance Analytics', group: 'Evaluation', icon: BarChart3 },
  { id: 'trade-history', label: 'Trade History', group: 'Evaluation', icon: History },
  { id: 'settings', label: 'Settings', group: 'Workspace', icon: Settings },
];

interface SidebarProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const ORDERED_SECTIONS: NavSectionId[] = [
  'overview',
  'live-simulator',
  'market-data',
  'order-book',
  'trading-strategy',
  'risk-management',
  'backtesting',
  'performance-analytics',
  'trade-history',
  'settings',
];

export function Sidebar({
  activeSection,
  onSelectSection,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const orderedItems = ORDERED_SECTIONS.map(
    (id) => NAV_ITEMS.find((item) => item.id === id)!
  );

  const handleSelect = (id: NavSectionId) => {
    onSelectSection(id);
    onCloseMobile();
  };

  const navContent = (
    <div className="flex h-full flex-col bg-[#0A0F1C] border-r border-slate-800/80">
      <div className="flex h-14 items-center justify-between px-5 border-b border-slate-800/80">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-blue-500/15 border border-blue-500/30 text-blue-400 font-mono text-xs font-bold">
            YM
          </div>
          <span className="font-display text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap truncate">
            YubiMM
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800/70 hover:text-slate-100 transition-colors"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-3 py-4">
        <ul className="space-y-1">
          {orderedItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/70 ${
                    isActive
                      ? 'bg-blue-500/12 text-blue-300 border border-blue-500/25'
                      : 'text-slate-400 border border-transparent hover:bg-slate-800/50 hover:text-slate-100'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? 'text-blue-400' : 'text-slate-500'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="border-t border-slate-800/80 px-5 py-3.5 text-xs text-slate-500">
        <div className="font-medium text-slate-300">Adversarial Market Maker</div>
        <div className="mt-0.5 text-slate-500">Simulated feed · Non-competition</div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-64">
        {navContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <div className="fixed inset-y-0 left-0 z-50 w-64 max-w-[82vw]">{navContent}</div>
        </div>
      )}
    </>
  );
}
