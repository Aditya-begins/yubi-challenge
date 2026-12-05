/**
 * Market Analysis Engine (Phase 3).
 *
 * Computes 7 deterministic microstructure indicators from L2 Order Book snapshots
 * and executed market trades, normalizes indicators across disparate scales,
 * and delegates to FairPriceEstimator for fair reference price estimation.
 *
 * Resilient to zero quantities, empty order books, missing observations,
 * degenerate spreads, unusual price magnitudes, and rapid regime shocks.
 */

import { FairPriceEstimator } from './fairPriceEstimator.ts';
import type {
  MarketAnalysisConfig,
  MarketAnalysisPoint,
  MarketAnalysisState,
  MarketTrade,
  OrderBookSnapshot,
  PriceLevel,
} from './types.ts';

export const DEFAULT_MARKET_ANALYSIS_CONFIG: MarketAnalysisConfig = {
  depthLevels: 3,
  volatilityWindow: 20,
  momentumWindow: 10,
  ofiWindow: 10,
  volumeWindow: 15,
  midPriceWeight: 0.4,
  microPriceWeight: 0.6,
  imbalanceAlpha: 0.35,
  momentumBeta: 0.25,
  ofiGamma: 0.2,
  maxFairAdjustmentHalfSpreads: 2.0,
};

const MAX_ANALYSIS_HISTORY = 180;
const MIN_SCALE_FLOOR = 1e-4;

function isValidPrice(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val > 0;
}

function isValidNonNegative(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

function sanitizeLevels(levels: PriceLevel[] | undefined, descending: boolean): PriceLevel[] {
  if (!Array.isArray(levels)) return [];
  return levels
    .filter((lvl) => lvl && isValidPrice(lvl.price) && isValidNonNegative(lvl.size))
    .map((lvl) => ({
      price: lvl.price,
      size: lvl.size,
      orderCount: isValidNonNegative(lvl.orderCount) ? lvl.orderCount : 0,
    }))
    .sort((a, b) => (descending ? b.price - a.price : a.price - b.price));
}

/**
 * 1. Mid-price = (Best Bid + Best Ask) / 2
 * Handles missing sides or degenerate prices safely.
 */
export function computeMidPrice(
  bestBid: number | null | undefined,
  bestAsk: number | null | undefined,
  fallbackPrice = 0
): number {
  const bidOk = isValidPrice(bestBid);
  const askOk = isValidPrice(bestAsk);
  if (bidOk && askOk) {
    return (bestBid + bestAsk) / 2;
  }
  if (bidOk) return bestBid;
  if (askOk) return bestAsk;
  return isValidPrice(fallbackPrice) ? fallbackPrice : 0;
}

/**
 * 2. Order-book imbalance = (Bid Quantity - Ask Quantity) / (Bid Quantity + Ask Quantity)
 * Aggregated across top N levels; returns 0 when total displayed quantity is zero.
 */
export function computeOrderBookImbalance(
  bids: PriceLevel[] | undefined,
  asks: PriceLevel[] | undefined,
  depthLevels = 3
): number {
  const k = Math.max(1, Math.floor(depthLevels));
  const cleanBids = sanitizeLevels(bids, true).slice(0, k);
  const cleanAsks = sanitizeLevels(asks, false).slice(0, k);

  const bidQty = cleanBids.reduce((sum, l) => sum + l.size, 0);
  const askQty = cleanAsks.reduce((sum, l) => sum + l.size, 0);
  const totalQty = bidQty + askQty;

  if (!Number.isFinite(totalQty) || totalQty <= 0) {
    return 0;
  }
  const imb = (bidQty - askQty) / totalQty;
  return Math.max(-1, Math.min(1, imb));
}

/**
 * 3. Microprice = (Best Ask * Bid Qty + Best Bid * Ask Qty) / (Bid Qty + Ask Qty)
 * Liquidity-weighted top-of-book price; falls back to mid-price when top-of-book
 * displayed quantity is zero or one side is missing.
 */
export function computeMicroPrice(
  bestBid: number | null | undefined,
  bestAsk: number | null | undefined,
  bidQty: number | null | undefined,
  askQty: number | null | undefined,
  fallbackMid = 0
): number {
  const mid = computeMidPrice(bestBid, bestAsk, fallbackMid);
  if (!isValidPrice(bestBid) || !isValidPrice(bestAsk)) {
    return mid;
  }
  const qb = isValidNonNegative(bidQty) ? bidQty : 0;
  const qa = isValidNonNegative(askQty) ? askQty : 0;
  const denom = qb + qa;
  if (denom <= 0) {
    return mid;
  }
  return (bestAsk * qb + bestBid * qa) / denom;
}

/**
 * 4. Short-term volatility: sample standard deviation of recent relative price returns.
 * Returns 0 when fewer than 2 valid price observations exist.
 */
export function computeShortTermVolatility(prices: number[], window: number): number {
  const valid = prices.filter(isValidPrice);
  const slice = valid.slice(-(Math.max(2, Math.floor(window)) + 1));
  if (slice.length < 3) {
    // Need at least 2 returns (3 prices) for unbiased sample std dev; if 2 prices, return |r|
    if (slice.length === 2 && slice[0] > 0) {
      return Math.abs((slice[1] - slice[0]) / slice[0]);
    }
    return 0;
  }

  const returns: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    const prev = slice[i - 1];
    if (prev > 0) {
      const r = (slice[i] - prev) / prev;
      if (Number.isFinite(r)) {
        returns.push(r);
      }
    }
  }

  if (returns.length === 0) return 0;
  if (returns.length === 1) return Math.abs(returns[0]);

  const mean = returns.reduce((sum, r) => sum + r, 0) / returns.length;
  const sumSq = returns.reduce((acc, r) => acc + (r - mean) ** 2, 0);
  const variance = sumSq / (returns.length - 1);
  return Number.isFinite(variance) && variance > 0 ? Math.sqrt(variance) : 0;
}

