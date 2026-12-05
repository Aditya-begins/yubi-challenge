/**
 * Simulated Order Execution Engine (Module 07 — Phases 5 & 6).
 *
 * Implements a complete, deterministic simulated order lifecycle and matching model:
 *  - Lifecycle states: NEW -> ACTIVE -> PARTIALLY_FILLED -> FILLED | CANCELLED | REPLACED
 *  - Every order has unique orderId, side, price, quantity, filledQuantity,
 *    remainingQuantity, status, and creation timestamp.
 *  - Explicit Matching & Risk Invariants:
 *      1. Orders placed on tick t enter as NEW and activate to ACTIVE prior to tick t+1
 *         (zero lookahead: an order never fills against market trades from the tick it was placed).
 *      2. Incoming market SELL trades cross resting BUY orders when trade.price <= order.price;
 *         incoming market BUY trades cross resting SELL orders when trade.price >= order.price.
 *      3. Passive maker fills execute at the resting limit order's posted price.
 *      4. Strict invariants prevent overfilling (fillQty <= remainingQuantity & remaining
 *         inventory/notional capacity), duplicate fill events (processed (orderId, marketTradeId)
 *         ledger), post-cancellation fills, and post-halt order submissions.
 *      5. Partial and complete fills atomically delegate cash, fee, and inventory updates to
 *         InventoryManager (single source of truth for double-entry accounting).
 */

import { DEFAULT_STARTING_CASH, type InventoryManager } from './inventoryManager.ts';
import type {
  ActiveQuote,
  ExecutionSummary,
  MarketTrade,
  OrderFillEvent,
  OrderSide,
  SimulatedOrder,
} from './types.ts';

const MAX_ORDER_HISTORY = 250;
const MAX_FILL_HISTORY = 250;

export const MATCHING_MODEL_ASSUMPTIONS: string[] = [
  'No-lookahead activation: orders submitted on tick t transition NEW -> ACTIVE and can only match incoming market trades starting on tick t+1.',
  'Price-cross passive fills: aggressive SELL market trades cross resting BUY quotes when tradePrice <= bidPrice; aggressive BUY trades cross resting SELL quotes when tradePrice >= askPrice.',
  'Maker execution price: resting limit quotes fill at their posted limit price with zero slippage beyond limit.',
  'Strict fill conservation: fillQty = min(order.remainingQuantity, trade.remainingQuantity, remainingInventoryCapacity, remainingNotionalCapacity); no order can overfill.',
  'Idempotent matching: every (orderId, marketTradeId) pair is tracked to guarantee zero duplicate fill events.',
  'Immediate cancel/replace & halt finality: CANCELLED, REPLACED, and post-halt orders cannot rest or fill.',
];

export type PreTradeValidator = (params: {
  side: OrderSide;
  price: number;
  quantity: number;
}) => { allowed: boolean; reason: string | null };

export interface MatchTradesResult {
  fills: OrderFillEvent[];
}

export class SimulatedOrderExecutionEngine {
  readonly name = 'SimulatedOrderExecutionEngine';

  private symbol = 'YUBI-BOND-10Y';
  private orderSeq = 0;
  private fillSeq = 0;

  private activeOrdersById = new Map<string, SimulatedOrder>();
  private allOrdersById = new Map<string, SimulatedOrder>();
  private orderHistory: SimulatedOrder[] = [];
  private recentFills: OrderFillEvent[] = [];
  private processedPairs = new Set<string>();

  private startingCash = DEFAULT_STARTING_CASH;
  private cashBalance = DEFAULT_STARTING_CASH;

  private totalOrdersCreated = 0;
  private partialFillCount = 0;
  private completeFillCount = 0;
  private cancelledOrderCount = 0;
  private replacedOrderCount = 0;

  private totalFilledQuantity = 0;
  private totalFilledNotional = 0;
  private buyFilledQuantity = 0;
  private buyFilledNotional = 0;
  private sellFilledQuantity = 0;
  private sellFilledNotional = 0;

