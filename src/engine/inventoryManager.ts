/**
 * Deterministic Inventory & Financial Accounting Manager (Module 06 — Phases 4 & 6).
 *
 * Single source of truth for:
 *  - Signed inventory position & weighted average entry price (VWAP cost basis)
 *  - Cumulative purchased and sold quantities
 *  - Double-entry cash balance (startingCash + cash inflows - cash outflows - fees)
 *  - Realized P&L (strictly gross, before transaction fees)
 *  - Mark-to-market Unrealized P&L
 *  - Gross P&L = Realized P&L + Unrealized P&L
 *  - Transaction Fees (tracked separately and deducted ONCE from cash and Net P&L)
 *  - Net P&L = Gross P&L - Transaction Fees
 *  - Accounting Identity Check:
 *      (cashBalance + position * markPrice) === (startingCash + netPnl)
 */

import type { IInventoryManager } from './contracts.ts';
import type { FinancialAccountingSnapshot, OrderSide } from './types.ts';

export const DEFAULT_STARTING_CASH = 100000;

export const ACCOUNTING_CONVENTIONS: string[] = [
  'Realized P&L (Gross): Recognized on closing or flipping quantities using weighted average cost basis: (execPrice - avgEntryPrice) × closingQty × direction, before fees.',
  'Unrealized P&L (Mark-to-Market): Open inventory is marked to the latest mid-price: (markPrice - avgEntryPrice) × currentInventory.',
  'Gross vs. Net P&L (Zero Double-Counting): Gross P&L = Realized P&L + Unrealized P&L. Transaction fees are accumulated separately and subtracted exactly once: Net P&L = Gross P&L - Transaction Fees.',
  'Double-Entry Cash Identity: BUY fills debit cash by (price × qty + fee); SELL fills credit cash by (price × qty - fee). Total Equity = Cash Balance + Position × Mark Price ≡ Starting Cash + Net P&L.',
];

export interface FillAccountingResult {
  realizedPnlDelta: number;
  newPosition: number;
  averageEntryPrice: number;
  fee: number;
  cashDelta: number;
}

export class InventoryManager implements IInventoryManager {
  readonly name = 'InventoryManager';

  private startingCash: number;
  private cashBalance: number;
  private position = 0;
  private averageEntryPrice = 0;
  private realizedPnl = 0;
  private totalFees = 0;
  private peakNetPnl = 0;
  private maxDrawdown = 0;
  private peakAbsInventory = 0;
  private totalFilledVolume = 0;
  private totalPurchasedQuantity = 0;
  private totalSoldQuantity = 0;
  private tradeCount = 0;
  private informedFillCount = 0;

  constructor(startingCash = DEFAULT_STARTING_CASH) {
    if (!Number.isFinite(startingCash) || startingCash <= 0) {
      throw new RangeError('Starting cash must be finite and positive.');
    }
    this.startingCash = startingCash;
    this.cashBalance = startingCash;
  }

  reset(startingCash?: number): void {
    if (startingCash !== undefined) {
      if (!Number.isFinite(startingCash) || startingCash <= 0) {
        throw new RangeError('Starting cash must be finite and positive.');
      }
      this.startingCash = startingCash;
    }
    this.cashBalance = this.startingCash;
    this.position = 0;
    this.averageEntryPrice = 0;
    this.realizedPnl = 0;
    this.totalFees = 0;
    this.peakNetPnl = 0;
    this.maxDrawdown = 0;
    this.peakAbsInventory = 0;
    this.totalFilledVolume = 0;
    this.totalPurchasedQuantity = 0;
    this.totalSoldQuantity = 0;
    this.tradeCount = 0;
    this.informedFillCount = 0;
  }

  /**
   * Seeds a non-zero starting inventory at `markPrice` while preserving exact
   * initial equity = startingCash (cashBalance is adjusted by -quantity * markPrice
   * so starting netPnl is 0 and double-entry identity holds from tick 0).
   */
  seedInitialInventory(quantity: number, markPrice: number): void {
    if (!Number.isInteger(quantity)) {
      throw new RangeError('Starting inventory must be an integer.');
    }
    if (quantity === 0) return;
    if (!Number.isFinite(markPrice) || markPrice <= 0) {
      throw new RangeError('Mark price must be finite and positive when seeding inventory.');
    }
    this.position = quantity;
    this.averageEntryPrice = markPrice;
    this.cashBalance = this.startingCash - quantity * markPrice;
    this.peakAbsInventory = Math.max(this.peakAbsInventory, Math.abs(quantity));
  }

  getStartingCash(): number {
    return Number(this.startingCash.toFixed(2));
  }

  getCashBalance(): number {
    return Number(this.cashBalance.toFixed(4));
  }

  getPosition(): number {
    return this.position;
  }

