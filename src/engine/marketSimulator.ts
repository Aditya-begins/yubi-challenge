/**
 * Deterministic Synthetic Financial Market Simulator (Phase 2).
 * Completely independent of UI and HTTP transport.
 * Combines seeded stochastic price evolution, 5 configurable market regimes,
 * incoming buy/sell market order flow, and a live L2 Limit Order Book.
 */

import { DeterministicPRNG } from './prng.ts';
import { LimitOrderBook, roundToTick } from './orderBook.ts';
import { MARKET_SCENARIOS, MARKET_SCENARIO_LIST, isMarketScenarioId } from './scenarios.ts';
import type {
  MarketFlowType,
  MarketPriceHistoryPoint,
  MarketScenarioId,
  MarketSimulatorConfig,
  MarketSimulatorState,
  MarketTrade,
  OrderSide,
  SimulatorRunState,
  SimulatorStats,
} from './types.ts';

export const DEFAULT_SIMULATOR_CONFIG: MarketSimulatorConfig = {
  symbol: 'YUBI-BOND-10Y',
  seed: 42019,
  scenario: 'NORMAL',
  speedMs: 500,
  initialPrice: 100.0,
  tickSize: 0.01,
  depthLevels: 10,
};

const MAX_HISTORY_POINTS = 180;
const MAX_RECENT_TRADES = 120;
const SIM_STEP_MS = 500;