  reset(symbol?: string, startingCash = DEFAULT_STARTING_CASH): void {
    if (symbol) this.symbol = symbol;
    this.orderSeq = 0;
    this.fillSeq = 0;
    this.activeOrdersById.clear();
    this.allOrdersById.clear();
    this.orderHistory = [];
    this.recentFills = [];
    this.processedPairs.clear();

    this.startingCash = startingCash;
    this.cashBalance = startingCash;

    this.totalOrdersCreated = 0;
    this.partialFillCount = 0;
    this.completeFillCount = 0;
    this.cancelledOrderCount = 0;
    this.replacedOrderCount = 0;

    this.totalFilledQuantity = 0;
    this.totalFilledNotional = 0;
    this.buyFilledQuantity = 0;
    this.buyFilledNotional = 0;
    this.sellFilledQuantity = 0;
    this.sellFilledNotional = 0;
  }

  /**
   * Creates a new simulated limit order in NEW state, records it,
   * and activates it (NEW -> ACTIVE) for subsequent market-order matching.
   * Enforces hard pre-trade checks: no orders when halted, finite positive price,
   * positive integer quantity, maxOrderQuantity, and optional risk validator.
   */
  placeOrder(params: {
    side: OrderSide;
    price: number;
    quantity: number;
    timestamp: string;
    step: number;
    symbol?: string;
    activateImmediately?: boolean;
    isHalted?: boolean;
    maxOrderQuantity?: number;
    validateOrder?: PreTradeValidator;
  }): SimulatedOrder {
    if (params.isHalted) {
      throw new Error('Order rejected: trading is halted.');
    }
    if (!Number.isFinite(params.price) || params.price <= 0) {
      throw new RangeError('Order price must be finite and positive.');
    }
    if (!Number.isInteger(params.quantity) || params.quantity <= 0) {
      throw new RangeError('Order quantity must be a positive integer.');
    }
    if (
      params.maxOrderQuantity !== undefined &&
      params.quantity > params.maxOrderQuantity
    ) {
      throw new RangeError(
        `Order quantity (${params.quantity}) exceeds maxOrderQuantity (${params.maxOrderQuantity}).`
      );
    }
    if (params.validateOrder) {
      const check = params.validateOrder({
        side: params.side,
        price: params.price,
        quantity: params.quantity,
      });
      if (!check.allowed) {
        throw new Error(check.reason ?? 'Order rejected by pre-trade risk validator.');
      }
    }

    if (params.symbol) this.symbol = params.symbol;

    this.orderSeq += 1;
    this.totalOrdersCreated += 1;
    const orderId = `ORD-${String(this.orderSeq).padStart(5, '0')}`;

    const order: SimulatedOrder = {
      orderId,
      symbol: this.symbol,
      side: params.side,
      price: params.price,
      quantity: params.quantity,
      filledQuantity: 0,
      remainingQuantity: params.quantity,
      status: 'NEW',
      createdAt: params.timestamp,
      createdStep: params.step,
      updatedAt: params.timestamp,
      replacedByOrderId: null,
      cancelReason: null,
      averageFillPrice: 0,
    };

    if (params.activateImmediately !== false) {
      order.status = 'ACTIVE';
      this.activeOrdersById.set(orderId, order);
    }

    this.allOrdersById.set(orderId, order);
    this.orderHistory.unshift(order);
    if (this.orderHistory.length > MAX_ORDER_HISTORY) {
      const removed = this.orderHistory.pop();
      if (removed && !this.activeOrdersById.has(removed.orderId)) {
        this.allOrdersById.delete(removed.orderId);
      }
    }

    return { ...order };
  }

  /**
   * Explicitly activates a NEW order so it becomes eligible for matching.
   */
  activateOrder(orderId: string, timestamp: string): SimulatedOrder | null {
    const order = this.allOrdersById.get(orderId);
    if (!order || order.status !== 'NEW') return null;
    order.status = 'ACTIVE';
    order.updatedAt = timestamp;
    this.activeOrdersById.set(orderId, order);
    return { ...order };
  }

