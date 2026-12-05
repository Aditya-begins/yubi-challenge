/**
 * Market-Making Strategy Engine (Module 05 — Phase 4).
 *
 * Implements a deterministic, inventory-aware adaptive market-making agent:
 *
 * 1. Fair Price:
 *      P_fair from Phase 3 MarketAnalysisEngine / FairPriceEstimator.
 *
 * 2. Inventory-Aware Reservation Price:
 *      skewPerUnit = (inventorySkewBpsPerUnit * 1e-4) * P_fair
 *      P_res       = P_fair - (inventory * skewPerUnit)
 *
 * 3. Dynamic Half Spread:
 *      h_base = (baseHalfSpreadBps * 1e-4) * P_fair
 *      h_vol  = volatilitySpreadMultiplier * sigma_short * P_fair
 *      h_tox  = (toxicitySpreadBps * 1e-4) * toxicityScore * P_fair
 *      h      = clamp(h_base + h_vol + h_tox, h_min, h_max)
 *
 * 4. Tick-Aligned Quoting:
 *      Bid = floorToTick(P_res - h, tickSize)
 *      Ask = ceilToTick(P_res + h, tickSize)
 *      with strict Bid < Ask enforcement.
 *
 * 5. Dynamic Sizing & Hard Inventory Limits:
 *      Scales bid/ask sizes by remaining capacity, inventory utilization,
 *      volatility, risk status, and top-of-book liquidity.
 *      Strictly disables Bid when inventory >= maxLongInventory and
 *      disables Ask when inventory <= -maxShortInventory.
 *
 * 6. Quote Refresh Hysteresis:
 *      Avoids unnecessary cancel/replace churn unless fair price, inventory,
 *      volatility, market spread, quote size, or risk state changes materially.
 */

import type {
  MarketAnalysisPoint,
  OrderBookSnapshot,
  ProtectionDirective,
  QuoteDecision,
  QuoteStatusLabel,
  RiskLevel,
  StrategyMode,
  StrategyModePreset,
  StrategyParameters,
} from './types.ts';

export const STRATEGY_MODE_PRESETS: Record<StrategyMode, StrategyModePreset> = {
  CONSERVATIVE: {
    mode: 'CONSERVATIVE',
    name: 'Conservative',
    description:
      'Wider spreads, strong inventory skew, high volatility/toxicity defense, and tight long/short limits.',
    parameters: {
      mode: 'CONSERVATIVE',
      baseHalfSpreadBps: 2.5,
      minHalfSpreadBps: 2.0,
      maxHalfSpreadBps: 25.0,
      inventorySkewBpsPerUnit: 0.05,
      volatilitySpreadMultiplier: 0.45,
      toxicitySpreadBps: 6.0,
      baseQuoteSize: 25,
      maxLongInventory: 250,
      maxShortInventory: 250,
      quoteRefreshThresholdTicks: 2,
      fixedBaselineHalfSpreadBps: 2.0,
      fixedBaselineQuoteSize: 40,
    },
  },
  BALANCED: {
    mode: 'BALANCED',
    name: 'Balanced',
    description:
      'Balanced spread capture and inventory mean-reversion with responsive volatility and toxic-flow widening.',
    parameters: {
      mode: 'BALANCED',
      baseHalfSpreadBps: 1.5,
      minHalfSpreadBps: 1.0,
      maxHalfSpreadBps: 20.0,
      inventorySkewBpsPerUnit: 0.035,
      volatilitySpreadMultiplier: 0.28,
      toxicitySpreadBps: 4.5,
      baseQuoteSize: 40,
      maxLongInventory: 400,
      maxShortInventory: 400,
      quoteRefreshThresholdTicks: 1,
      fixedBaselineHalfSpreadBps: 2.0,
      fixedBaselineQuoteSize: 40,
    },
  },
  AGGRESSIVE: {
    mode: 'AGGRESSIVE',
    name: 'Aggressive',
    description:
      'Tighter spreads, higher fill rate, larger quote sizes, lighter inventory skew, and wider position limits.',
    parameters: {
      mode: 'AGGRESSIVE',
      baseHalfSpreadBps: 1.0,
      minHalfSpreadBps: 1.0,
      maxHalfSpreadBps: 15.0,
      inventorySkewBpsPerUnit: 0.02,
      volatilitySpreadMultiplier: 0.16,
      toxicitySpreadBps: 2.5,
      baseQuoteSize: 65,
      maxLongInventory: 600,
      maxShortInventory: 600,
      quoteRefreshThresholdTicks: 1,
      fixedBaselineHalfSpreadBps: 2.0,
      fixedBaselineQuoteSize: 40,
    },
  },
};

