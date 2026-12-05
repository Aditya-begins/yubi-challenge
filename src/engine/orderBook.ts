/**
 * Deterministic L2 Limit Order Book Engine.
 * Maintains strict financial invariants:
 *  - All prices are finite, positive, and aligned to tickSize.
 *  - All quantities and order counts are positive integers.
 *  - Bids are strictly descending; asks are strictly ascending.
 *  - Non-crossed invariant always holds: bestBid < bestAsk (spread >= tickSize).
 */

import type { IOrderBookEngine } from './contracts.ts';
import type { OrderBookSnapshot, OrderSide, PriceLevel } from './types.ts';
import type { DeterministicPRNG } from './prng.ts';

export interface MarketOrderFill {
  price: number;
  quantity: number;
}

export interface BookLiquidityParams {
  referencePrice: number;
  baseHalfSpreadTicks: number;
  baseDepthPerLevel: number;
  bidBias: number; // > 1 thicker bids, < 1 thicker asks
}

export function roundToTick(price: number, tickSize: number): number {
  const ticks = Math.round(price / tickSize);
  const minTicks = 1;
  const safeTicks = Math.max(minTicks, ticks);
  // Mitigate floating-point representation drift
  const decimals = Math.max(0, Math.ceil(-Math.log10(tickSize)));
  return Number((safeTicks * tickSize).toFixed(Math.min(8, decimals + 2)));
}

export class LimitOrderBook implements IOrderBookEngine {
  readonly name = 'LimitOrderBook';

  private readonly symbol: string;
  private readonly tickSize: number;
  private readonly targetDepthLevels: number;
  private bidsMap: Map<number, PriceLevel> = new Map();
  private asksMap: Map<number, PriceLevel> = new Map();
  private sequence = 0;
  private lastTimestamp = '09:30:00.000';

  constructor(symbol: string, tickSize: number, targetDepthLevels = 10) {
    if (!Number.isFinite(tickSize) || tickSize <= 0) {
      throw new RangeError('tickSize must be a finite positive number.');
    }
    if (!Number.isInteger(targetDepthLevels) || targetDepthLevels < 2) {
      throw new RangeError('targetDepthLevels must be an integer >= 2.');
    }
    this.symbol = symbol;
    this.tickSize = tickSize;
    this.targetDepthLevels = targetDepthLevels;
  }

  /**
   * Seeds a fresh multi-level order book around an initial reference price.
   */
  initialize(
    params: BookLiquidityParams,
    prng: DeterministicPRNG,
    timestamp: string
  ): void {
    this.bidsMap.clear();
    this.asksMap.clear();
    this.sequence = 0;
    this.lastTimestamp = timestamp;
    this.rebuildAroundReference(params, prng, timestamp);
  }