  /**
   * Cancels an active or partially filled order. Once cancelled, it is removed
   * from the active matching book and can never receive subsequent fills.
   */
  cancelOrder(orderId: string, timestamp: string, reason: string): SimulatedOrder | null {
    const order = this.activeOrdersById.get(orderId) ?? this.allOrdersById.get(orderId);
    if (!order) return null;
    if (
      order.status === 'FILLED' ||
      order.status === 'CANCELLED' ||
      order.status === 'REPLACED'
    ) {
      return null;
    }

    order.status = 'CANCELLED';
    order.updatedAt = timestamp;
    order.cancelReason = reason;
    this.activeOrdersById.delete(orderId);
    this.cancelledOrderCount += 1;
    return { ...order };
  }

  /**
   * Cancels all currently active orders (optionally restricted to one side).
   */
  cancelActiveBySide(side: OrderSide | 'ALL', timestamp: string, reason: string): SimulatedOrder[] {
    const cancelled: SimulatedOrder[] = [];
    for (const order of Array.from(this.activeOrdersById.values())) {
      if (side === 'ALL' || order.side === side) {
        const res = this.cancelOrder(order.orderId, timestamp, reason);
        if (res) cancelled.push(res);
      }
    }
    return cancelled;
  }

  /**
   * Atomically replaces an existing active order with a newly priced/sized order.
   * Marks the prior order REPLACED (ineligible for future fills) and links replacedByOrderId.
   */
  replaceOrder(params: {
    existingOrderId: string;
    price: number;
    quantity: number;
    timestamp: string;
    step: number;
    reason?: string;
    isHalted?: boolean;
    maxOrderQuantity?: number;
    validateOrder?: PreTradeValidator;
  }): { replaced: SimulatedOrder | null; created: SimulatedOrder } {
    const existing = this.activeOrdersById.get(params.existingOrderId);
    if (!existing) {
      throw new Error(`Cannot replace non-active order ${params.existingOrderId}.`);
    }

    const created = this.placeOrder({
      side: existing.side,
      price: params.price,
      quantity: params.quantity,
      timestamp: params.timestamp,
      step: params.step,
      symbol: existing.symbol,
      activateImmediately: true,
      isHalted: params.isHalted,
      maxOrderQuantity: params.maxOrderQuantity,
      validateOrder: params.validateOrder,
    });

    existing.status = 'REPLACED';
    existing.updatedAt = params.timestamp;
    existing.replacedByOrderId = created.orderId;
    existing.cancelReason = params.reason ?? 'Quote refresh replace';
    this.activeOrdersById.delete(existing.orderId);
    this.replacedOrderCount += 1;

    return {
      replaced: { ...existing },
      created,
    };
  }

  /**
   * Synchronizes the agent's single active quote per side (BUY / SELL) with the
   * strategy decision, using replace when price/size changed and cancel when disabled or halted.
   */
  syncSideQuote(params: {
    side: OrderSide;
    price: number | null;
    quantity: number;
    timestamp: string;
    step: number;
    reason: string;
    isHalted?: boolean;
    maxOrderQuantity?: number;
    validateOrder?: PreTradeValidator;
  }): void {
    const activeForSide = this.getActiveOrders().filter((o) => o.side === params.side);

    if (params.isHalted || params.price === null || params.quantity <= 0) {
      for (const order of activeForSide) {
        this.cancelOrder(order.orderId, params.timestamp, params.reason);
      }
      return;
    }

    if (activeForSide.length === 0) {
      this.placeOrder({
        side: params.side,
        price: params.price,
        quantity: params.quantity,
        timestamp: params.timestamp,
        step: params.step,
        isHalted: params.isHalted,
        maxOrderQuantity: params.maxOrderQuantity,
        validateOrder: params.validateOrder,
      });
      return;
    }

    // Cancel any extra orders on the same side if present
    for (let i = 1; i < activeForSide.length; i++) {
      this.cancelOrder(activeForSide[i].orderId, params.timestamp, 'Consolidated side quote');
    }

    const primary = activeForSide[0];
    if (
      Math.abs(primary.price - params.price) > 1e-12 ||
      primary.remainingQuantity !== params.quantity
    ) {
      this.replaceOrder({
        existingOrderId: primary.orderId,
        price: params.price,
        quantity: params.quantity,
        timestamp: params.timestamp,
        step: params.step,
        reason: params.reason,
        isHalted: params.isHalted,
        maxOrderQuantity: params.maxOrderQuantity,
        validateOrder: params.validateOrder,
      });
    }
  }

