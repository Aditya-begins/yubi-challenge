import { useMemo, useState } from 'react';
import type {
  ExecutionRiskState,
  NavSectionId,
  OrderFillEvent,
  SimulatedOrder,
  SimulatedOrderStatus,
  TradingAgentState,
} from '../engine/types.ts';
import { DataTable, type DataTableColumn } from '../components/DataTable.tsx';
import { MetricCard } from '../components/MetricCard.tsx';
import { StatusIndicator } from '../components/StatusIndicator.tsx';

interface TradeHistoryPageProps {
  riskState: ExecutionRiskState;
  strategyState: TradingAgentState;
  onNavigate: (section: NavSectionId) => void;
}

interface UnifiedAuditRow {
  rowKey: string;
  eventType: 'ORDER' | 'FILL';
  step: number;
  timestamp: string;
  eventId: string;
  orderId: string;
  side: 'BUY' | 'SELL';
  price: number;
  quantityDisplay: string;
  status: string;
  detail: string;
  pnlImpact: number | null;
}

function orderStatusColor(status: SimulatedOrderStatus | string): string {
  switch (status) {
    case 'ACTIVE':
    case 'NEW':
      return 'text-blue-400';
    case 'PARTIALLY_FILLED':
      return 'text-amber-400';
    case 'FILLED':
    case 'EXECUTED':
      return 'text-emerald-400';
    case 'CANCELLED':
      return 'text-red-400';
    case 'REPLACED':
      return 'text-slate-400';
    default:
      return 'text-slate-300';
  }
}