function formatVirtualTimestamp(step: number): string {
  const baseMs = (9 * 3600 + 30 * 60) * 1000; // 09:30:00.000
  const totalMs = baseMs + step * SIM_STEP_MS;
  const hours = Math.floor(totalMs / 3600000) % 24;
  const minutes = Math.floor((totalMs % 3600000) / 60000);
  const seconds = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export class SyntheticMarketSimulator {
  private config: MarketSimulatorConfig;
  private prng: DeterministicPRNG;
  private orderBook: LimitOrderBook;

  private runState: SimulatorRunState = 'IDLE';
  private stepCount = 0;
  private referencePrice = 100.0;
  private tradeSeq = 0;

  private toxicBurstRemaining = 0;
  private toxicBurstDir: 1 | -1 = 1;

  private priceHistory: MarketPriceHistoryPoint[] = [];
  private recentTrades: MarketTrade[] = [];
  private stats: SimulatorStats;

  constructor(initialConfig: Partial<MarketSimulatorConfig> = {}) {
    this.config = this.mergeAndValidateConfig(DEFAULT_SIMULATOR_CONFIG, initialConfig);
    this.prng = new DeterministicPRNG(this.config.seed);
    this.orderBook = new LimitOrderBook(
      this.config.symbol,
      this.config.tickSize,
      this.config.depthLevels
    );
    this.stats = this.createInitialStats(this.config.initialPrice);
    this.initializeSession();
  }

  getRunState(): SimulatorRunState {
    return this.runState;
  }

  getSpeedMs(): number {
    return this.config.speedMs;
  }

  start(): boolean {
    if (this.runState === 'RUNNING') return false;
    this.runState = 'RUNNING';
    return true;
  }

  pause(): boolean {
    if (this.runState !== 'RUNNING') return false;
    this.runState = 'PAUSED';
    return true;
  }

  resume(): boolean {
    if (this.runState !== 'PAUSED') return false;
    this.runState = 'RUNNING';
    return true;
  }

  setScenario(scenario: MarketScenarioId): void {
    if (!isMarketScenarioId(scenario)) {
      throw new RangeError(`Unsupported market scenario: ${String(scenario)}`);
    }
    this.config = { ...this.config, scenario };
    if (scenario !== 'TOXIC_FLOW') {
      this.toxicBurstRemaining = 0;
    }
  }

  setSpeedMs(speedMs: number): void {
    if (!Number.isInteger(speedMs) || speedMs < 50 || speedMs > 5000) {
      throw new RangeError('speedMs must be an integer between 50 and 5000 ms.');
    }
    this.config = { ...this.config, speedMs };
  }

  reset(overrides: Partial<MarketSimulatorConfig> = {}): MarketSimulatorState {
    this.config = this.mergeAndValidateConfig(this.config, overrides);
    this.runState = 'IDLE';
    this.prng = new DeterministicPRNG(this.config.seed);
    this.orderBook = new LimitOrderBook(
      this.config.symbol,
      this.config.tickSize,
      this.config.depthLevels
    );
    this.initializeSession();
    return this.getState();
  }

  /**
   * Advances the synthetic market by exactly one deterministic tick.
   */
  step(): MarketSimulatorState {
    this.stepCount += 1;
    const timestamp = formatVirtualTimestamp(this.stepCount);
    const scenario = MARKET_SCENARIOS[this.config.scenario];

    // 1. Update toxic order-flow burst regime
    if (this.toxicBurstRemaining > 0) {
      this.toxicBurstRemaining -= 1;
    } else if (this.prng.next() < scenario.toxicBurstProbability) {
      this.toxicBurstRemaining = this.prng.nextInt(3, 6);
      this.toxicBurstDir = this.prng.next() < scenario.buyOrderProbability ? 1 : -1;
    }
    const inToxicBurst = this.toxicBurstRemaining > 0;

    // 2. Evolve reference market price via seeded stochastic dynamics
    const z = this.prng.nextGaussian(0, 1);
    let pctMove = scenario.driftPerStep + scenario.volatilityPerStep * z;

    if (this.prng.next() < scenario.jumpProbability) {
      const jumpDir =
        this.prng.next() < scenario.buyOrderProbability ? 1 : -1;
      pctMove += jumpDir * scenario.jumpMagnitude * (0.6 + this.prng.next() * 0.8);
    }

    if (inToxicBurst) {
      pctMove += this.toxicBurstDir * scenario.volatilityPerStep * 1.35;
    }

    // Gentle mean reversion in NORMAL scenario to keep stationary regime realistic
    if (scenario.id === 'NORMAL') {
      const deviation = (this.config.initialPrice - this.referencePrice) / this.config.initialPrice;
      pctMove += deviation * 0.015;
    }

    const minAllowedPrice = Math.max(this.config.tickSize * 20, 1.0);
    const rawNextPrice = this.referencePrice * (1 + pctMove);
    this.referencePrice = roundToTick(Math.max(minAllowedPrice, rawNextPrice), this.config.tickSize);

    // 3. Refresh L2 order book liquidity around updated reference price
    const bidBias =
      scenario.id === 'BULLISH'
        ? 1.2
        : scenario.id === 'BEARISH'
          ? 0.82
          : inToxicBurst
            ? this.toxicBurstDir === 1
              ? 1.15
              : 0.85
            : 1.0;

    const dynamicHalfSpread =
      scenario.baseHalfSpreadTicks +
      (inToxicBurst ? 1 : 0) +
      (Math.abs(z) > 1.8 ? 1 : 0);

    this.orderBook.refreshLiquidity(
      {
        referencePrice: this.referencePrice,
        baseHalfSpreadTicks: dynamicHalfSpread,
        baseDepthPerLevel: scenario.baseDepthPerLevel,
        bidBias,
      },
      this.prng,
      timestamp
    );

    // 4. Generate incoming market orders & execute against resting order book
    let orderCount = this.prng.nextPoisson(scenario.orderArrivalRate);
    if (inToxicBurst && orderCount === 0) {
      orderCount = 1;
    }

    let stepVolume = 0;
    let informedImpact = 0;

    for (let i = 0; i < orderCount; i++) {
      this.stats.totalMarketOrders += 1;

      let flowType: MarketFlowType;
      let side: OrderSide;

      if (inToxicBurst && this.prng.next() < 0.84) {
        flowType = 'INFORMED';
        side = this.toxicBurstDir === 1 ? 'BUY' : 'SELL';
      } else {
        flowType = this.prng.next() < 0.65 ? 'UNINFORMED' : 'NOISE';
        side = this.prng.next() < scenario.buyOrderProbability ? 'BUY' : 'SELL';
      }

      const sizeJitter = 0.45 + this.prng.next() * 1.15;
      const multiplier = flowType === 'INFORMED' ? scenario.toxicSweepMultiplier : 1.0;
      const orderQty = Math.max(5, Math.round(scenario.meanOrderSize * sizeJitter * multiplier));

      const beforeBook = this.orderBook.getSnapshot();
      const fills = this.orderBook.executeMarketOrder(side, orderQty, timestamp);
      if (fills.length === 0) continue;

      const afterBook = this.orderBook.getSnapshot();

      for (const fill of fills) {
        this.tradeSeq += 1;
        const notional = Number((fill.price * fill.quantity).toFixed(2));
        const trade: MarketTrade = {
          id: `MKT-${String(this.tradeSeq).padStart(5, '0')}`,
          step: this.stepCount,
          timestamp,
          symbol: this.config.symbol,
          side,
          price: fill.price,
          quantity: fill.quantity,
          notional,
          flowType,
          midPriceBefore: beforeBook.midPrice,
          midPriceAfter: afterBook.midPrice,
        };

        this.recentTrades.unshift(trade);
        if (this.recentTrades.length > MAX_RECENT_TRADES) {
          this.recentTrades.pop();
        }

        stepVolume += fill.quantity;
        this.stats.totalTrades += 1;
        this.stats.totalVolume += fill.quantity;
        if (side === 'BUY') {
          this.stats.buyVolume += fill.quantity;
        } else {
          this.stats.sellVolume += fill.quantity;
        }
        if (flowType === 'INFORMED') {
          this.stats.informedTradeCount += 1;
          informedImpact += (side === 'BUY' ? 1 : -1) * this.config.tickSize * 0.75;
        }
      }
    }

    // Apply post-sweep adverse reference price impact for informed trades
    if (informedImpact !== 0) {
      this.referencePrice = roundToTick(
        Math.max(minAllowedPrice, this.referencePrice + informedImpact),
        this.config.tickSize
      );
    }

    // 5. Capture final tick snapshot and update rolling history & stats
    const snap = this.orderBook.getSnapshot();
    this.stats.highPrice = Math.max(this.stats.highPrice, snap.midPrice);
    this.stats.lowPrice = Math.min(this.stats.lowPrice, snap.midPrice);
    this.stats.priceChangePct = Number(
      (((snap.midPrice - this.stats.initialPrice) / this.stats.initialPrice) * 100).toFixed(3)
    );

    this.priceHistory.push({
      step: this.stepCount,
      timestamp,
      referencePrice: this.referencePrice,
      midPrice: snap.midPrice,
      bestBid: snap.bids[0].price,
      bestAsk: snap.asks[0].price,
      spreadBps: snap.spreadBps,
      volume: stepVolume,
    });
    if (this.priceHistory.length > MAX_HISTORY_POINTS) {
      this.priceHistory.shift();
    }

    return this.getState();
  }

  getState(): MarketSimulatorState {
    const orderBook = this.orderBook.getSnapshot();
    return {
      runState: this.runState,
      step: this.stepCount,
      timestamp: formatVirtualTimestamp(this.stepCount),
      config: { ...this.config },
      referencePrice: this.referencePrice,
      orderBook,
      priceHistory: this.priceHistory.map((p) => ({ ...p })),
      recentTrades: this.recentTrades.map((t) => ({ ...t })),
      stats: { ...this.stats },
      activeToxicBurst: this.toxicBurstRemaining > 0,
      scenarios: MARKET_SCENARIO_LIST,
    };
  }

  private initializeSession(): void {
    this.stepCount = 0;
    this.tradeSeq = 0;
    this.toxicBurstRemaining = 0;
    this.toxicBurstDir = 1;
    this.referencePrice = roundToTick(this.config.initialPrice, this.config.tickSize);
    this.priceHistory = [];
    this.recentTrades = [];
    this.stats = this.createInitialStats(this.referencePrice);

    const scenario = MARKET_SCENARIOS[this.config.scenario];
    const timestamp = formatVirtualTimestamp(0);

    this.orderBook.initialize(
      {
        referencePrice: this.referencePrice,
        baseHalfSpreadTicks: scenario.baseHalfSpreadTicks,
        baseDepthPerLevel: scenario.baseDepthPerLevel,
        bidBias: scenario.id === 'BULLISH' ? 1.15 : scenario.id === 'BEARISH' ? 0.85 : 1.0,
      },
      this.prng,
      timestamp
    );

    const snap = this.orderBook.getSnapshot();
    this.stats.initialPrice = snap.midPrice;
    this.stats.highPrice = snap.midPrice;
    this.stats.lowPrice = snap.midPrice;

    this.priceHistory.push({
      step: 0,
      timestamp,
      referencePrice: this.referencePrice,
      midPrice: snap.midPrice,
      bestBid: snap.bids[0].price,
      bestAsk: snap.asks[0].price,
      spreadBps: snap.spreadBps,
      volume: 0,
    });
  }

  private createInitialStats(initialPrice: number): SimulatorStats {
    return {
      totalMarketOrders: 0,
      totalTrades: 0,
      totalVolume: 0,
      buyVolume: 0,
      sellVolume: 0,
      informedTradeCount: 0,
      highPrice: initialPrice,
      lowPrice: initialPrice,
      initialPrice,
      priceChangePct: 0,
    };
  }

  private mergeAndValidateConfig(
    base: MarketSimulatorConfig,
    overrides: Partial<MarketSimulatorConfig>
  ): MarketSimulatorConfig {
    const merged: MarketSimulatorConfig = {
      ...base,
      ...overrides,
    };

    if (!isMarketScenarioId(merged.scenario)) {
      throw new RangeError(`Unsupported market scenario: ${String(merged.scenario)}`);
    }
    if (!Number.isInteger(merged.seed) || merged.seed < 1 || merged.seed > 2147483647) {
      throw new RangeError('seed must be an integer between 1 and 2,147,483,647.');
    }
    if (!Number.isInteger(merged.speedMs) || merged.speedMs < 50 || merged.speedMs > 5000) {
      throw new RangeError('speedMs must be an integer between 50 and 5000.');
    }
    if (!Number.isFinite(merged.initialPrice) || merged.initialPrice <= 0) {
      throw new RangeError('initialPrice must be a finite positive number.');
    }
    if (!Number.isFinite(merged.tickSize) || merged.tickSize <= 0) {
      throw new RangeError('tickSize must be a finite positive number.');
    }
    if (!Number.isInteger(merged.depthLevels) || merged.depthLevels < 2 || merged.depthLevels > 25) {
      throw new RangeError('depthLevels must be an integer between 2 and 25.');
    }
    return merged;
  }
}