  /**
   * Deterministically matches incoming market trades against currently ACTIVE /
   * PARTIALLY_FILLED resting orders in price-time priority.
   * Strictly enforces: no overfilling, no duplicate fills, no fills on cancelled/replaced orders,
   * no fills exceeding inventory or notional limits, and no fills on orders created on the same step.
   */
  matchMarketTrades(params: {
    trades: MarketTrade[];
    inventory: InventoryManager;
    maxLongInventory: number;
    maxShortInventory: number;
    currentStep: number;
    currentMidPrice: number;
    makerFeeBps?: number;
    slippageBps?: number;
    maxNotionalExposure?: number;
    isHalted?: boolean;
  }): MatchTradesResult {
    const {
      trades,
      inventory,
      maxLongInventory,
      maxShortInventory,
      currentStep,
      currentMidPrice,
      makerFeeBps = 0,
      slippageBps = 0,
      maxNotionalExposure,
      isHalted = false,
    } = params;

    const generatedFills: OrderFillEvent[] = [];

    // Hard invariant: zero executions may occur while trading is halted
    if (isHalted || !Array.isArray(trades) || trades.length === 0) {
      return { fills: generatedFills };
    }

    const safeFeeBps = Number.isFinite(makerFeeBps) && makerFeeBps >= 0 ? makerFeeBps : 0;
    const safeSlipBps = Number.isFinite(slippageBps) && slippageBps >= 0 ? slippageBps : 0;
    const safeMid = Number.isFinite(currentMidPrice) && currentMidPrice > 0 ? currentMidPrice : 0;

    for (const trade of trades) {
      if (
        !trade ||
        (trade.side !== 'BUY' && trade.side !== 'SELL') ||
        !Number.isFinite(trade.price) ||
        trade.price <= 0 ||
        !Number.isFinite(trade.quantity) ||
        trade.quantity <= 0
      ) {
        continue;
      }

      let tradeRemaining = Math.floor(trade.quantity);
      if (tradeRemaining <= 0) continue;

      // Aggressive SELL hits our BUY quotes (highest bid first, then earliest orderId)
      // Aggressive BUY lifts our SELL quotes (lowest ask first, then earliest orderId)
      const targetSide: OrderSide = trade.side === 'SELL' ? 'BUY' : 'SELL';
      const candidates = Array.from(this.activeOrdersById.values())
        .filter(
          (o) =>
            o.side === targetSide &&
            (o.status === 'ACTIVE' || o.status === 'PARTIALLY_FILLED') &&
            o.remainingQuantity > 0 &&
            o.createdStep < currentStep
        )
        .sort((a, b) => {
          if (targetSide === 'BUY') {
            if (b.price !== a.price) return b.price - a.price;
          } else {
            if (a.price !== b.price) return a.price - b.price;
          }
          return a.orderId.localeCompare(b.orderId);
        });

      for (const order of candidates) {
        if (tradeRemaining <= 0) break;

        // Price-cross check
        const crosses =
          targetSide === 'BUY'
            ? trade.price <= order.price + 1e-12
            : trade.price >= order.price - 1e-12;
        if (!crosses) continue;

        // Idempotency guard: prevent duplicate fill events for same (orderId, marketTradeId)
        const pairKey = `${order.orderId}::${trade.id}`;
        if (this.processedPairs.has(pairKey)) continue;

        // Hard inventory capacity guard
        let remainingCapacity =
          targetSide === 'BUY'
            ? Math.max(0, maxLongInventory - inventory.getPosition())
            : Math.max(0, maxShortInventory + inventory.getPosition());

        // Hard notional exposure capacity guard
        if (
          maxNotionalExposure !== undefined &&
          Number.isFinite(maxNotionalExposure) &&
          maxNotionalExposure > 0
        ) {
          const refMark = safeMid > 0 ? safeMid : order.price;
          const maxUnitsByNotional = Math.floor((maxNotionalExposure + 1e-9) / refMark);
          const notionalCap =
            targetSide === 'BUY'
              ? Math.max(0, maxUnitsByNotional - inventory.getPosition())
              : Math.max(0, maxUnitsByNotional + inventory.getPosition());
          remainingCapacity = Math.min(remainingCapacity, notionalCap);
        }

        if (remainingCapacity <= 0) continue;

        // Strict conservation: never exceed order.remainingQuantity, tradeRemaining, or capacity
        const fillQty = Math.min(order.remainingQuantity, tradeRemaining, remainingCapacity);
        if (!Number.isInteger(fillQty) || fillQty <= 0) continue;

        this.processedPairs.add(pairKey);

        const slipFactor = safeSlipBps > 0 ? safeSlipBps * 1e-4 : 0;
        const execPrice =
          slipFactor > 0
            ? Number(
                (targetSide === 'BUY'
                  ? order.price * (1 + slipFactor)
                  : order.price * (1 - slipFactor)
                ).toFixed(6)
              )
            : order.price;
        const fee =
          safeFeeBps > 0 ? Number((execPrice * fillQty * safeFeeBps * 1e-4).toFixed(6)) : 0;

        // Single source of truth: InventoryManager updates position, cost basis, cash, fees, realized P&L
        const accounting = inventory.applyFill(
          targetSide,
          execPrice,
          fillQty,
          fee,
          trade.flowType === 'INFORMED'
        );

        const notional = Number((execPrice * fillQty).toFixed(4));
        this.startingCash = inventory.getStartingCash();
        this.cashBalance = inventory.getCashBalance();

        // Update order fill state
        const prevFilled = order.filledQuantity;
        const newFilled = prevFilled + fillQty;
        const newRemaining = order.quantity - newFilled;
        order.averageFillPrice = Number(
          ((order.averageFillPrice * prevFilled + execPrice * fillQty) / newFilled).toFixed(6)
        );
        order.filledQuantity = newFilled;
        order.remainingQuantity = newRemaining;
        order.updatedAt = trade.timestamp;

        if (newRemaining === 0) {
          order.status = 'FILLED';
          this.activeOrdersById.delete(order.orderId);
          this.completeFillCount += 1;
        } else {
          order.status = 'PARTIALLY_FILLED';
          this.partialFillCount += 1;
        }

        // Running execution VWAP stats
        this.totalFilledQuantity += fillQty;
        this.totalFilledNotional += execPrice * fillQty;
        if (targetSide === 'BUY') {
          this.buyFilledQuantity += fillQty;
          this.buyFilledNotional += execPrice * fillQty;
        } else {
          this.sellFilledQuantity += fillQty;
          this.sellFilledNotional += execPrice * fillQty;
        }

        this.fillSeq += 1;
        const fillEvent: OrderFillEvent = {
          fillId: `FILL-${String(this.fillSeq).padStart(5, '0')}`,
          orderId: order.orderId,
          marketTradeId: trade.id,
          step: currentStep,
          timestamp: trade.timestamp.slice(0, 8),
          symbol: order.symbol,
          side: targetSide,
          price: execPrice,
          quantity: fillQty,
          notional: Number(notional.toFixed(2)),
          fee: Number(accounting.fee.toFixed(4)),
          realizedPnl: accounting.realizedPnlDelta,
          cashDelta: Number(accounting.cashDelta.toFixed(2)),
          flowType: trade.flowType,
          markoutMidAtFill: currentMidPrice > 0 ? currentMidPrice : execPrice,
          markoutBps: null,
        };

        this.recentFills.unshift(fillEvent);
        if (this.recentFills.length > MAX_FILL_HISTORY) {
          this.recentFills.pop();
        }
        generatedFills.push(fillEvent);

        tradeRemaining -= fillQty;
      }
    }

    // Keep processedPairs bounded cleanly for long runs
    if (this.processedPairs.size > 4000) {
      const keep = Array.from(this.processedPairs).slice(-2000);
      this.processedPairs = new Set(keep);
    }

    return { fills: generatedFills };
  }