/**
 * 5. Price momentum: relative directional movement over lookback window.
 * Returns both raw return (decimal) and volatility/spread-normalized momentum in [-1, 1].
 */
export function computePriceMomentum(
  prices: number[],
  window: number,
  volatility: number,
  relativeSpread: number
): { raw: number; normalized: number } {
  const valid = prices.filter(isValidPrice);
  if (valid.length < 2) {
    return { raw: 0, normalized: 0 };
  }

  const lookback = Math.min(valid.length - 1, Math.max(1, Math.floor(window)));
  const current = valid[valid.length - 1];
  const anchor = valid[valid.length - 1 - lookback];
  if (anchor <= 0) {
    return { raw: 0, normalized: 0 };
  }

  const raw = (current - anchor) / anchor;
  if (!Number.isFinite(raw)) {
    return { raw: 0, normalized: 0 };
  }

  // Normalize by realized volatility over the window horizon (or relative spread floor)
  const volHorizon = Math.max(0, Number.isFinite(volatility) ? volatility : 0) * Math.sqrt(lookback);
  const spreadFloor = Math.max(0, Number.isFinite(relativeSpread) ? relativeSpread : 0);
  const scale = Math.max(volHorizon, spreadFloor, MIN_SCALE_FLOOR);

  const normalized = Math.tanh(raw / scale);
  return { raw, normalized: Number.isFinite(normalized) ? normalized : 0 };
}

/**
 * 6. Step Order Flow Imbalance (Cont-Kukanov-Stoikov top-of-book delta + aggressive trade flow).
 */