  getAverageEntryPrice(): number {
    return this.averageEntryPrice;
  }

  getRealizedPnl(): number {
    return Number(this.realizedPnl.toFixed(4));
  }

  getTotalFees(): number {
    return Number(this.totalFees.toFixed(4));
  }

  getUnrealizedPnl(markPrice: number): number {
    if (this.position === 0 || !Number.isFinite(markPrice) || markPrice <= 0) {
      return 0;
    }
    const unrealized = (markPrice - this.averageEntryPrice) * this.position;
    return Number(unrealized.toFixed(4));
  }

  getGrossPnl(markPrice: number): number {
    const unrealized =
      this.position === 0 || !Number.isFinite(markPrice) || markPrice <= 0
        ? 0
        : (markPrice - this.averageEntryPrice) * this.position;
    return Number((this.realizedPnl + unrealized).toFixed(4));
  }

  getTotalNetPnl(markPrice: number): number {
    const unrealized =
      this.position === 0 || !Number.isFinite(markPrice) || markPrice <= 0
        ? 0
        : (markPrice - this.averageEntryPrice) * this.position;
    return Number((this.realizedPnl + unrealized - this.totalFees).toFixed(4));
  }

  getPeakNetPnl(): number {
    return Number(this.peakNetPnl.toFixed(4));
  }

  getCurrentDrawdown(markPrice: number): number {
    const netPnl = this.getTotalNetPnl(markPrice);
    const peak = Math.max(this.peakNetPnl, netPnl);
    return Number(Math.max(0, peak - netPnl).toFixed(4));
  }

  getMaxDrawdown(): number {
    return Number(this.maxDrawdown.toFixed(4));
  }

  getPeakAbsInventory(): number {
    return this.peakAbsInventory;
  }

  getTotalFilledVolume(): number {
    return this.totalFilledVolume;
  }

  getTotalPurchasedQuantity(): number {
    return this.totalPurchasedQuantity;
  }

  getTotalSoldQuantity(): number {
    return this.totalSoldQuantity;
  }

  getTradeCount(): number {
    return this.tradeCount;
  }

  getInformedFillCount(): number {
    return this.informedFillCount;
  }

  getInventoryExposureNotional(markPrice: number): number {
    if (!Number.isFinite(markPrice) || markPrice <= 0) return 0;
    return Number((Math.abs(this.position) * markPrice).toFixed(2));
  }

  getSignedExposureNotional(markPrice: number): number {
    if (!Number.isFinite(markPrice) || markPrice <= 0) return 0;
    return Number((this.position * markPrice).toFixed(2));
  }

  /**
   * Updates drawdown peak tracking at the latest mark price.
   */
  markToMarket(markPrice: number): {
    realizedPnl: number;
    unrealizedPnl: number;
    grossPnl: number;
    totalFees: number;
    netPnl: number;
    drawdown: number;
  } {
    const rawUnrealized =
      this.position === 0 || !Number.isFinite(markPrice) || markPrice <= 0
        ? 0
        : (markPrice - this.averageEntryPrice) * this.position;
    const rawGross = this.realizedPnl + rawUnrealized;
    const rawNet = rawGross - this.totalFees;

    if (rawNet > this.peakNetPnl) {
      this.peakNetPnl = rawNet;
    }
    const rawDrawdown = Math.max(0, this.peakNetPnl - rawNet);
    if (rawDrawdown > this.maxDrawdown) {
      this.maxDrawdown = rawDrawdown;
    }

    return {
      realizedPnl: Number(this.realizedPnl.toFixed(4)),
      unrealizedPnl: Number(rawUnrealized.toFixed(4)),
      grossPnl: Number(rawGross.toFixed(4)),
      totalFees: Number(this.totalFees.toFixed(4)),
      netPnl: Number(rawNet.toFixed(4)),
      drawdown: Number(rawDrawdown.toFixed(4)),
    };
  }