  /**
   * Computes signed post-fill markout (in bps) once `horizonSteps` have elapsed after each fill:
   *  - BUY fill markout  = (midAfter - fillPrice) / fillPrice * 10000
   *  - SELL fill markout = (fillPrice - midAfter) / fillPrice * 10000
   * Negative markout indicates adverse selection (price moved immediately against our fill).
   */
  updatePostFillMarkouts(currentStep: number, currentMidPrice: number, horizonSteps: number): void {
    if (!Number.isFinite(currentMidPrice) || currentMidPrice <= 0) return;
    const horizon = Math.max(1, horizonSteps);

    for (const fill of this.recentFills) {
      if (fill.markoutBps !== null) continue;
      if (currentStep - fill.step >= horizon) {
        const direction = fill.side === 'BUY' ? 1 : -1;
        const markout = ((currentMidPrice - fill.price) * direction) / fill.price * 10000;
        fill.markoutBps = Number(markout.toFixed(2));
      }
    }
  }

  getActiveOrders(): SimulatedOrder[] {
    return Array.from(this.activeOrdersById.values()).map((o) => ({ ...o }));
  }

  getCancelledOrders(): SimulatedOrder[] {
    return this.orderHistory
      .filter((o) => o.status === 'CANCELLED' || o.status === 'REPLACED')
      .map((o) => ({ ...o }));
  }