export function computeStepOfi(params: {
  prevBestBid: number | null;
  prevBidQty: number;
  prevBestAsk: number | null;
  prevAskQty: number;
  currBestBid: number | null;
  currBidQty: number;
  currBestAsk: number | null;
  currAskQty: number;
  stepBuyVolume: number;
  stepSellVolume: number;
}): number {
  let bidDelta = 0;
  if (isValidPrice(params.currBestBid) && isValidPrice(params.prevBestBid)) {
    if (params.currBestBid > params.prevBestBid) {
      bidDelta = params.currBidQty;
    } else if (params.currBestBid === params.prevBestBid) {
      bidDelta = params.currBidQty - params.prevBidQty;
    } else {
      bidDelta = -params.prevBidQty;
    }
  }

  let askDelta = 0;
  if (isValidPrice(params.currBestAsk) && isValidPrice(params.prevBestAsk)) {
    if (params.currBestAsk < params.prevBestAsk) {
      askDelta = params.currAskQty;
    } else if (params.currBestAsk === params.prevBestAsk) {
      askDelta = params.currAskQty - params.prevAskQty;
    } else {
      askDelta = -params.prevAskQty;
    }
  }

  const tradeFlow =
    (isValidNonNegative(params.stepBuyVolume) ? params.stepBuyVolume : 0) -
    (isValidNonNegative(params.stepSellVolume) ? params.stepSellVolume : 0);

  const ofi = bidDelta - askDelta + tradeFlow;
  return Number.isFinite(ofi) ? ofi : 0;
}

interface ObservationRecord {
  step: number;
  timestamp: string;
  book: OrderBookSnapshot;
  stepTrades: MarketTrade[];
}

export class MarketAnalysisEngine {
  readonly name = 'MarketAnalysisEngine';

  private config: MarketAnalysisConfig;
  private estimator: FairPriceEstimator;

  private symbol = 'YUBI-BOND-10Y';
  private observations: ObservationRecord[] = [];
  private midPrices: number[] = [];
  private stepOfiSeries: number[] = [];
  private stepVolumes: Array<{ total: number; buy: number; sell: number }> = [];
  private history: MarketAnalysisPoint[] = [];

  private prevBestBid: number | null = null;
  private prevBidQty = 0;
  private prevBestAsk: number | null = null;
  private prevAskQty = 0;

  constructor(config: Partial<MarketAnalysisConfig> = {}) {
    this.config = { ...DEFAULT_MARKET_ANALYSIS_CONFIG, ...config };
    this.estimator = new FairPriceEstimator(this.config);
  }

  getConfig(): MarketAnalysisConfig {
    return { ...this.config };
  }

  /**
   * Updates analysis & estimator parameters and deterministically recomputes
   * the rolling indicator history over stored observations.
   */
  updateConfig(nextConfig: MarketAnalysisConfig): MarketAnalysisState {
    this.config = { ...nextConfig };
    this.estimator.updateConfig(this.config);

    const saved = this.observations.slice();
    this.resetStateOnly();
    for (const obs of saved) {
      this.ingestInternal(obs.book, obs.stepTrades, obs.step, obs.timestamp, false);
    }
    this.observations = saved;
    return this.getState();
  }

  reset(symbol?: string): void {
    if (symbol) {
      this.symbol = symbol;
    }
    this.observations = [];
    this.resetStateOnly();
  }

  /**
   * Ingests a new L2 order book snapshot and trades executed during this step.
   */
  ingest(
    book: OrderBookSnapshot,
    stepTrades: MarketTrade[] = [],
    step = 0
  ): MarketAnalysisPoint {
    const timestamp = book?.timestamp || '09:30:00.000';
    if (book?.symbol) {
      this.symbol = book.symbol;
    }
    const point = this.ingestInternal(book, stepTrades, step, timestamp, true);
    return point;
  }

  getState(): MarketAnalysisState {
    const latest =
      this.history.length > 0
        ? this.history[this.history.length - 1]
        : this.createEmptyPoint(0, '09:30:00.000');

    return {
      symbol: this.symbol,
      step: latest.step,
      timestamp: latest.timestamp,
      config: { ...this.config },
      latest: { ...latest, attribution: { ...latest.attribution } },
      history: this.history.map((h) => ({ ...h, attribution: { ...h.attribution } })),
    };
  }

  private resetStateOnly(): void {
    this.midPrices = [];
    this.stepOfiSeries = [];
    this.stepVolumes = [];
    this.history = [];
    this.prevBestBid = null;
    this.prevBidQty = 0;
    this.prevBestAsk = null;
    this.prevAskQty = 0;
  }