export const STRATEGY_MODE_PRESET_LIST: StrategyModePreset[] = [
  STRATEGY_MODE_PRESETS.CONSERVATIVE,
  STRATEGY_MODE_PRESETS.BALANCED,
  STRATEGY_MODE_PRESETS.AGGRESSIVE,
];

export function isStrategyMode(val: unknown): val is StrategyMode {
  return val === 'CONSERVATIVE' || val === 'BALANCED' || val === 'AGGRESSIVE';
}

function tickDecimals(tickSize: number): number {
  return Math.min(8, Math.max(0, Math.ceil(-Math.log10(tickSize)) + 2));
}

export function floorToTick(price: number, tickSize: number): number {
  const ticks = Math.max(1, Math.floor((price + 1e-12) / tickSize));
  return Number((ticks * tickSize).toFixed(tickDecimals(tickSize)));
}

export function ceilToTick(price: number, tickSize: number): number {
  const ticks = Math.max(1, Math.ceil((price - 1e-12) / tickSize));
  return Number((ticks * tickSize).toFixed(tickDecimals(tickSize)));
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export interface StrategyEvaluationContext {
  step: number;
  timestamp: string;
  analysis: MarketAnalysisPoint;
  orderBook: OrderBookSnapshot;
  inventory: number;
  tickSize: number;
  riskStatus: RiskLevel;
  quotingEnabled: boolean;
  toxicityScore: number; // [0, 1]
  protection?: ProtectionDirective;
}

interface RestingQuoteSnapshot {
  fairPrice: number;
  inventory: number;
  volatilityBps: number;
  marketSpread: number;
  riskStatus: RiskLevel;
  bidPrice: number | null;
  askPrice: number | null;
  bidSize: number;
  askSize: number;
  quoteStatus: QuoteStatusLabel;
  tickSize: number;
}

export class MarketMakingStrategyEngine {
  readonly name = 'MarketMakingStrategyEngine';

  private params: StrategyParameters;
  private lastPosted: RestingQuoteSnapshot | null = null;
  private quoteRefreshes = 0;
  private quoteRefreshSkips = 0;

  constructor(initialParams: Partial<StrategyParameters> = {}) {
    const mode = initialParams.mode ?? 'BALANCED';
    this.params = {
      ...STRATEGY_MODE_PRESETS[mode].parameters,
      ...initialParams,
      mode,
    };
  }

  getParameters(): StrategyParameters {
    return { ...this.params };
  }

  setMode(mode: StrategyMode): StrategyParameters {
    this.params = { ...STRATEGY_MODE_PRESETS[mode].parameters };
    this.lastPosted = null; // force fresh quote on mode switch
    return this.getParameters();
  }

  updateParameters(next: StrategyParameters): StrategyParameters {
    this.params = { ...next };
    this.lastPosted = null; // force fresh quote on parameter update
    return this.getParameters();
  }

  reset(): void {
    this.lastPosted = null;
    this.quoteRefreshes = 0;
    this.quoteRefreshSkips = 0;
  }

  getRefreshStats(): { quoteRefreshes: number; quoteRefreshSkips: number } {
    return {
      quoteRefreshes: this.quoteRefreshes,
      quoteRefreshSkips: this.quoteRefreshSkips,
    };
  }

  evaluate(ctx: StrategyEvaluationContext): QuoteDecision {
    const {
      step,
      timestamp,
      analysis,
      orderBook,
      inventory,
      tickSize,
      riskStatus,
      quotingEnabled,
    } = ctx;

    const rawFair =
      Number.isFinite(analysis.fairPrice) && analysis.fairPrice > 0
        ? analysis.fairPrice
        : Number.isFinite(analysis.midPrice) && analysis.midPrice > 0
          ? analysis.midPrice
          : 0;
    const safeTick = Number.isFinite(tickSize) && tickSize > 0 ? tickSize : 0.01;
    const toxicityScore = clamp(ctx.toxicityScore, 0, 1);

    // Validate live order book integrity: must have finite positive best bid < best ask
    const topBid = orderBook?.bids?.[0]?.price;
    const topAsk = orderBook?.asks?.[0]?.price;
    const hasValidBook =
      Array.isArray(orderBook?.bids) &&
      Array.isArray(orderBook?.asks) &&
      orderBook.bids.length > 0 &&
      orderBook.asks.length > 0 &&
      Number.isFinite(topBid) &&
      Number.isFinite(topAsk) &&
      topBid > 0 &&
      topAsk > 0 &&
      topBid < topAsk;
    const hasValidMarket = hasValidBook && rawFair > 0;
    const fairPrice = hasValidMarket ? rawFair : 0;

    if (!hasValidMarket) {
      const hadPostedQuotes =
        this.lastPosted !== null &&
        (this.lastPosted.bidPrice !== null || this.lastPosted.askPrice !== null);
      if (hadPostedQuotes) {
        this.quoteRefreshes += 1;
      }
      this.lastPosted = {
        fairPrice: 0,
        inventory,
        volatilityBps: 0,
        marketSpread: 0,
        tickSize: safeTick,
        riskStatus,
        bidPrice: null,
        askPrice: null,
        bidSize: 0,
        askSize: 0,
        quoteStatus: 'PAUSED_STANDBY',
      };
      return {
        step,
        timestamp,
        fairPrice: 0,
        reservationPrice: 0,
        inventorySkewPerUnit: 0,
        inventorySkewOffset: 0,
        baseHalfSpread: 0,
        volatilityAdjustment: 0,
        toxicityScore: Number(toxicityScore.toFixed(4)),
        toxicityAdjustment: 0,
        halfSpread: 0,
        halfSpreadBps: 0,
        bidPrice: null,
        askPrice: null,
        quotedSpread: null,
        quotedSpreadBps: null,
        bidSize: 0,
        askSize: 0,
        bidEnabled: false,
        askEnabled: false,
        quoteStatus: 'PAUSED_STANDBY',
        refreshed: true,
        refreshReason: 'Empty, crossed, or invalid market data — quotes suppressed',
        sizingFactors: {
          bidInventoryFactor: 0,
          askInventoryFactor: 0,
          volatilityFactor: 0,
          riskFactor: 0,
          liquidityCapBid: 0,
          liquidityCapAsk: 0,
        },
      };
    }

    // 1 & 2. Reservation Price = Fair Price - (Inventory * SkewPerUnit)
    const inventorySkewPerUnit = (this.params.inventorySkewBpsPerUnit * 1e-4) * fairPrice;
    const inventorySkewOffset = inventory * inventorySkewPerUnit;
    const reservationPrice = Math.max(safeTick * 2, fairPrice - inventorySkewOffset);

    const protection = ctx.protection;
    const spreadMult = protection && Number.isFinite(protection.spreadMultiplier)
      ? Math.max(1, protection.spreadMultiplier)
      : 1;
    const extraSpread =
      protection && Number.isFinite(protection.extraSpreadBps)
        ? (Math.max(0, protection.extraSpreadBps) * 1e-4) * fairPrice
        : 0;
    const sizeMult = protection ? clamp(protection.sizeMultiplier, 0, 1) : 1;
    const breakerPaused = protection?.pauseQuoting ?? false;

    const safeShortVol =
      Number.isFinite(analysis.shortTermVolatility) && analysis.shortTermVolatility >= 0
        ? analysis.shortTermVolatility
        : 0;

    // 3. Dynamic Half Spread = (Base + Volatility + Toxicity) * ProtectionMult + Extra
    const baseHalfSpread = (this.params.baseHalfSpreadBps * 1e-4) * fairPrice;
    const volatilityAdjustment =
      this.params.volatilitySpreadMultiplier * safeShortVol * fairPrice;
    const toxicityAdjustment =
      (this.params.toxicitySpreadBps * 1e-4) * toxicityScore * fairPrice + extraSpread;

    const minHalfSpread = Math.max(
      safeTick * 0.5,
      (this.params.minHalfSpreadBps * 1e-4) * fairPrice
    );
    const maxHalfSpread = Math.max(
      minHalfSpread,
      (this.params.maxHalfSpreadBps * 1e-4) * fairPrice
    );
    const halfSpread = clamp(
      (baseHalfSpread + volatilityAdjustment) * spreadMult + toxicityAdjustment,
      minHalfSpread,
      maxHalfSpread
    );
    const halfSpreadBps = fairPrice > 0 ? (halfSpread / fairPrice) * 10000 : 0;

    // 4. Tick-aligned Bid & Ask prices
    let proposedBidPrice: number | null = floorToTick(reservationPrice - halfSpread, safeTick);
    let proposedAskPrice: number | null = ceilToTick(reservationPrice + halfSpread, safeTick);
    if (proposedBidPrice >= proposedAskPrice) {
      proposedAskPrice = ceilToTick(proposedBidPrice + safeTick, safeTick);
    }

    // 5. Dynamic Quote Sizing & 6. Hard Inventory Limits + Adverse Selection Side Suppression
    const remainingLong = Math.max(0, this.params.maxLongInventory - inventory);
    const remainingShort = Math.max(0, this.params.maxShortInventory + inventory);

    const longUtil =
      this.params.maxLongInventory > 0
        ? Math.max(0, inventory) / this.params.maxLongInventory
        : 1;
    const shortUtil =
      this.params.maxShortInventory > 0
        ? Math.max(0, -inventory) / this.params.maxShortInventory
        : 1;

    // Scale down accumulating side, gently favor reducing side
    const bidInventoryFactor =
      inventory > 0
        ? clamp(1 - longUtil * 0.72, 0.15, 1.0)
        : clamp(1 + shortUtil * 0.2, 1.0, 1.2);
    const askInventoryFactor =
      inventory < 0
        ? clamp(1 - shortUtil * 0.72, 0.15, 1.0)
        : clamp(1 + longUtil * 0.2, 1.0, 1.2);

    const volatilityFactor = clamp(1 / (1 + analysis.shortTermVolatilityBps / 15), 0.35, 1.0);
    const baseRiskFactor =
      riskStatus === 'HALTED' || breakerPaused
        ? 0
        : riskStatus === 'CRITICAL'
          ? 0.25
          : riskStatus === 'ELEVATED'
            ? 0.55
            : 1.0;
    const riskFactor = Math.min(baseRiskFactor, sizeMult);

    const topBidLiquidity = orderBook.bids.slice(0, 3).reduce((s, l) => s + l.size, 0);
    const topAskLiquidity = orderBook.asks.slice(0, 3).reduce((s, l) => s + l.size, 0);
    const liquidityCapBid = Math.max(5, Math.floor(topBidLiquidity * 0.35));
    const liquidityCapAsk = Math.max(5, Math.floor(topAskLiquidity * 0.35));

    const suppressBid = protection?.suppressBid ?? false;
    const suppressAsk = protection?.suppressAsk ?? false;

    let bidEnabled =
      quotingEnabled &&
      !breakerPaused &&
      riskStatus !== 'HALTED' &&
      !suppressBid &&
      remainingLong > 0 &&
      fairPrice > 0;
    let askEnabled =
      quotingEnabled &&
      !breakerPaused &&
      riskStatus !== 'HALTED' &&
      !suppressAsk &&
      remainingShort > 0 &&
      fairPrice > 0;

    let proposedBidSize = bidEnabled
      ? Math.min(
          remainingLong,
          liquidityCapBid,
          Math.max(1, Math.round(this.params.baseQuoteSize * bidInventoryFactor * volatilityFactor * riskFactor))
        )
      : 0;
    let proposedAskSize = askEnabled
      ? Math.min(
          remainingShort,
          liquidityCapAsk,
          Math.max(1, Math.round(this.params.baseQuoteSize * askInventoryFactor * volatilityFactor * riskFactor))
        )
      : 0;

    if (proposedBidSize <= 0) {
      bidEnabled = false;
      proposedBidPrice = null;
      proposedBidSize = 0;
    }
    if (proposedAskSize <= 0) {
      askEnabled = false;
      proposedAskPrice = null;
      proposedAskSize = 0;
    }

    let quoteStatus: QuoteStatusLabel;
    if (!quotingEnabled) {
      quoteStatus = 'PAUSED_STANDBY';
    } else if (riskStatus === 'HALTED' || breakerPaused) {
      quoteStatus = 'RISK_HALTED';
    } else if (!bidEnabled && askEnabled) {
      quoteStatus = 'ONE_SIDED_MAX_LONG';
    } else if (bidEnabled && !askEnabled) {
      quoteStatus = 'ONE_SIDED_MAX_SHORT';
    } else if (bidEnabled && askEnabled) {
      quoteStatus = 'ACTIVE_TWO_SIDED';
    } else {
      quoteStatus = 'PAUSED_STANDBY';
    }

    // 7. Quote Refresh Hysteresis (avoid unnecessary order cancellations)
    const refreshCheck = this.shouldRefresh({
      fairPrice,
      inventory,
      volatilityBps: analysis.shortTermVolatilityBps,
      marketSpread: orderBook.spread,
      riskStatus,
      bidPrice: proposedBidPrice,
      askPrice: proposedAskPrice,
      bidSize: proposedBidSize,
      askSize: proposedAskSize,
      quoteStatus,
      tickSize: safeTick,
    });

    let activeBidPrice = proposedBidPrice;
    let activeAskPrice = proposedAskPrice;
    let activeBidSize = proposedBidSize;
    let activeAskSize = proposedAskSize;
    let activeStatus = quoteStatus;

    if (refreshCheck.refresh) {
      this.quoteRefreshes += 1;
      this.lastPosted = {
        fairPrice,
        inventory,
        volatilityBps: analysis.shortTermVolatilityBps,
        marketSpread: orderBook.spread,
        riskStatus,
        bidPrice: proposedBidPrice,
        askPrice: proposedAskPrice,
        bidSize: proposedBidSize,
        askSize: proposedAskSize,
        quoteStatus,
        tickSize: safeTick,
      };
    } else if (this.lastPosted) {
      this.quoteRefreshSkips += 1;
      activeBidPrice = this.lastPosted.bidPrice;
      activeAskPrice = this.lastPosted.askPrice;
      activeBidSize = this.lastPosted.bidSize;
      activeAskSize = this.lastPosted.askSize;
      activeStatus = this.lastPosted.quoteStatus;
    }

    const quotedSpread =
      activeBidPrice !== null && activeAskPrice !== null
        ? Number((activeAskPrice - activeBidPrice).toFixed(tickDecimals(safeTick)))
        : null;
    const quotedSpreadBps =
      quotedSpread !== null && fairPrice > 0
        ? Number(((quotedSpread / fairPrice) * 10000).toFixed(2))
        : null;

    return {
      step,
      timestamp,
      fairPrice: Number(fairPrice.toFixed(6)),
      reservationPrice: Number(reservationPrice.toFixed(6)),
      inventorySkewPerUnit: Number(inventorySkewPerUnit.toFixed(6)),
      inventorySkewOffset: Number(inventorySkewOffset.toFixed(6)),
      baseHalfSpread: Number(baseHalfSpread.toFixed(6)),
      volatilityAdjustment: Number(volatilityAdjustment.toFixed(6)),
      toxicityScore: Number(toxicityScore.toFixed(4)),
      toxicityAdjustment: Number(toxicityAdjustment.toFixed(6)),
      halfSpread: Number(halfSpread.toFixed(6)),
      halfSpreadBps: Number(halfSpreadBps.toFixed(2)),
      bidPrice: activeBidPrice,
      askPrice: activeAskPrice,
      quotedSpread,
      quotedSpreadBps,
      bidSize: activeBidSize,
      askSize: activeAskSize,
      bidEnabled: activeBidPrice !== null && activeBidSize > 0,
      askEnabled: activeAskPrice !== null && activeAskSize > 0,
      quoteStatus: activeStatus,
      refreshed: refreshCheck.refresh,
      refreshReason: refreshCheck.reason,
      sizingFactors: {
        bidInventoryFactor: Number(bidInventoryFactor.toFixed(3)),
        askInventoryFactor: Number(askInventoryFactor.toFixed(3)),
        volatilityFactor: Number(volatilityFactor.toFixed(3)),
        riskFactor: Number(riskFactor.toFixed(3)),
        liquidityCapBid,
        liquidityCapAsk,
      },
    };
  }

  private shouldRefresh(candidate: {
    fairPrice: number;
    inventory: number;
    volatilityBps: number;
    marketSpread: number;
    riskStatus: RiskLevel;
    bidPrice: number | null;
    askPrice: number | null;
    bidSize: number;
    askSize: number;
    quoteStatus: QuoteStatusLabel;
    tickSize: number;
  }): { refresh: boolean; reason: string } {
    if (!this.lastPosted) {
      return { refresh: true, reason: 'Initial quote placement' };
    }

    const prev = this.lastPosted;
    const threshold = Math.max(1, this.params.quoteRefreshThresholdTicks) * candidate.tickSize;

    if (prev.tickSize !== candidate.tickSize) {
      return { refresh: true, reason: `Tick size changed (${prev.tickSize} -> ${candidate.tickSize})` };
    }

    if (prev.riskStatus !== candidate.riskStatus) {
      return { refresh: true, reason: `Risk status changed (${prev.riskStatus} -> ${candidate.riskStatus})` };
    }

    if (prev.quoteStatus !== candidate.quoteStatus) {
      return { refresh: true, reason: `Quote status changed (${candidate.quoteStatus})` };
    }

    if (prev.inventory !== candidate.inventory) {
      return { refresh: true, reason: `Inventory changed (${prev.inventory} -> ${candidate.inventory})` };
    }

    if (Math.abs(candidate.fairPrice - prev.fairPrice) >= threshold - 1e-12) {
      return { refresh: true, reason: 'Fair price moved beyond refresh threshold' };
    }

    if (
      (prev.bidPrice !== null &&
        candidate.bidPrice !== null &&
        Math.abs(candidate.bidPrice - prev.bidPrice) >= threshold - 1e-12) ||
      (prev.askPrice !== null &&
        candidate.askPrice !== null &&
        Math.abs(candidate.askPrice - prev.askPrice) >= threshold - 1e-12)
    ) {
      return { refresh: true, reason: 'Quoted price level shifted' };
    }

    if (
      Math.abs(candidate.volatilityBps - prev.volatilityBps) >=
      Math.max(2.0, prev.volatilityBps * 0.25)
    ) {
      return { refresh: true, reason: 'Volatility regime shifted materially' };
    }

    if (Math.abs(candidate.marketSpread - prev.marketSpread) >= candidate.tickSize * 2 - 1e-12) {
      return { refresh: true, reason: 'Market inside spread changed significantly' };
    }

    const bidSizeDrift =
      prev.bidSize > 0 ? Math.abs(candidate.bidSize - prev.bidSize) / prev.bidSize : 0;
    const askSizeDrift =
      prev.askSize > 0 ? Math.abs(candidate.askSize - prev.askSize) / prev.askSize : 0;
    if (bidSizeDrift >= 0.25 || askSizeDrift >= 0.25) {
      return { refresh: true, reason: 'Dynamic quote size adjusted >= 25%' };
    }

    return { refresh: false, reason: 'Resting quotes within hysteresis band (cancellation avoided)' };
  }
}

/**
 * Simple Fixed-Spread Baseline Strategy for side-by-side comparison.
 * Quotes symmetric fixed half-spread around mid-price with constant size
 * (no inventory skew, no volatility adjustment, no toxicity widening).
 */
export function computeFixedSpreadBaselineQuote(params: {
  midPrice: number;
  tickSize: number;
  fixedHalfSpreadBps: number;
  quoteSize: number;
  inventory: number;
  maxLongInventory: number;
  maxShortInventory: number;
  quotingEnabled: boolean;
}): {
  bidPrice: number | null;
  askPrice: number | null;
  bidSize: number;
  askSize: number;
  spreadBps: number | null;
  quoteStatus: QuoteStatusLabel;
} {
  if (
    !params.quotingEnabled ||
    !Number.isFinite(params.midPrice) ||
    params.midPrice <= 0 ||
    !Number.isFinite(params.quoteSize) ||
    params.quoteSize <= 0
  ) {
    return {
      bidPrice: null,
      askPrice: null,
      bidSize: 0,
      askSize: 0,
      spreadBps: null,
      quoteStatus: 'PAUSED_STANDBY',
    };
  }

  const safeTick = Number.isFinite(params.tickSize) && params.tickSize > 0 ? params.tickSize : 0.01;
  const safeHalfSpreadBps =
    Number.isFinite(params.fixedHalfSpreadBps) && params.fixedHalfSpreadBps >= 0
      ? params.fixedHalfSpreadBps
      : 0;
  const halfSpread = (safeHalfSpreadBps * 1e-4) * params.midPrice;
  const rawBid = floorToTick(params.midPrice - halfSpread, safeTick);
  let rawAsk = ceilToTick(params.midPrice + halfSpread, safeTick);
  if (rawBid >= rawAsk) {
    rawAsk = ceilToTick(rawBid + safeTick, safeTick);
  }

  const remLong = Math.max(0, params.maxLongInventory - params.inventory);
  const remShort = Math.max(0, params.maxShortInventory + params.inventory);

  const bidSize = remLong > 0 ? Math.min(params.quoteSize, remLong) : 0;
  const askSize = remShort > 0 ? Math.min(params.quoteSize, remShort) : 0;
  const bidPrice = bidSize > 0 ? rawBid : null;
  const askPrice = askSize > 0 ? rawAsk : null;

  const spreadBps =
    bidPrice !== null && askPrice !== null
      ? Number((((askPrice - bidPrice) / params.midPrice) * 10000).toFixed(2))
      : null;

  const quoteStatus: QuoteStatusLabel =
    bidPrice && askPrice
      ? 'ACTIVE_TWO_SIDED'
      : askPrice
        ? 'ONE_SIDED_MAX_LONG'
        : bidPrice
          ? 'ONE_SIDED_MAX_SHORT'
          : 'PAUSED_STANDBY';

  return { bidPrice, askPrice, bidSize, askSize, spreadBps, quoteStatus };
}