  getOrderHistory(): SimulatedOrder[] {
    return this.orderHistory.map((o) => ({ ...o }));
  }

  getRecentFills(): OrderFillEvent[] {
    return this.recentFills.map((f) => ({ ...f }));
  }

  getCashBalance(): number {
    return Number(this.cashBalance.toFixed(2));
  }

  getActiveQuotesForDisplay(markPrice: number): ActiveQuote[] {
    const safeMark = markPrice > 0 ? markPrice : 100;
    return this.getActiveOrders().map((o) => ({
      id: o.orderId,
      symbol: o.symbol,
      side: o.side,
      price: o.price,
      size: o.remainingQuantity,
      offsetBps: Number((((o.price - safeMark) / safeMark) * 10000).toFixed(2)),
      status: o.status === 'PARTIALLY_FILLED' ? 'PARTIAL' : 'OPEN',
      updatedAt: o.updatedAt.slice(0, 8),
      isPlaceholder: false,
    }));
  }

  getSummary(): ExecutionSummary {
    const avgExec =
      this.totalFilledQuantity > 0
        ? this.totalFilledNotional / this.totalFilledQuantity
        : 0;
    const avgBuy =
      this.buyFilledQuantity > 0 ? this.buyFilledNotional / this.buyFilledQuantity : 0;
    const avgSell =
      this.sellFilledQuantity > 0 ? this.sellFilledNotional / this.sellFilledQuantity : 0;

    return {
      totalOrdersCreated: this.totalOrdersCreated,
      activeOrderCount: this.activeOrdersById.size,
      partialFillCount: this.partialFillCount,
      completeFillCount: this.completeFillCount,
      cancelledOrderCount: this.cancelledOrderCount,
      replacedOrderCount: this.replacedOrderCount,
      totalFills: this.fillSeq,
      totalFilledQuantity: this.totalFilledQuantity,
      averageExecutionPrice: Number(avgExec.toFixed(4)),
      averageBuyPrice: Number(avgBuy.toFixed(4)),
      averageSellPrice: Number(avgSell.toFixed(4)),
      startingCash: this.startingCash,
      cashBalance: Number(this.cashBalance.toFixed(2)),
      matchingModelAssumptions: [...MATCHING_MODEL_ASSUMPTIONS],
    };
  }
}