  private ingestInternal(
    book: OrderBookSnapshot,
    stepTrades: MarketTrade[],
    step: number,
    timestamp: string,
    recordObservation: boolean
  ): MarketAnalysisPoint {
    if (recordObservation) {
      this.observations.push({
        step,
        timestamp,
        book: {
          ...book,
          bids: Array.isArray(book?.bids) ? book.bids.map((l) => ({ ...l })) : [],
          asks: Array.isArray(book?.asks) ? book.asks.map((l) => ({ ...l })) : [],
        },
        stepTrades: Array.isArray(stepTrades) ? stepTrades.map((t) => ({ ...t })) : [],
      });
      if (this.observations.length > MAX_ANALYSIS_HISTORY) {
        this.observations.shift();
      }
    }

    const cleanBids = sanitizeLevels(book?.bids, true);
    const cleanAsks = sanitizeLevels(book?.asks, false);

    const rawBestBid = cleanBids[0]?.price ?? null;
    const rawBestAsk = cleanAsks[0]?.price ?? null;
    const isCrossedBook =
      rawBestBid !== null && rawBestAsk !== null && rawBestBid > rawBestAsk;

    const validBids = isCrossedBook ? [] : cleanBids;
    const validAsks = isCrossedBook ? [] : cleanAsks;

    const bestBid = validBids[0]?.price ?? null;
    const bestBidQty = validBids[0]?.size ?? 0;
    const bestAsk = validAsks[0]?.price ?? null;
    const bestAskQty = validAsks[0]?.size ?? 0;

    const lastKnownMid =
      this.midPrices.length > 0 ? this.midPrices[this.midPrices.length - 1] : 0;

    // 1. Mid-price
    const midPrice = computeMidPrice(bestBid, bestAsk, lastKnownMid);
    const safeBid = bestBid ?? midPrice;
    const safeAsk = bestAsk ?? midPrice;
    const spread = safeAsk >= safeBid ? safeAsk - safeBid : 0;
    const relativeSpread = midPrice > 0 ? spread / midPrice : 0;
    const spreadBps = relativeSpread * 10000;

    // 2. Order-book imbalance
    const orderBookImbalance = computeOrderBookImbalance(
      validBids,
      validAsks,
      this.config.depthLevels
    );

    // 3. Microprice
    const microPrice = computeMicroPrice(bestBid, bestAsk, bestBidQty, bestAskQty, midPrice);

    if (midPrice > 0) {
      this.midPrices.push(midPrice);
      if (this.midPrices.length > MAX_ANALYSIS_HISTORY) {
        this.midPrices.shift();
      }
    }

    // 4. Short-term volatility
    const shortTermVolatility = computeShortTermVolatility(
      this.midPrices,
      this.config.volatilityWindow
    );
    const shortTermVolatilityBps = shortTermVolatility * 10000;

    // 5. Price momentum (raw + normalized)
    const momentum = computePriceMomentum(
      this.midPrices,
      this.config.momentumWindow,
      shortTermVolatility,
      relativeSpread
    );

    // 7. Step & rolling trading volume
    let stepBuyVol = 0;
    let stepSellVol = 0;
    if (Array.isArray(stepTrades)) {
      for (const tr of stepTrades) {
        if (!tr || !isValidNonNegative(tr.quantity)) continue;
        if (tr.side === 'BUY') {
          stepBuyVol += tr.quantity;
        } else if (tr.side === 'SELL') {
          stepSellVol += tr.quantity;
        }
      }
    }
    const stepTotalVol = stepBuyVol + stepSellVol;
    this.stepVolumes.push({ total: stepTotalVol, buy: stepBuyVol, sell: stepSellVol });
    if (this.stepVolumes.length > MAX_ANALYSIS_HISTORY) {
      this.stepVolumes.shift();
    }

    const volSlice = this.stepVolumes.slice(-Math.max(1, Math.floor(this.config.volumeWindow)));
    const recentVolume = volSlice.reduce((s, v) => s + v.total, 0);
    const recentBuyVolume = volSlice.reduce((s, v) => s + v.buy, 0);
    const recentSellVolume = volSlice.reduce((s, v) => s + v.sell, 0);

    // 6. Order Flow Imbalance (rolling raw + normalized in [-1, 1])
    const stepOfi = computeStepOfi({
      prevBestBid: this.prevBestBid,
      prevBidQty: this.prevBidQty,
      prevBestAsk: this.prevBestAsk,
      prevAskQty: this.prevAskQty,
      currBestBid: bestBid,
      currBidQty: bestBidQty,
      currBestAsk: bestAsk,
      currAskQty: bestAskQty,
      stepBuyVolume: stepBuyVol,
      stepSellVolume: stepSellVol,
    });

    this.prevBestBid = bestBid;
    this.prevBidQty = bestBidQty;
    this.prevBestAsk = bestAsk;
    this.prevAskQty = bestAskQty;

    this.stepOfiSeries.push(stepOfi);
    if (this.stepOfiSeries.length > MAX_ANALYSIS_HISTORY) {
      this.stepOfiSeries.shift();
    }

    const ofiSlice = this.stepOfiSeries.slice(-Math.max(1, Math.floor(this.config.ofiWindow)));
    const orderFlowImbalance = ofiSlice.reduce((s, x) => s + x, 0);
    const absOfiSum = ofiSlice.reduce((s, x) => s + Math.abs(x), 0);
    const normalizedOfi =
      absOfiSum > 0 ? Math.max(-1, Math.min(1, orderFlowImbalance / absOfiSum)) : 0;

    // Fair Price Estimation
    const attribution = this.estimator.estimate({
      midPrice,
      microPrice,
      bestBid: safeBid,
      bestAsk: safeAsk,
      normalizedImbalance: orderBookImbalance,
      normalizedMomentum: momentum.normalized,
      normalizedOfi,
    });

    const point: MarketAnalysisPoint = {
      step,
      timestamp,
      midPrice: Number(midPrice.toFixed(6)),
      microPrice: Number(microPrice.toFixed(6)),
      fairPrice: attribution.fairPrice,
      bestBid: Number(safeBid.toFixed(6)),
      bestAsk: Number(safeAsk.toFixed(6)),
      spread: Number(spread.toFixed(6)),
      spreadBps: Number(spreadBps.toFixed(2)),
      orderBookImbalance: Number(orderBookImbalance.toFixed(4)),
      shortTermVolatility: Number(shortTermVolatility.toFixed(6)),
      shortTermVolatilityBps: Number(shortTermVolatilityBps.toFixed(2)),
      priceMomentum: Number(momentum.raw.toFixed(6)),
      priceMomentumBps: Number((momentum.raw * 10000).toFixed(2)),
      normalizedMomentum: Number(momentum.normalized.toFixed(4)),
      orderFlowImbalance: Number(orderFlowImbalance.toFixed(2)),
      normalizedOfi: Number(normalizedOfi.toFixed(4)),
      recentVolume: Number(recentVolume.toFixed(2)),
      recentBuyVolume: Number(recentBuyVolume.toFixed(2)),
      recentSellVolume: Number(recentSellVolume.toFixed(2)),
      attribution,
    };

    this.history.push(point);
    if (this.history.length > MAX_ANALYSIS_HISTORY) {
      this.history.shift();
    }
    return point;
  }

  private createEmptyPoint(step: number, timestamp: string): MarketAnalysisPoint {
    const attribution = this.estimator.estimate({
      midPrice: 0,
      microPrice: 0,
      bestBid: 0,
      bestAsk: 0,
      normalizedImbalance: 0,
      normalizedMomentum: 0,
      normalizedOfi: 0,
    });

    return {
      step,
      timestamp,
      midPrice: 0,
      microPrice: 0,
      fairPrice: 0,
      bestBid: 0,
      bestAsk: 0,
      spread: 0,
      spreadBps: 0,
      orderBookImbalance: 0,
      shortTermVolatility: 0,
      shortTermVolatilityBps: 0,
      priceMomentum: 0,
      priceMomentumBps: 0,
      normalizedMomentum: 0,
      orderFlowImbalance: 0,
      normalizedOfi: 0,
      recentVolume: 0,
      recentBuyVolume: 0,
      recentSellVolume: 0,
      attribution,
    };
  }
}