  /**
   * Updates liquidity levels around a new reference price while preserving
   * realistic resting depth churn and guaranteeing non-crossed invariants.
   */
  refreshLiquidity(
    params: BookLiquidityParams,
    prng: DeterministicPRNG,
    timestamp: string
  ): void {
    this.lastTimestamp = timestamp;
    const halfSpreadTicks = Math.max(1, Math.round(params.baseHalfSpreadTicks));
    const minValidBid = roundToTick(this.tickSize * 2, this.tickSize);
    const clampedRef = Math.max(params.referencePrice, minValidBid + halfSpreadTicks * this.tickSize);

    const anchorBid = Math.max(
      this.tickSize,
      roundToTick(clampedRef - halfSpreadTicks * this.tickSize, this.tickSize)
    );
    const anchorAsk = roundToTick(
      Math.max(anchorBid + this.tickSize, clampedRef + halfSpreadTicks * this.tickSize),
      this.tickSize
    );

    // Prune stale levels that cross the new anchor or drift too far from the top of book
    const maxDistance = (this.targetDepthLevels + 3) * this.tickSize;
    for (const price of Array.from(this.bidsMap.keys())) {
      if (price >= anchorAsk || anchorBid - price > maxDistance) {
        this.bidsMap.delete(price);
      }
    }
    for (const price of Array.from(this.asksMap.keys())) {
      if (price <= anchorBid || price - anchorAsk > maxDistance) {
        this.asksMap.delete(price);
      }
    }

    // Apply random liquidity arrivals & cancellations to surviving levels
    this.churnSide(this.bidsMap, prng);
    this.churnSide(this.asksMap, prng);

    // Ensure at least targetDepthLevels resting bid and ask levels exist
    for (let i = 0; i < this.targetDepthLevels; i++) {
      const bidPrice = roundToTick(anchorBid - i * this.tickSize, this.tickSize);
      if (bidPrice >= this.tickSize && bidPrice < anchorAsk) {
        const depthFactor = 1 + i * 0.14;
        const targetQty = Math.max(
          10,
          Math.round(
            params.baseDepthPerLevel *
              depthFactor *
              params.bidBias *
              (0.65 + prng.next() * 0.7)
          )
        );
        const existing = this.bidsMap.get(bidPrice);
        if (!existing) {
          this.bidsMap.set(bidPrice, {
            price: bidPrice,
            size: targetQty,
            orderCount: Math.max(1, Math.round(targetQty / 30)),
          });
        } else if (existing.size < params.baseDepthPerLevel * 0.35) {
          const added = Math.max(10, Math.round(targetQty * 0.5));
          existing.size += added;
          existing.orderCount = Math.max(1, existing.orderCount + Math.max(1, Math.round(added / 35)));
        }
      }

      const askPrice = roundToTick(anchorAsk + i * this.tickSize, this.tickSize);
      if (askPrice > anchorBid) {
        const depthFactor = 1 + i * 0.14;
        const askBias = 2 - params.bidBias;
        const targetQty = Math.max(
          10,
          Math.round(
            params.baseDepthPerLevel *
              depthFactor *
              Math.max(0.55, askBias) *
              (0.65 + prng.next() * 0.7)
          )
        );
        const existing = this.asksMap.get(askPrice);
        if (!existing) {
          this.asksMap.set(askPrice, {
            price: askPrice,
            size: targetQty,
            orderCount: Math.max(1, Math.round(targetQty / 30)),
          });
        } else if (existing.size < params.baseDepthPerLevel * 0.35) {
          const added = Math.max(10, Math.round(targetQty * 0.5));
          existing.size += added;
          existing.orderCount = Math.max(1, existing.orderCount + Math.max(1, Math.round(added / 35)));
        }
      }
    }

    this.enforceNonCrossedInvariant();
    this.sequence += 1;
  }

  /**
   * Executes an aggressive incoming market order against resting book liquidity
   * in strict price priority, updating quantities and removing exhausted levels.
   */
  executeMarketOrder(
    side: OrderSide,
    quantity: number,
    timestamp: string
  ): MarketOrderFill[] {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new RangeError('Market order quantity must be a positive integer.');
    }

    this.lastTimestamp = timestamp;
    const bookSide = side === 'BUY' ? this.asksMap : this.bidsMap;
    const sortedLevels = Array.from(bookSide.values()).sort((a, b) =>
      side === 'BUY' ? a.price - b.price : b.price - a.price
    );

    const fills: MarketOrderFill[] = [];
    let remaining = quantity;

    // Preserve at least the deepest level partially so book never becomes empty
    for (let idx = 0; idx < sortedLevels.length && remaining > 0; idx++) {
      const level = sortedLevels[idx];
      const isLastLevel = idx === sortedLevels.length - 1;
      const maxFillable = isLastLevel ? Math.max(0, level.size - 1) : level.size;
      if (maxFillable <= 0) continue;

      const fillQty = Math.min(remaining, maxFillable);
      fills.push({ price: level.price, quantity: fillQty });
      remaining -= fillQty;

      const nextSize = level.size - fillQty;
      if (nextSize <= 0) {
        bookSide.delete(level.price);
      } else {
        level.size = nextSize;
        level.orderCount = Math.max(1, Math.min(level.orderCount, Math.ceil(nextSize / 20)));
      }
    }