  /**
   * Produces a complete, auditable financial accounting snapshot including
   * exact double-entry reconciliation between cash+position equity and startingCash+netPnl.
   */
  getAccountingSnapshot(markPrice: number): FinancialAccountingSnapshot {
    const safeMark = Number.isFinite(markPrice) && markPrice > 0 ? markPrice : 0;
    const rawUnrealized =
      this.position === 0 || safeMark <= 0 ? 0 : (safeMark - this.averageEntryPrice) * this.position;
    const rawGross = this.realizedPnl + rawUnrealized;
    const rawNet = rawGross - this.totalFees;
    const rawPositionValue = this.position * safeMark;
    const rawTotalEquity = this.cashBalance + rawPositionValue;
    const rawExpectedEquity = this.startingCash + rawNet;
    const rawDiscrepancy = Math.abs(rawTotalEquity - rawExpectedEquity);
    const currentDrawdown = Math.max(0, Math.max(this.peakNetPnl, rawNet) - rawNet);

    return {
      startingCash: Number(this.startingCash.toFixed(2)),
      cashBalance: Number(this.cashBalance.toFixed(4)),
      currentInventory: this.position,
      averageEntryPrice: Number(this.averageEntryPrice.toFixed(4)),
      markPrice: Number(safeMark.toFixed(4)),
      positionMarketValue: Number(rawPositionValue.toFixed(4)),
      totalEquity: Number(rawTotalEquity.toFixed(4)),
      totalPurchasedQuantity: this.totalPurchasedQuantity,
      totalSoldQuantity: this.totalSoldQuantity,
      realizedPnl: Number(this.realizedPnl.toFixed(4)),
      unrealizedPnl: Number(rawUnrealized.toFixed(4)),
      grossPnl: Number(rawGross.toFixed(4)),
      transactionFees: Number(this.totalFees.toFixed(4)),
      netPnl: Number(rawNet.toFixed(4)),
      inventoryExposureNotional: Number((Math.abs(this.position) * safeMark).toFixed(2)),
      signedExposureNotional: Number((this.position * safeMark).toFixed(2)),
      peakNetPnl: Number(this.peakNetPnl.toFixed(4)),
      currentDrawdown: Number(currentDrawdown.toFixed(4)),
      maxDrawdown: Number(this.maxDrawdown.toFixed(4)),
      accountingDiscrepancy: Number(rawDiscrepancy.toFixed(6)),
      isInternallyConsistent: rawDiscrepancy < 1e-3,
      conventions: [...ACCOUNTING_CONVENTIONS],
    };
  }

  /**
   * Applies an executed fill using exact average-cost accounting and double-entry cash flow.
   * Handles opening, adding, partial/full closing, and position flips across zero.
   * Transaction fees are debited from cash and tracked in totalFees — never double-counted in realizedPnl.
   */
  applyFill(
    side: OrderSide,
    price: number,
    quantity: number,
    fee = 0,
    isInformed = false
  ): FillAccountingResult {
    if (!Number.isFinite(price) || price <= 0) {
      throw new RangeError('Fill price must be finite and positive.');
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new RangeError('Fill quantity must be a positive integer.');
    }
    if (!Number.isFinite(fee) || fee < 0) {
      throw new RangeError('Fill fee must be finite and non-negative.');
    }

    const signedQty = side === 'BUY' ? quantity : -quantity;
    let realizedDelta = 0;

    if (this.position === 0) {
      this.position = signedQty;
      this.averageEntryPrice = price;
    } else if (Math.sign(this.position) === Math.sign(signedQty)) {
      // Increasing existing position -> update weighted average cost
      const totalAbs = Math.abs(this.position) + quantity;
      this.averageEntryPrice =
        (this.averageEntryPrice * Math.abs(this.position) + price * quantity) / totalAbs;
      this.position += signedQty;
    } else {
      // Closing or flipping existing position
      const closingQty = Math.min(Math.abs(this.position), quantity);
      const direction = Math.sign(this.position); // +1 if long, -1 if short
      realizedDelta = (price - this.averageEntryPrice) * closingQty * direction;
      this.realizedPnl += realizedDelta;

      const remainingAfterClose = this.position + signedQty;
      if (remainingAfterClose === 0) {
        this.position = 0;
        this.averageEntryPrice = 0;
      } else if (Math.sign(remainingAfterClose) === direction) {
        // Partially reduced existing position -> entry basis unchanged
        this.position = remainingAfterClose;
      } else {
        // Flipped across zero -> new position opened at current fill price
        this.position = remainingAfterClose;
        this.averageEntryPrice = price;
      }
    }

    // Double-entry cash flow: BUY debits (notional + fee), SELL credits (notional - fee)
    const notional = price * quantity;
    const cashDelta = side === 'BUY' ? -(notional + fee) : notional - fee;
    this.cashBalance += cashDelta;

    this.totalFees += fee;
    this.totalFilledVolume += quantity;
    if (side === 'BUY') {
      this.totalPurchasedQuantity += quantity;
    } else {
      this.totalSoldQuantity += quantity;
    }
    this.tradeCount += 1;
    if (isInformed) {
      this.informedFillCount += 1;
    }
    this.peakAbsInventory = Math.max(this.peakAbsInventory, Math.abs(this.position));

    return {
      realizedPnlDelta: Number(realizedDelta.toFixed(4)),
      newPosition: this.position,
      averageEntryPrice: Number(this.averageEntryPrice.toFixed(6)),
      fee: Number(fee.toFixed(6)),
      cashDelta: Number(cashDelta.toFixed(4)),
    };
  }
}