function formatSignedUsd(val: number): string {
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}$${Math.abs(val).toFixed(2)}`;
}

export function TradeHistoryPage({
  riskState,
  strategyState,
  onNavigate,
}: TradeHistoryPageProps) {
  const [viewTab, setViewTab] = useState<'all' | 'fills' | 'orders'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sideFilter, setSideFilter] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | SimulatedOrderStatus>('ALL');

  const unifiedRows = useMemo<UnifiedAuditRow[]>(() => {
    const orderRows: UnifiedAuditRow[] = riskState.orderHistory.map((ord) => ({
      rowKey: `ord-${ord.orderId}`,
      eventType: 'ORDER',
      step: ord.createdStep,
      timestamp: ord.updatedAt,
      eventId: ord.orderId,
      orderId: ord.orderId,
      side: ord.side,
      price: ord.price,
      quantityDisplay: `${ord.filledQuantity} / ${ord.quantity}`,
      status: ord.status,
      detail:
        ord.cancelReason ??
        (ord.replacedByOrderId ? `Replaced by ${ord.replacedByOrderId}` : 'Resting limit order'),
      pnlImpact: null,
    }));

    const fillRows: UnifiedAuditRow[] = riskState.recentFills.map((fill) => ({
      rowKey: `fill-${fill.fillId}`,
      eventType: 'FILL',
      step: fill.step,
      timestamp: fill.timestamp,
      eventId: fill.fillId,
      orderId: fill.orderId,
      side: fill.side,
      price: fill.price,
      quantityDisplay: `${fill.quantity} u`,
      status: 'EXECUTED',
      detail: `${fill.flowType} · Fee -$${(fill.fee ?? 0).toFixed(4)}`,
      pnlImpact: fill.realizedPnl,
    }));

    return [...fillRows, ...orderRows].sort((a, b) => {
      if (b.step !== a.step) return b.step - a.step;
      if (a.eventType !== b.eventType) return a.eventType === 'FILL' ? -1 : 1;
      return b.eventId.localeCompare(a.eventId);
    });
  }, [riskState.orderHistory, riskState.recentFills]);

  const filteredUnified = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedRows.filter((r) => {
      if (sideFilter !== 'ALL' && r.side !== sideFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (
        q &&
        !r.eventId.toLowerCase().includes(q) &&
        !r.orderId.toLowerCase().includes(q) &&
        !r.status.toLowerCase().includes(q) &&
        !r.detail.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [unifiedRows, searchQuery, sideFilter, statusFilter]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return riskState.orderHistory.filter((o) => {
      if (sideFilter !== 'ALL' && o.side !== sideFilter) return false;
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (
        q &&
        !o.orderId.toLowerCase().includes(q) &&
        !o.status.toLowerCase().includes(q) &&
        !(o.cancelReason ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [riskState.orderHistory, searchQuery, sideFilter, statusFilter]);

  const filteredFills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return riskState.recentFills.filter((f) => {
      if (sideFilter !== 'ALL' && f.side !== sideFilter) return false;
      if (
        q &&
        !f.fillId.toLowerCase().includes(q) &&
        !f.orderId.toLowerCase().includes(q) &&
        !f.flowType.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [riskState.recentFills, searchQuery, sideFilter]);

  const unifiedColumns: DataTableColumn<UnifiedAuditRow>[] = [
    {
      key: 'timestamp',
      header: 'Timestamp',
      sortable: true,
      sortValue: (r) => r.step,
      render: (r) => (
        <span className="font-mono text-slate-400 tabular-nums">
          {r.timestamp.slice(0, 8)} (T{r.step})
        </span>
      ),
    },
    {
      key: 'eventType',
      header: 'Event',
      render: (r) => (
        <span
          className={`font-mono text-[11px] font-semibold ${
            r.eventType === 'FILL' ? 'text-emerald-400' : 'text-blue-400'
          }`}
        >
          {r.eventType}
        </span>
      ),
    },
    {
      key: 'eventId',
      header: 'Event / Order ID',
      render: (r) => (
        <span className="font-mono text-slate-200">
          {r.eventId}
          {r.eventType === 'FILL' && (
            <span className="ml-1.5 text-slate-500">({r.orderId})</span>
          )}
        </span>
      ),
    },
    {
      key: 'side',
      header: 'Side',
      render: (r) => (
        <span className={`font-mono font-medium ${r.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'}`}>
          {r.side}
        </span>
      ),
    },
    {
      key: 'price',
      header: 'Price',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.price,
      render: (r) => <span className="text-slate-100">${r.price.toFixed(2)}</span>,
    },
    {
      key: 'qty',
      header: 'Filled / Qty',
      align: 'right',
      render: (r) => <span className="text-slate-200">{r.quantityDisplay}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <span className={`font-mono text-[11px] ${orderStatusColor(r.status)}`}>{r.status}</span>
      ),
    },
    {
      key: 'pnl',
      header: 'Realized P&L',
      align: 'right',
      render: (r) =>
        r.pnlImpact === null ? (
          <span className="text-slate-600">—</span>
        ) : (
          <span
            className={
              r.pnlImpact > 0
                ? 'text-emerald-400'
                : r.pnlImpact < 0
                  ? 'text-red-400'
                  : 'text-slate-400'
            }
          >
            {formatSignedUsd(r.pnlImpact)}
          </span>
        ),
    },
    {
      key: 'detail',
      header: 'Notes / Flow',
      render: (r) => <span className="text-xs text-slate-400">{r.detail}</span>,
    },
  ];

  const fillColumns: DataTableColumn<OrderFillEvent>[] = [
    {
      key: 'timestamp',
      header: 'Timestamp',
      sortable: true,
      sortValue: (r) => r.step,
      render: (r) => (
        <span className="font-mono text-slate-400 tabular-nums">
          {r.timestamp.slice(0, 8)} (T{r.step})
        </span>
      ),
    },
    {
      key: 'fillId',
      header: 'Fill ID',
      render: (r) => <span className="font-mono text-slate-200">{r.fillId}</span>,
    },
    {
      key: 'orderId',
      header: 'Order ID',
      render: (r) => <span className="font-mono text-blue-400">{r.orderId}</span>,
    },
    {
      key: 'side',
      header: 'Side',
      render: (r) => (
        <span className={`font-mono font-medium ${r.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'}`}>
          {r.side}
        </span>
      ),
    },
    {
      key: 'price',
      header: 'Exec Price',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.price,
      render: (r) => <span className="text-slate-100">${r.price.toFixed(2)}</span>,
    },
    {
      key: 'quantity',
      header: 'Qty',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.quantity,
      render: (r) => <span className="text-slate-200">{r.quantity}</span>,
    },
    {
      key: 'fee',
      header: 'Fee',
      align: 'right',
      render: (r) => <span className="text-slate-400">-${(r.fee ?? 0).toFixed(4)}</span>,
    },
    {
      key: 'flow',
      header: 'Flow Class',
      render: (r) => (
        <span
          className={`text-xs ${
            r.flowType === 'INFORMED'
              ? 'text-red-400'
              : r.flowType === 'UNINFORMED'
                ? 'text-emerald-400'
                : 'text-slate-400'
          }`}
        >
          {r.flowType}
        </span>
      ),
    },
    {
      key: 'markout',
      header: 'Markout',
      align: 'right',
      render: (r) =>
        r.markoutBps === null ? (
          <span className="text-slate-500">Pending</span>
        ) : (
          <span className={r.markoutBps >= 0 ? 'text-emerald-400' : 'text-red-400'}>
            {r.markoutBps >= 0 ? '+' : ''}
            {r.markoutBps.toFixed(2)} bps
          </span>
        ),
    },
    {
      key: 'realizedPnl',
      header: 'Realized P&L',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.realizedPnl,
      render: (r) => (
        <span
          className={
            r.realizedPnl > 0
              ? 'text-emerald-400'
              : r.realizedPnl < 0
                ? 'text-red-400'
                : 'text-slate-400'
          }
        >
          {formatSignedUsd(r.realizedPnl)}
        </span>
      ),
    },
  ];

  const orderColumns: DataTableColumn<SimulatedOrder>[] = [
    {
      key: 'createdAt',
      header: 'Created',
      sortable: true,
      sortValue: (r) => r.createdStep,
      render: (r) => (
        <span className="font-mono text-slate-400 tabular-nums">
          {r.createdAt.slice(0, 8)} (T{r.createdStep})
        </span>
      ),
    },
    {
      key: 'updatedAt',
      header: 'Last Updated',
      sortable: true,
      sortValue: (r) => r.updatedAt,
      render: (r) => (
        <span className="font-mono text-slate-400 tabular-nums">{r.updatedAt.slice(0, 8)}</span>
      ),
    },
    {
      key: 'orderId',
      header: 'Order ID',
      render: (r) => <span className="font-mono text-slate-200">{r.orderId}</span>,
    },
    {
      key: 'side',
      header: 'Side',
      render: (r) => (
        <span className={`font-mono font-medium ${r.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'}`}>
          {r.side}
        </span>
      ),
    },
    {
      key: 'price',
      header: 'Limit Price',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.price,
      render: (r) => <span className="text-slate-100">${r.price.toFixed(2)}</span>,
    },
    {
      key: 'quantity',
      header: 'Qty',
      align: 'right',
      render: (r) => <span className="text-slate-200">{r.quantity}</span>,
    },
    {
      key: 'filled',
      header: 'Filled / Rem',
      align: 'right',
      render: (r) => (
        <span className="text-slate-300">
          {r.filledQuantity} / {r.remainingQuantity}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <span className={`font-mono text-[11px] ${orderStatusColor(r.status)}`}>{r.status}</span>
      ),
    },
    {
      key: 'reason',
      header: 'Lifecycle Note',
      render: (r) => (
        <span className="text-xs text-slate-400">
          {r.cancelReason ??
            (r.replacedByOrderId ? `Replaced by ${r.replacedByOrderId}` : 'Resting limit order')}
        </span>
      ),
    },
  ];

  const exec = riskState.executionSummary;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0D1321] px-4 py-3">
        <StatusIndicator
          tone={exec.totalFills > 0 ? 'positive' : 'info'}
          label="Order Lifecycle & Execution Ledger (Simulated Session)"
          detail={`${exec.totalOrdersCreated} orders created · ${exec.totalFills} fills · Realized P&L ${formatSignedUsd(riskState.accounting.realizedPnl)}`}
        />
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('live-simulator')}
            className="text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors whitespace-nowrap"
          >
            Open Live Simulator
          </button>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <button
            type="button"
            onClick={() => onNavigate('trading-strategy')}
            className="text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors whitespace-nowrap"
          >
            Inspect Quoting Strategy
          </button>
        </div>
      </div>

      {/* Execution & Order Lifecycle Summary KPIs */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <MetricCard
          label="Total Orders Created"
          value={String(exec.totalOrdersCreated)}
          sublabel={`${exec.activeOrderCount} currently active`}
          accent="market"
        />
        <MetricCard
          label="Executed Fills"
          value={String(exec.totalFills)}
          sublabel={`${exec.completeFillCount} complete · ${exec.partialFillCount} partial`}
          accent="positive"
        />
        <MetricCard
          label="Cancelled / Replaced"
          value={`${exec.cancelledOrderCount} / ${exec.replacedOrderCount}`}
          sublabel="Zero-fill-after-cancel enforced"
        />
        <MetricCard
          label="Realized P&L"
          value={formatSignedUsd(riskState.accounting.realizedPnl)}
          sublabel={`Fees -$${riskState.accounting.transactionFees.toFixed(2)}`}
          accent={
            riskState.accounting.realizedPnl > 0
              ? 'positive'
              : riskState.accounting.realizedPnl < 0
                ? 'negative'
                : 'default'
          }
        />
        <MetricCard
          label="Filled Volume"
          value={`${exec.totalFilledQuantity.toLocaleString()} u`}
          sublabel={`Net position ${strategyState.agent.position >= 0 ? '+' : ''}${strategyState.agent.position} u`}
          accent="market"
        />
      </div>

      {/* Filterable Audit Table */}
      <div className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/70">
          {/* View Tabs */}
          <div className="flex items-center gap-1 rounded-md bg-[#070B14] p-0.5 border border-slate-800/80">
            {[
              { id: 'all', label: `All Events (${unifiedRows.length})` },
              { id: 'fills', label: `Executed Fills (${riskState.recentFills.length})` },
              { id: 'orders', label: `Order Lifecycle (${riskState.orderHistory.length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewTab(tab.id as 'all' | 'fills' | 'orders')}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  viewTab === tab.id
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search order ID, fill ID, status..."
              className="w-52 rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />

            <div className="flex items-center gap-1 rounded-md bg-[#070B14] p-0.5 border border-slate-800/80">
              {(['ALL', 'BUY', 'SELL'] as const).map((side) => (
                <button
                  key={side}
                  type="button"
                  onClick={() => setSideFilter(side)}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    sideFilter === side
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {side}
                </button>
              ))}
            </div>

            {viewTab !== 'fills' && (
              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'ALL' | SimulatedOrderStatus)
                }
                className="rounded-md border border-slate-700/80 bg-[#070B14] px-2.5 py-1.5 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="PARTIALLY_FILLED">Partially Filled</option>
                <option value="FILLED">Filled</option>
                <option value="CANCELLED">Cancelled</option>
                <option value="REPLACED">Replaced</option>
              </select>
            )}
          </div>
        </div>

        {viewTab === 'all' ? (
          <DataTable
            columns={unifiedColumns}
            rows={filteredUnified}
            rowKey={(r) => r.rowKey}
            emptyMessage="No order or fill events recorded yet. Start or step the Live Simulator to generate trading activity."
          />
        ) : viewTab === 'fills' ? (
          <DataTable
            columns={fillColumns}
            rows={filteredFills}
            rowKey={(r) => r.fillId}
            emptyMessage="No executed fills yet. Start or step the Live Simulator to match resting quotes."
          />
        ) : (
          <DataTable
            columns={orderColumns}
            rows={filteredOrders}
            rowKey={(r) => r.orderId}
            emptyMessage="No order lifecycle entries recorded yet."
          />
        )}
      </div>
    </div>
  );
}