    // Maintain standing deep backstop levels so extreme sweeps never collapse book below 2 levels
    const minLevels = Math.min(3, this.targetDepthLevels);
    if (bookSide.size < minLevels) {
      const remainingLevels = Array.from(bookSide.values()).sort((a, b) =>
        side === 'BUY' ? a.price - b.price : b.price - a.price
      );
      const anchor = remainingLevels[remainingLevels.length - 1];
      if (anchor) {
        let offset = 1;
        while (bookSide.size < minLevels && offset <= minLevels + 2) {
          const nextPrice =
            side === 'BUY'
              ? roundToTick(anchor.price + offset * this.tickSize, this.tickSize)
              : roundToTick(anchor.price - offset * this.tickSize, this.tickSize);
          offset += 1;
          if (nextPrice >= this.tickSize && !bookSide.has(nextPrice)) {
            bookSide.set(nextPrice, {
              price: nextPrice,
              size: 120,
              orderCount: 4,
            });
          }
        }
      }
    }

    this.sequence += 1;
    return fills;
  }

  getSnapshot(): OrderBookSnapshot {
    const bids = Array.from(this.bidsMap.values())
      .sort((a, b) => b.price - a.price)
      .slice(0, this.targetDepthLevels)
      .map((l) => ({ ...l }));

    const asks = Array.from(this.asksMap.values())
      .sort((a, b) => a.price - b.price)
      .slice(0, this.targetDepthLevels)
      .map((l) => ({ ...l }));

    if (bids.length === 0 || asks.length === 0) {
      throw new Error('LimitOrderBook invariant violated: book side is empty.');
    }

    const bestBid = bids[0].price;
    const bestAsk = asks[0].price;
    if (bestBid >= bestAsk) {
      throw new Error(
        `LimitOrderBook invariant violated: crossed book (bestBid=${bestBid}, bestAsk=${bestAsk}).`
      );
    }

    const midPrice = Number(((bestBid + bestAsk) / 2).toFixed(4));
    const spread = Number((bestAsk - bestBid).toFixed(4));
    const spreadBps = Number(((spread / midPrice) * 10000).toFixed(2));

    // Order-book imbalance over top 5 levels
    const topN = 5;
    const bidVol = bids.slice(0, topN).reduce((sum, l) => sum + l.size, 0);
    const askVol = asks.slice(0, topN).reduce((sum, l) => sum + l.size, 0);
    const denom = bidVol + askVol;
    const imbalance = denom > 0 ? Number(((bidVol - askVol) / denom).toFixed(4)) : 0;

    return {
      symbol: this.symbol,
      timestamp: this.lastTimestamp,
      sequence: this.sequence,
      bids,
      asks,
      midPrice,
      spread,
      spreadBps,
      imbalance,
    };
  }

  private rebuildAroundReference(
    params: BookLiquidityParams,
    prng: DeterministicPRNG,
    timestamp: string
  ): void {
    this.bidsMap.clear();
    this.asksMap.clear();
    this.refreshLiquidity(params, prng, timestamp);
  }

  private churnSide(sideMap: Map<number, PriceLevel>, prng: DeterministicPRNG): void {
    for (const [price, level] of sideMap.entries()) {
      const roll = prng.next();
      if (roll < 0.25) {
        // Partial cancellation
        const reduction = Math.floor(level.size * (0.1 + prng.next() * 0.25));
        const nextSize = level.size - reduction;
        if (nextSize >= 5) {
          level.size = nextSize;
          level.orderCount = Math.max(1, Math.round(nextSize / 30));
        } else {
          sideMap.delete(price);
        }
      } else if (roll > 0.72) {
        // Resting limit order arrival
        const addition = prng.nextInt(10, 55);
        level.size += addition;
        level.orderCount += prng.nextInt(1, 3);
      }
    }
  }

  private enforceNonCrossedInvariant(): void {
    const bids = Array.from(this.bidsMap.values()).sort((a, b) => b.price - a.price);
    const asks = Array.from(this.asksMap.values()).sort((a, b) => a.price - b.price);
    if (bids.length === 0 || asks.length === 0) return;

    const bestBid = bids[0].price;
    const bestAsk = asks[0].price;
    if (bestBid >= bestAsk) {
      // Remove crossing ask levels and shift up if necessary
      for (const a of asks) {
        if (a.price <= bestBid) {
          this.asksMap.delete(a.price);
        }
      }
      if (this.asksMap.size === 0) {
        const safeAsk = roundToTick(bestBid + this.tickSize, this.tickSize);
        this.asksMap.set(safeAsk, { price: safeAsk, size: 100, orderCount: 3 });
      }
    }
  }
}
