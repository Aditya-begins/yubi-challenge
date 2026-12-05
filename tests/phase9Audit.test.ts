import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AdverseSelectionDetector,
  DEFAULT_ADVERSE_SELECTION_CONFIG,
  RiskProtectionEngine,
} from '../src/engine/adverseSelection.ts';
import {
  DEFAULT_BACKTEST_CONFIG,
  generateMarketTape,
  runDeterministicBacktest,
} from '../src/engine/backtestEngine.ts';
import { TradingAgentCoordinator } from '../src/engine/executionEngine.ts';
import { FairPriceEstimator } from '../src/engine/fairPriceEstimator.ts';
import { InventoryManager } from '../src/engine/inventoryManager.ts';
import {
  DEFAULT_MARKET_ANALYSIS_CONFIG,
  MarketAnalysisEngine,
  computeMicroPrice,
  computeMidPrice,
  computeOrderBookImbalance,
} from '../src/engine/marketAnalysis.ts';
import { SyntheticMarketSimulator } from '../src/engine/marketSimulator.ts';
import { SimulatedOrderExecutionEngine } from '../src/engine/orderExecutionEngine.ts';
import { RiskManagementEngine } from '../src/engine/riskManager.ts';
import {
  MarketMakingStrategyEngine,
  STRATEGY_MODE_PRESETS,
  computeFixedSpreadBaselineQuote,
} from '../src/engine/strategyEngine.ts';
import type {
  MarketAnalysisPoint,
  MarketTrade,
  OrderBookSnapshot,
  PriceLevel,
} from '../src/engine/types.ts';

// ---------------------------------------------------------------------------
// Shared Audit Helpers & All-8-Invariants Verifier
// ---------------------------------------------------------------------------

function makeBook(params: {
  mid: number;
  halfSpread?: number;
  bidSize?: number;
  askSize?: number;
  levels?: number;
  tickSize?: number;
  step?: number;
  symbol?: string;
}): OrderBookSnapshot {
  const {
    mid,
    halfSpread = 0.02,
    bidSize = 100,
    askSize = 100,
    levels = 5,
    tickSize = 0.01,
    step = 1,
    symbol = 'YUBI-BOND-10Y',
  } = params;

  const bestBid = Number(Math.max(tickSize, mid - halfSpread).toFixed(4));
  const bestAsk = Number(Math.max(bestBid + tickSize, mid + halfSpread).toFixed(4));
  const bids: PriceLevel[] = [];
  const asks: PriceLevel[] = [];

  for (let i = 0; i < levels; i++) {
    const bp = Number((bestBid - i * tickSize).toFixed(4));
    if (bp > 0) {
      bids.push({ price: bp, size: Math.max(1, Math.round(bidSize)), orderCount: 2 });
    }
    const ap = Number((bestAsk + i * tickSize).toFixed(4));
    asks.push({ price: ap, size: Math.max(1, Math.round(askSize)), orderCount: 2 });
  }

  const spread = Number((bestAsk - bestBid).toFixed(4));
  const actualMid = Number(((bestBid + bestAsk) / 2).toFixed(4));
  const spreadBps = actualMid > 0 ? Number(((spread / actualMid) * 10000).toFixed(2)) : 0;
  const bSum = bids.reduce((s, l) => s + l.size, 0);
  const aSum = asks.reduce((s, l) => s + l.size, 0);
  const imbalance = bSum + aSum > 0 ? Number(((bSum - aSum) / (bSum + aSum)).toFixed(4)) : 0;

  return {
    symbol,
    timestamp: `09:30:${String(step % 60).padStart(2, '0')}.000`,
    sequence: step,
    bids,
    asks,
    midPrice: actualMid,
    spread,
    spreadBps,
    imbalance,
  };
}

function makeTrade(params: {
  id: string;
  step: number;
  side: 'BUY' | 'SELL';
  price: number;
  quantity: number;
  flowType?: 'INFORMED' | 'UNINFORMED' | 'NOISE';
}): MarketTrade {
  return {
    id: params.id,
    step: params.step,
    timestamp: `09:30:${String(params.step % 60).padStart(2, '0')}.000`,
    symbol: 'YUBI-BOND-10Y',
    side: params.side,
    price: params.price,
    quantity: params.quantity,
    notional: Number.isFinite(params.price * params.quantity)
      ? Number((params.price * params.quantity).toFixed(2))
      : 0,
    flowType: params.flowType ?? 'INFORMED',
    midPriceBefore: params.price,
    midPriceAfter: params.price,
  };
}

/**
 * Recursively guarantees ZERO NaN / Infinity / -Infinity anywhere inside an object graph.
 */
function deepAssertFinite(value: unknown, path = 'root'): void {
  if (typeof value === 'number') {
    assert.ok(
      Number.isFinite(value),
      `Non-finite numerical output detected at ${path}: ${String(value)}`
    );
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      deepAssertFinite(value[i], `${path}[${i}]`);
    }
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      deepAssertFinite(v, `${path}.${k}`);
    }
  }
}

/**
 * Enforces ALL 8 required Phase 9 system invariants on every tick of a stress scenario.
 */
function assertAllEightInvariants(ctx: {
  label: string;
  step: number;
  coord: TradingAgentCoordinator;
  analysis: MarketAnalysisPoint;
  maxInventoryLimit: number;
  seenFillIds: Set<string>;
  seenOrderTradePairs: Set<string>;
  wasHaltedBeforeTick: boolean;
  fillsBeforeTick: number;
}): void {
  const {
    label,
    step,
    coord,
    analysis,
    maxInventoryLimit,
    seenFillIds,
    seenOrderTradePairs,
    wasHaltedBeforeTick,
    fillsBeforeTick,
  } = ctx;
  const agentState = coord.getState();
  const riskState = coord.getExecutionRiskState();
  const acct = riskState.accounting;
  const dec = agentState.latestDecision;

  // Invariant 1: Bid < Ask whenever two-sided quotes are active
  if (dec.bidPrice !== null && dec.askPrice !== null) {
    assert.ok(
      dec.bidPrice < dec.askPrice,
      `${label} step ${step}: Bid (${dec.bidPrice}) must be strictly < Ask (${dec.askPrice})`
    );
  }
  const activeBid = riskState.activeOrders.find((o) => o.side === 'BUY');
  const activeAsk = riskState.activeOrders.find((o) => o.side === 'SELL');
  if (activeBid && activeAsk) {
    assert.ok(
      activeBid.price < activeAsk.price,
      `${label} step ${step}: Active BUY (${activeBid.price}) >= Active SELL (${activeAsk.price})`
    );
  }

  // Invariant 2: No duplicate execution (unique fillId and unique orderId::marketTradeId)
  for (const fill of riskState.recentFills) {
    if (fill.step === step) {
      assert.equal(
        seenFillIds.has(fill.fillId),
        false,
        `${label} step ${step}: Duplicate fillId ${fill.fillId}`
      );
      seenFillIds.add(fill.fillId);

      const pair = `${fill.orderId}::${fill.marketTradeId}`;
      assert.equal(
        seenOrderTradePairs.has(pair),
        false,
        `${label} step ${step}: Duplicate (orderId, marketTradeId) fill ${pair}`
      );
      seenOrderTradePairs.add(pair);
    }
  }

  // Invariant 3: No overfilling & strict quantity conservation on all orders
  for (const order of riskState.orderHistory) {
    assert.ok(
      order.filledQuantity >= 0 && order.filledQuantity <= order.quantity,
      `${label} step ${step}: Overfilled order ${order.orderId} (${order.filledQuantity}/${order.quantity})`
    );
    assert.equal(
      order.filledQuantity + order.remainingQuantity,
      order.quantity,
      `${label} step ${step}: Quantity conservation broken on ${order.orderId}`
    );
  }

  // Invariant 4: No inventory limit breach
  assert.ok(
    Math.abs(acct.currentInventory) <= maxInventoryLimit,
    `${label} step ${step}: Inventory ${acct.currentInventory} breached ±${maxInventoryLimit}`
  );

  // Invariant 5: No invalid price or quantity
  if (dec.bidPrice !== null) {
    assert.ok(Number.isFinite(dec.bidPrice) && dec.bidPrice > 0);
    assert.ok(Number.isInteger(dec.bidSize) && dec.bidSize > 0);
  }
  if (dec.askPrice !== null) {
    assert.ok(Number.isFinite(dec.askPrice) && dec.askPrice > 0);
    assert.ok(Number.isInteger(dec.askSize) && dec.askSize > 0);
  }
  for (const order of riskState.activeOrders) {
    assert.ok(Number.isFinite(order.price) && order.price > 0);
    assert.ok(Number.isInteger(order.quantity) && order.quantity > 0);
    assert.ok(Number.isInteger(order.remainingQuantity) && order.remainingQuantity > 0);
  }

  // Invariant 6: No execution after a trading halt & zero active orders during halt
  if (wasHaltedBeforeTick) {
    assert.equal(
      riskState.executionSummary.totalFills,
      fillsBeforeTick,
      `${label} step ${step}: Execution occurred while trading was halted!`
    );
  }
  if (riskState.tradingHalt.halted || riskState.directive.pauseQuoting) {
    assert.equal(
      riskState.activeOrders.length,
      0,
      `${label} step ${step}: Active orders remained open during trading halt`
    );
  }

  // Invariant 7: No accounting inconsistency
  assert.equal(
    acct.isInternallyConsistent,
    true,
    `${label} step ${step}: Accounting inconsistent (discrepancy=${acct.accountingDiscrepancy})`
  );
  assert.ok(
    acct.accountingDiscrepancy < 1e-3,
    `${label} step ${step}: Accounting discrepancy ${acct.accountingDiscrepancy} >= 1e-3`
  );

  // Invariant 8: No non-finite numerical output anywhere in analysis, agent, or risk state
  deepAssertFinite(analysis, `${label}.step${step}.analysis`);
  deepAssertFinite(agentState.latestDecision, `${label}.step${step}.decision`);
  deepAssertFinite(acct, `${label}.step${step}.accounting`);
  deepAssertFinite(riskState.utilization, `${label}.step${step}.utilization`);
  deepAssertFinite(riskState.adverseSelection, `${label}.step${step}.adverseSelection`);
}

// ===========================================================================
// PART 1 — 10 CORE QUANTITATIVE UNIT TESTS
// ===========================================================================

describe('Phase 9 Audit — Part 1: Unit Tests (10 Quantitative Domains)', () => {
  it('U01: Mid-price calculations (normal, asymmetric, one-sided, empty, invalid)', () => {
    assert.equal(computeMidPrice(99.95, 100.05), 100.0);
    assert.equal(computeMidPrice(100.0, 100.03), 100.015);
    assert.equal(computeMidPrice(99.5, null), 99.5);
    assert.equal(computeMidPrice(null, 100.5), 100.5);
    assert.equal(computeMidPrice(null, null, 101.25), 101.25);
    assert.equal(computeMidPrice(Number.NaN, Number.POSITIVE_INFINITY, 100.0), 100.0);
    assert.equal(computeMidPrice(-5, -1, 0), 0);
  });

  it('U02: Fair-price estimation (exact math, weight normalization, clamping)', () => {
    const estimator = new FairPriceEstimator({
      ...DEFAULT_MARKET_ANALYSIS_CONFIG,
      midPriceWeight: 0.4,
      microPriceWeight: 0.6,
      imbalanceAlpha: 0.5,
      momentumBeta: 0.3,
      ofiGamma: 0.2,
      maxFairAdjustmentHalfSpreads: 1.5,
    });

    const out = estimator.estimate({
      midPrice: 100.0,
      microPrice: 100.02,
      bestBid: 99.96,
      bestAsk: 100.04,
      normalizedImbalance: 0.8,
      normalizedMomentum: 0.5,
      normalizedOfi: 0.5,
    });
    // Anchor = 0.4*100 + 0.6*100.02 = 100.012; halfSpread = 0.04
    // rawSig = 0.5*0.8 + 0.3*0.5 + 0.2*0.5 = 0.65 -> adj = 0.65 * 0.04 = 0.026
    assert.ok(Math.abs(out.baseAnchor - 100.012) < 1e-6);
    assert.ok(Math.abs(out.totalAdjustment - 0.026) < 1e-6);
    assert.ok(Math.abs(out.fairPrice - 100.038) < 1e-6);
    assert.equal(out.wasClamped, false);

    // Extreme signals get strictly clamped to maxFairAdjustmentHalfSpreads
    const extreme = estimator.estimate({
      midPrice: 100,
      microPrice: 100,
      bestBid: 99.9,
      bestAsk: 100.1,
      normalizedImbalance: 10,
      normalizedMomentum: 10,
      normalizedOfi: 10,
    });
    assert.ok(Math.abs(extreme.totalAdjustment) <= 0.1 * 1.5 + 1e-6);
  });

  it('U03: Order-book imbalance & microprice edge cases (including zero-quantity division)', () => {
    const bids: PriceLevel[] = [{ price: 99.99, size: 300, orderCount: 4 }];
    const asks: PriceLevel[] = [{ price: 100.01, size: 100, orderCount: 2 }];
    assert.equal(computeOrderBookImbalance(bids, asks, 5), 0.5);
    assert.equal(computeOrderBookImbalance(asks, bids, 5), -0.5);
    assert.equal(computeOrderBookImbalance([], [], 5), 0);

    // Microprice pulls toward ask when bid depth > ask depth
    const micro = computeMicroPrice(99.98, 100.02, 300, 100, 100.0);
    // (100.02*300 + 99.98*100) / 400 = 100.01
    assert.ok(Math.abs(micro - 100.01) < 1e-6);
    assert.equal(computeMicroPrice(99.98, 100.02, 0, 0, 100.0), 100.0);
  });

  it('U04: Spread calculation (base + volatility + toxicity + min/max clamping)', () => {
    const strat = new MarketMakingStrategyEngine({
      ...STRATEGY_MODE_PRESETS.BALANCED.parameters,
      baseHalfSpreadBps: 2.0,
      volatilitySpreadMultiplier: 1.5,
      toxicitySpreadBps: 10.0,
      minHalfSpreadBps: 1.0,
      maxHalfSpreadBps: 25.0,
    });
    const book = makeBook({ mid: 100, halfSpread: 0.02 });
    const baseAnalysis: MarketAnalysisPoint = {
      step: 1,
      timestamp: '09:30:01.000',
      bestBid: 99.98,
      bestAsk: 100.02,
      spread: 0.04,
      spreadBps: 4,
      midPrice: 100,
      microPrice: 100,
      orderBookImbalance: 0,
      shortTermVolatility: 0.0004,
      shortTermVolatilityBps: 4,
      priceMomentum: 0,
      priceMomentumBps: 0,
      normalizedMomentum: 0,
      orderFlowImbalance: 0,
      normalizedOfi: 0,
      recentVolume: 0,
      recentBuyVolume: 0,
      recentSellVolume: 0,
      fairPrice: 100,
      attribution: {
        normalizedMidWeight: 0.4,
        normalizedMicroWeight: 0.6,
        baseAnchor: 100,
        halfSpread: 0.02,
        normalizedImbalance: 0,
        normalizedMomentum: 0,
        normalizedOfi: 0,
        imbalanceAdjustment: 0,
        momentumAdjustment: 0,
        ofiAdjustment: 0,
        unclampedAdjustment: 0,
        totalAdjustment: 0,
        wasClamped: false,
        fairPrice: 100,
        deviationFromMid: 0,
        deviationFromMidBps: 0,
      },
    };

    const calm = strat.evaluate({
      step: 1,
      timestamp: '09:30:01.000',
      analysis: baseAnalysis,
      orderBook: book,
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });
    const stressed = strat.evaluate({
      step: 2,
      timestamp: '09:30:02.000',
      analysis: { ...baseAnalysis, shortTermVolatility: 0.002, shortTermVolatilityBps: 20 },
      orderBook: book,
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'ELEVATED',
      quotingEnabled: true,
      toxicityScore: 0.8,
    });

    assert.ok(stressed.halfSpread > calm.halfSpread);
    assert.ok(stressed.halfSpreadBps <= 25.01);
    assert.ok(calm.halfSpreadBps >= 1.0);
  });

  it('U05: Inventory skew shifts reservation price strictly opposite to position sign', () => {
    const strat = new MarketMakingStrategyEngine({
      ...STRATEGY_MODE_PRESETS.BALANCED.parameters,
      inventorySkewBpsPerUnit: 0.05,
    });
    const book = makeBook({ mid: 100, halfSpread: 0.02 });
    const engine = new MarketAnalysisEngine();
    const analysis = engine.ingest(book, [], 1);

    const flat = strat.evaluate({
      step: 1,
      timestamp: book.timestamp,
      analysis,
      orderBook: book,
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });
    strat.reset();
    const longDec = strat.evaluate({
      step: 1,
      timestamp: book.timestamp,
      analysis,
      orderBook: book,
      inventory: 200,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });
    strat.reset();
    const shortDec = strat.evaluate({
      step: 1,
      timestamp: book.timestamp,
      analysis,
      orderBook: book,
      inventory: -200,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });

    assert.ok(longDec.reservationPrice < flat.reservationPrice);
    assert.ok(shortDec.reservationPrice > flat.reservationPrice);
    // Exact reservation formula check: Fair - Inventory * (skewBps * 1e-4 * Fair)
    const expectedLongRes = analysis.fairPrice - 200 * (0.05 * 1e-4 * analysis.fairPrice);
    assert.ok(Math.abs(longDec.reservationPrice - expectedLongRes) < 1e-5);
  });

  it('U06: Dynamic quotes enforce Bid < Ask, tick alignment, one-sided caps, and empty/crossed suppression', () => {
    const strat = new MarketMakingStrategyEngine({
      ...STRATEGY_MODE_PRESETS.BALANCED.parameters,
      maxLongInventory: 100,
      maxShortInventory: 100,
    });
    const analysisEngine = new MarketAnalysisEngine();
    const validBook = makeBook({ mid: 100, halfSpread: 0.02 });
    const pt = analysisEngine.ingest(validBook, [], 1);

    // At maxLongInventory (+100), bid must be disabled, ask enabled
    const maxLong = strat.evaluate({
      step: 1,
      timestamp: validBook.timestamp,
      analysis: pt,
      orderBook: validBook,
      inventory: 100,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });
    assert.equal(maxLong.bidPrice, null);
    assert.equal(maxLong.bidSize, 0);
    assert.ok(maxLong.askPrice !== null && maxLong.askSize > 0);
    assert.equal(maxLong.quoteStatus, 'ONE_SIDED_MAX_LONG');

    // Empty book MUST suppress both quotes (never emit $0.01/$0.03)
    const emptyBook: OrderBookSnapshot = {
      ...validBook,
      bids: [],
      asks: [],
      midPrice: 0,
      spread: 0,
      spreadBps: 0,
      imbalance: 0,
    };
    const emptyDec = strat.evaluate({
      step: 2,
      timestamp: '09:30:02.000',
      analysis: { ...pt, midPrice: 0, fairPrice: 0 },
      orderBook: emptyBook,
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });
    assert.equal(emptyDec.bidPrice, null);
    assert.equal(emptyDec.askPrice, null);
    assert.equal(emptyDec.bidSize, 0);
    assert.equal(emptyDec.askSize, 0);
    assert.equal(emptyDec.reservationPrice, 0);

    // Baseline quote also rejects NaN/zero midPrice
    const badBase = computeFixedSpreadBaselineQuote({
      midPrice: Number.NaN,
      tickSize: 0.01,
      fixedHalfSpreadBps: 2,
      quoteSize: 20,
      inventory: 0,
      maxLongInventory: 100,
      maxShortInventory: 100,
      quotingEnabled: true,
    });
    assert.equal(badBase.bidPrice, null);
    assert.equal(badBase.askPrice, null);
  });

  it('U07: Risk limits latch daily loss/drawdown halts and block opposite-side flip breaches', () => {
    const inv = new InventoryManager(100000);
    const risk = new RiskManagementEngine({
      maxInventoryLimit: 100,
      maxOrderQuantity: 250,
      maxNotionalExposure: 10000,
      maxDailyLoss: 200,
      maxDrawdownLimit: 500,
    });

    // Reject opposite-side flip breach when currently over limit (+120 -> SELL 230 => -110 breaches ±100)
    const flipRes = risk.validateOrderPlacement({
      side: 'SELL',
      price: 100,
      quantity: 230,
      position: 120,
      markPrice: 100,
    });
    assert.equal(flipRes.allowed, false);

    // Strictly reducing (+120 -> SELL 30 => +90) IS allowed
    const reduceRes = risk.validateOrderPlacement({
      side: 'SELL',
      price: 100,
      quantity: 30,
      position: 120,
      markPrice: 100,
    });
    assert.equal(reduceRes.allowed, true);

    // Breach daily loss (-$250) -> DAILY_LOSS_LIMIT halt engages
    inv.applyFill('BUY', 100, 100, 0);
    inv.markToMarket(97.5);
    const breach = risk.evaluateTickState({
      step: 5,
      timestamp: '09:30:05.000',
      accounting: inv.getAccountingSnapshot(97.5),
      volatilityBps: 5,
      quotedSpreadBps: 5,
      circuitBreakerTripped: false,
      circuitBreakerReason: null,
    });
    assert.equal(breach.haltState.halted, true);
    assert.equal(breach.haltState.reasonCode, 'DAILY_LOSS_LIMIT');

    // Small MTM bounce (-$190) MUST NOT auto-clear latched DAILY_LOSS_LIMIT halt!
    inv.markToMarket(98.1);
    const bounced = risk.evaluateTickState({
      step: 6,
      timestamp: '09:30:06.000',
      accounting: inv.getAccountingSnapshot(98.1),
      volatilityBps: 5,
      quotedSpreadBps: 5,
      circuitBreakerTripped: false,
      circuitBreakerReason: null,
    });
    assert.equal(bounced.haltState.halted, true);
    assert.equal(bounced.haltState.reasonCode, 'DAILY_LOSS_LIMIT');
  });

  it('U08: Toxicity classification responds accurately from NORMAL to CRITICAL and handles NaN trades', () => {
    const detector = new AdverseSelectionDetector();
    const calmAnalysis: MarketAnalysisPoint = {
      step: 1,
      timestamp: '09:30:01.000',
      bestBid: 99.99,
      bestAsk: 100.01,
      spread: 0.02,
      spreadBps: 2,
      midPrice: 100,
      microPrice: 100,
      orderBookImbalance: 0,
      shortTermVolatility: 0.0002,
      shortTermVolatilityBps: 2,
      priceMomentum: 0,
      priceMomentumBps: 0,
      normalizedMomentum: 0,
      orderFlowImbalance: 0,
      normalizedOfi: 0,
      recentVolume: 0,
      recentBuyVolume: 0,
      recentSellVolume: 0,
      fairPrice: 100,
      attribution: {
        normalizedMidWeight: 0.4,
        normalizedMicroWeight: 0.6,
        baseAnchor: 100,
        halfSpread: 0.01,
        normalizedImbalance: 0,
        normalizedMomentum: 0,
        normalizedOfi: 0,
        imbalanceAdjustment: 0,
        momentumAdjustment: 0,
        ofiAdjustment: 0,
        unclampedAdjustment: 0,
        totalAdjustment: 0,
        wasClamped: false,
        fairPrice: 100,
        deviationFromMid: 0,
        deviationFromMidBps: 0,
      },
    };

    const normalSnap = detector.evaluate({
      step: 1,
      timestamp: '09:30:01.000',
      analysis: calmAnalysis,
      stepTrades: [],
      recentFills: [],
    });
    assert.equal(normalSnap.regime, 'NORMAL');
    assert.ok(normalSnap.toxicityScore < DEFAULT_ADVERSE_SELECTION_CONFIG.elevatedThreshold);

    // Extreme informed sell dump + adverse markout -> CRITICAL + BUY_SIDE_TOXIC
    const toxicSnap = detector.evaluate({
      step: 2,
      timestamp: '09:30:02.000',
      analysis: {
        ...calmAnalysis,
        midPrice: 99.5,
        microPrice: 99.45,
        shortTermVolatilityBps: 35,
        priceMomentumBps: -40,
        normalizedOfi: -0.95,
      },
      stepTrades: [
        makeTrade({ id: 'T1', step: 2, side: 'SELL', price: 99.5, quantity: 200, flowType: 'INFORMED' }),
        // Corrupt trade mixed in must not poison calculation with NaN
        makeTrade({ id: 'BAD', step: 2, side: 'SELL', price: Number.NaN, quantity: Number.NaN }),
      ],
      recentFills: [
        {
          fillId: 'F1',
          orderId: 'O1',
          marketTradeId: 'T1',
          step: 1,
          timestamp: '09:30:01.000',
          symbol: 'YUBI-BOND-10Y',
          side: 'BUY',
          price: 100,
          quantity: 20,
          notional: 2000,
          fee: 0.1,
          realizedPnl: 0,
          cashDelta: -2000.1,
          flowType: 'INFORMED',
          markoutMidAtFill: 100,
          markoutBps: -18,
        },
      ],
    });
    assert.equal(toxicSnap.regime, 'CRITICAL');
    assert.equal(toxicSnap.dominantThreatSide, 'BUY_SIDE_TOXIC');
    deepAssertFinite(toxicSnap, 'toxicSnap');
  });

  it('U09: Order execution enforces lifecycle, idempotency, post-halt block, and invalid trade rejection', () => {
    const exec = new SimulatedOrderExecutionEngine();
    const inv = new InventoryManager(100000);
    exec.reset('YUBI-BOND-10Y', 100000);

    const placed = exec.placeOrder({
      side: 'BUY',
      price: 100,
      quantity: 30,
      timestamp: '09:30:00.000',
      step: 0,
    });
    assert.equal(placed.status, 'ACTIVE');

    // Invalid trades (NaN qty, negative price, fractional qty < 1) must produce zero fills
    const badRes = exec.matchMarketTrades({
      trades: [
        makeTrade({ id: 'B1', step: 1, side: 'SELL', price: -50, quantity: 10 }),
        makeTrade({ id: 'B2', step: 1, side: 'SELL', price: 99.9, quantity: Number.NaN }),
        makeTrade({ id: 'B3', step: 1, side: 'SELL', price: 99.9, quantity: 0.4 }),
      ],
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 1,
      currentMidPrice: 100,
    });
    assert.equal(badRes.fills.length, 0);

    // Halted execution must produce zero fills even on crossing valid trade
    const haltedRes = exec.matchMarketTrades({
      trades: [makeTrade({ id: 'H1', step: 1, side: 'SELL', price: 99.9, quantity: 10 })],
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 1,
      currentMidPrice: 100,
      isHalted: true,
    });
    assert.equal(haltedRes.fills.length, 0);

    // Partial fill + idempotent replay check
    const t1 = makeTrade({ id: 'V1', step: 1, side: 'SELL', price: 99.95, quantity: 12 });
    const r1 = exec.matchMarketTrades({
      trades: [t1, t1], // duplicate trade ID
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 1,
      currentMidPrice: 100,
    });
    assert.equal(r1.fills.length, 1);
    assert.equal(r1.fills[0].quantity, 12);
    assert.equal(exec.getActiveOrders()[0].status, 'PARTIALLY_FILLED');
    assert.equal(exec.getActiveOrders()[0].remainingQuantity, 18);

    // Cancel remaining and confirm zero subsequent fills
    exec.cancelOrder(placed.orderId, '09:30:02.000', 'Audit cancel');
    const rAfterCancel = exec.matchMarketTrades({
      trades: [makeTrade({ id: 'V2', step: 2, side: 'SELL', price: 99.5, quantity: 50 })],
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 2,
      currentMidPrice: 100,
    });
    assert.equal(rAfterCancel.fills.length, 0);
  });

  it('U10: Financial accounting maintains exact double-entry reconciliation across full trade lifecycle', () => {
    const inv = new InventoryManager(50000);
    inv.applyFill('BUY', 100, 40, 0.2);
    inv.applyFill('BUY', 102, 40, 0.204); // VWAP = 101
    inv.applyFill('SELL', 105, 50, 0.2625); // Realized = +200, pos = +30 @ 101
    inv.applyFill('SELL', 103, 50, 0.2575); // Closes 30 for +60, flips to -20 @ 103
    inv.applyFill('BUY', 101, 20, 0.101); // Closes -20 for +40, pos = 0

    const snap = inv.getAccountingSnapshot(101);
    assert.equal(snap.currentInventory, 0);
    assert.equal(snap.realizedPnl, 300);
    assert.equal(snap.unrealizedPnl, 0);
    assert.equal(snap.transactionFees, 1.025);
    assert.equal(snap.netPnl, 298.975);
    assert.equal(snap.cashBalance, 50298.975);
    assert.equal(snap.isInternallyConsistent, true);
    assert.ok(snap.accountingDiscrepancy < 1e-6);
  });
});

// ===========================================================================
// PART 2 — 7 END-TO-END INTEGRATION TESTS
// ===========================================================================

describe('Phase 9 Audit — Part 2: Integration Pipeline Verification (7 Links)', () => {
  it('I01-I05: Market -> Analysis -> Strategy -> Execution -> Inventory -> Future Quotes full feedback loop', () => {
    const analysisEngine = new MarketAnalysisEngine();
    const coord = new TradingAgentCoordinator(
      { mode: 'BALANCED', inventorySkewBpsPerUnit: 0.1, baseQuoteSize: 40, maxLongInventory: 200, maxShortInventory: 200 },
      { circuitBreakerEnabled: false },
      { maxInventoryLimit: 200, maxOrderQuantity: 100, maxNotionalExposure: 50000 }
    );
    analysisEngine.reset('YUBI-BOND-10Y');
    coord.reset('YUBI-BOND-10Y', 0.01);

    // Tick 0: Market event reaches Analysis -> Strategy -> Execution (places resting quotes)
    const book0 = makeBook({ mid: 100, halfSpread: 0.02, bidSize: 200, askSize: 200, step: 0 });
    const pt0 = analysisEngine.ingest(book0, [], 0);
    assert.equal(pt0.midPrice, 100);
    const st0 = coord.onMarketTick({ step: 0, orderBook: book0, analysis: pt0, stepTrades: [], tickSize: 0.01 });

    // I01 & I02: Analysis fairPrice reaches Strategy
    assert.ok(Math.abs(st0.latestDecision.fairPrice - pt0.fairPrice) < 1e-4);

    // I03: Strategy quotes reach Execution engine as ACTIVE orders
    const risk0 = coord.getExecutionRiskState();
    assert.equal(risk0.activeOrders.length, 2);
    const bid0 = risk0.activeOrders.find((o) => o.side === 'BUY')!;
    const ask0 = risk0.activeOrders.find((o) => o.side === 'SELL')!;
    assert.equal(bid0.price, st0.latestDecision.bidPrice);
    assert.equal(ask0.price, st0.latestDecision.askPrice);
    const initialResPrice = st0.latestDecision.reservationPrice;

    // Tick 1: Incoming aggressive SELL hits our resting BUY quote -> I04 Execution updates Inventory
    const book1 = makeBook({ mid: 100, halfSpread: 0.02, bidSize: 200, askSize: 200, step: 1 });
    const sellSweep = [makeTrade({ id: 'INT-T1', step: 1, side: 'SELL', price: bid0.price - 0.01, quantity: 40, flowType: 'UNINFORMED' })];
    const pt1 = analysisEngine.ingest(book1, sellSweep, 1);
    const st1 = coord.onMarketTick({ step: 1, orderBook: book1, analysis: pt1, stepTrades: sellSweep, tickSize: 0.01 });

    assert.ok(st1.agent.position > 0, 'Resting BUY execution must increase positive inventory');
    assert.equal(st1.agent.executedTradesCount, 1);

    // I05: Positive inventory shifts future reservation price downward relative to fair price
    assert.ok(
      st1.latestDecision.reservationPrice < initialResPrice,
      `Expected reservationPrice (${st1.latestDecision.reservationPrice}) < initial (${initialResPrice}) after buying inventory`
    );
    assert.ok(st1.latestDecision.inventorySkewOffset > 0);
  });

  it('I06: Risk alerts actively widen/suppress quotes and stop quoting completely on halt', () => {
    const analysisEngine = new MarketAnalysisEngine();
    const coord = new TradingAgentCoordinator(
      { mode: 'BALANCED' },
      { circuitBreakerEnabled: true, circuitBreakerConsecutiveTicks: 2, circuitBreakerToxicityThreshold: 0.72 },
      { maxDailyLoss: 120, maxDrawdownLimit: 120 }
    );
    analysisEngine.reset('YUBI-BOND-10Y');
    coord.reset('YUBI-BOND-10Y', 0.01);

    // Calm tick 0 -> two-sided quoting active
    const b0 = makeBook({ mid: 100, halfSpread: 0.02, step: 0 });
    const pt0 = analysisEngine.ingest(b0, [], 0);
    const s0 = coord.onMarketTick({ step: 0, orderBook: b0, analysis: pt0, stepTrades: [], tickSize: 0.01 });
    assert.equal(s0.latestDecision.quoteStatus, 'ACTIVE_TWO_SIDED');

    // Fill long 50 units on tick 1
    const b1 = makeBook({ mid: 100, halfSpread: 0.02, step: 1 });
    const t1 = [makeTrade({ id: 'R1', step: 1, side: 'SELL', price: 99.9, quantity: 50, flowType: 'INFORMED' })];
    const pt1 = analysisEngine.ingest(b1, t1, 1);
    coord.onMarketTick({ step: 1, orderBook: b1, analysis: pt1, stepTrades: t1, tickSize: 0.01 });

    // Sharp drop to $96 -> MTM loss > $120 daily loss limit -> HALT + zero active orders + alert emitted
    const b2 = makeBook({ mid: 96, halfSpread: 0.05, step: 2 });
    const pt2 = analysisEngine.ingest(b2, [], 2);
    const s2 = coord.onMarketTick({ step: 2, orderBook: b2, analysis: pt2, stepTrades: [], tickSize: 0.01 });
    const risk2 = coord.getExecutionRiskState();

    assert.equal(risk2.tradingHalt.halted, true);
    assert.equal(risk2.activeOrders.length, 0);
    assert.equal(s2.riskStatus, 'HALTED');
    assert.ok(risk2.alerts.some((a) => a.severity === 'critical'));
  });

  it('I07: Backtesting uses the exact same strategy implementation as the live engine', () => {
    const cfg = {
      ...DEFAULT_BACKTEST_CONFIG,
      seed: 90901,
      scenario: 'NORMAL' as const,
      durationSteps: 60,
      slippageBps: 0,
      makerFeeBps: 0.5,
      maxInventoryLimit: 300,
      baseHalfSpreadBps: STRATEGY_MODE_PRESETS.BALANCED.parameters.baseHalfSpreadBps,
    };

    const backtestResult = runDeterministicBacktest(cfg);
    const btFull = backtestResult.strategies.find((s) => s.strategyId === 'ADVERSE_SELECTION_AWARE')!;

    // Replay the exact same tape directly through the live TradingAgentCoordinator with matched config
    const { tape } = generateMarketTape(cfg);
    const liveCoord = new TradingAgentCoordinator(
      {
        ...STRATEGY_MODE_PRESETS.BALANCED.parameters,
        baseHalfSpreadBps: cfg.baseHalfSpreadBps,
        maxLongInventory: cfg.maxInventoryLimit,
        maxShortInventory: cfg.maxInventoryLimit,
      },
      {
        ...DEFAULT_ADVERSE_SELECTION_CONFIG,
        circuitBreakerEnabled: true,
        circuitBreakerMaxDrawdown: Math.max(500, cfg.initialCapital * 0.03),
      },
      {
        maxInventoryLimit: cfg.maxInventoryLimit,
        maxOrderQuantity: Math.max(
          STRATEGY_MODE_PRESETS.BALANCED.parameters.baseQuoteSize,
          Math.min(cfg.maxInventoryLimit, 200)
        ),
        maxNotionalExposure: Math.max(cfg.initialCapital * 2, cfg.maxInventoryLimit * cfg.initialPrice * 1.5),
        maxDailyLoss: Math.max(cfg.initialCapital * 0.25, 25000),
        maxDrawdownLimit: Math.max(cfg.initialCapital * 0.25, 25000),
        maxPermittedSpreadBps: 120,
        maxVolatilityThresholdBps: 150,
        makerFeeBps: cfg.makerFeeBps,
        circuitBreakerEnabled: true,
      }
    );
    liveCoord.reset(cfg.symbol, cfg.tickSize);

    for (const tick of tape) {
      liveCoord.onMarketTick({
        step: tick.step,
        orderBook: tick.orderBook,
        analysis: tick.analysis,
        stepTrades: tick.stepTrades,
        tickSize: cfg.tickSize,
      });
    }

    const liveAcct = liveCoord.getExecutionRiskState().accounting;
    const liveExec = liveCoord.getExecutionRiskState().executionSummary;

    // Exact parity between Backtest Full Adverse-Selection-Aware and Live Coordinator
    assert.equal(btFull.metrics.numberOfTrades, liveExec.totalFills);
    assert.equal(btFull.metrics.finalInventory, liveAcct.currentInventory);
    assert.ok(
      Math.abs(btFull.metrics.totalNetPnl - liveAcct.netPnl) < 0.05,
      `Backtest Net P&L (${btFull.metrics.totalNetPnl}) must match Live Coordinator (${liveAcct.netPnl})`
    );
    assert.ok(Math.abs(btFull.metrics.realizedPnl - liveAcct.realizedPnl) < 0.05);
  });
});

// ===========================================================================
// PART 3 — 12 STRESS SCENARIOS WITH ALL 8 INVARIANTS VERIFIED ON EVERY TICK
// ===========================================================================

describe('Phase 9 Audit — Part 3: 12 Stress Scenarios & All 8 Hard Invariants', () => {
  function runStressDriver(params: {
    label: string;
    maxInventoryLimit?: number;
    maxDailyLoss?: number;
    maxDrawdownLimit?: number;
    maxOrderQuantity?: number;
    baseQuoteSize?: number;
    circuitBreakerEnabled?: boolean;
    steps: number;
    buildTick: (step: number, coord: TradingAgentCoordinator) => {
      book: OrderBookSnapshot;
      trades: MarketTrade[];
    };
  }) {
    const maxInv = params.maxInventoryLimit ?? 150;
    const analysisEngine = new MarketAnalysisEngine();
    const coord = new TradingAgentCoordinator(
      {
        mode: 'BALANCED',
        baseQuoteSize: params.baseQuoteSize ?? 30,
        maxLongInventory: maxInv,
        maxShortInventory: maxInv,
      },
      {
        circuitBreakerEnabled: params.circuitBreakerEnabled ?? true,
        circuitBreakerMaxDrawdown: params.maxDrawdownLimit ?? 500,
      },
      {
        maxInventoryLimit: maxInv,
        maxOrderQuantity: params.maxOrderQuantity ?? 60,
        maxNotionalExposure: maxInv * 200,
        maxDailyLoss: params.maxDailyLoss ?? 600,
        maxDrawdownLimit: params.maxDrawdownLimit ?? 500,
        maxPermittedSpreadBps: 80,
        maxVolatilityThresholdBps: 250,
        makerFeeBps: 0.5,
        circuitBreakerEnabled: params.circuitBreakerEnabled ?? true,
      }
    );
    analysisEngine.reset('YUBI-BOND-10Y');
    coord.reset('YUBI-BOND-10Y', 0.01);

    const seenFillIds = new Set<string>();
    const seenOrderTradePairs = new Set<string>();

    for (let step = 0; step < params.steps; step++) {
      const preRisk = coord.getExecutionRiskState();
      const wasHaltedBeforeTick =
        preRisk.tradingHalt.halted || preRisk.directive.pauseQuoting;
      const fillsBeforeTick = preRisk.executionSummary.totalFills;

      const { book, trades } = params.buildTick(step, coord);
      const analysis = analysisEngine.ingest(book, trades, step);
      coord.onMarketTick({
        step,
        orderBook: book,
        analysis,
        stepTrades: trades,
        tickSize: 0.01,
      });

      assertAllEightInvariants({
        label: params.label,
        step,
        coord,
        analysis,
        maxInventoryLimit: maxInv,
        seenFillIds,
        seenOrderTradePairs,
        wasHaltedBeforeTick,
        fillsBeforeTick,
      });
    }

    return { coord, analysisEngine };
  }

  it('S01: Sudden market crash (-40% flash crash)', () => {
    const { coord } = runStressDriver({
      label: 'S01_Crash',
      steps: 35,
      buildTick: (step) => {
        const mid = step < 10 ? 100 : step < 20 ? 100 - (step - 9) * 4.0 : 60.0;
        const book = makeBook({ mid, halfSpread: step >= 10 ? 0.15 : 0.02, step });
        const trades =
          step >= 10 && step < 22
            ? [makeTrade({ id: `CRASH-${step}`, step, side: 'SELL', price: book.bids[0].price, quantity: 40, flowType: 'INFORMED' })]
            : [];
        return { book, trades };
      },
    });
    assert.equal(coord.getExecutionRiskState().accounting.isInternallyConsistent, true);
  });

  it('S02: Sudden market rally (+45% flash melt-up)', () => {
    const { coord } = runStressDriver({
      label: 'S02_Rally',
      steps: 35,
      buildTick: (step) => {
        const mid = step < 10 ? 100 : step < 20 ? 100 + (step - 9) * 4.5 : 145.0;
        const book = makeBook({ mid, halfSpread: step >= 10 ? 0.15 : 0.02, step });
        const trades =
          step >= 10 && step < 22
            ? [makeTrade({ id: `RALLY-${step}`, step, side: 'BUY', price: book.asks[0].price, quantity: 40, flowType: 'INFORMED' })]
            : [];
        return { book, trades };
      },
    });
    assert.equal(coord.getExecutionRiskState().accounting.isInternallyConsistent, true);
  });

  it('S03: Extreme volatility (massive alternating ±10% shocks)', () => {
    const { coord } = runStressDriver({
      label: 'S03_ExtremeVol',
      steps: 40,
      buildTick: (step) => {
        const mid = step === 0 ? 100 : step % 2 === 0 ? 110 : 90;
        const book = makeBook({ mid, halfSpread: 0.2, step });
        const trades =
          step > 0
            ? [
                makeTrade({
                  id: `VOL-${step}`,
                  step,
                  side: step % 2 === 0 ? 'BUY' : 'SELL',
                  price: step % 2 === 0 ? book.asks[0].price : book.bids[0].price,
                  quantity: 25,
                }),
              ]
            : [];
        return { book, trades };
      },
    });
    assert.equal(coord.getExecutionRiskState().accounting.isInternallyConsistent, true);
  });

  it('S04: Rapid order-book imbalance flipping +1.0 to -1.0 every tick', () => {
    const { coord } = runStressDriver({
      label: 'S04_RapidImbalance',
      steps: 40,
      buildTick: (step) => {
        const bidHeavy = step % 2 === 0;
        const book = makeBook({
          mid: 100 + (bidHeavy ? 0.02 : -0.02),
          halfSpread: 0.02,
          bidSize: bidHeavy ? 500 : 1,
          askSize: bidHeavy ? 1 : 500,
          step,
        });
        return { book, trades: [] };
      },
    });
    assert.equal(coord.getExecutionRiskState().accounting.isInternallyConsistent, true);
  });

  it('S05: Very low liquidity (1–2 unit thin top-of-book depth)', () => {
    const { coord } = runStressDriver({
      label: 'S05_LowLiquidity',
      steps: 30,
      buildTick: (step) => {
        const book = makeBook({
          mid: 100 + Math.sin(step) * 0.05,
          halfSpread: 0.05,
          bidSize: 1,
          askSize: 2,
          levels: 2,
          step,
        });
        const trades =
          step > 0
            ? [makeTrade({ id: `THIN-${step}`, step, side: step % 2 === 0 ? 'BUY' : 'SELL', price: 100, quantity: 2, flowType: 'UNINFORMED' })]
            : [];
        return { book, trades };
      },
    });
    const state = coord.getState();
    assert.ok(state.latestDecision.bidSize <= 5);
    assert.ok(state.latestDecision.askSize <= 5);
  });

  it('S06: Repeated aggressive buying (sustained informed BUY sweeps)', () => {
    const { coord } = runStressDriver({
      label: 'S06_AggBuying',
      maxInventoryLimit: 100,
      circuitBreakerEnabled: false,
      maxDailyLoss: 5000,
      maxDrawdownLimit: 5000,
      steps: 40,
      buildTick: (step) => {
        const mid = 100 + step * 0.03;
        const book = makeBook({ mid, halfSpread: 0.02, bidSize: 300, askSize: 80, step });
        const trades =
          step > 0
            ? [makeTrade({ id: `ABUY-${step}`, step, side: 'BUY', price: mid + 0.5, quantity: 35, flowType: 'INFORMED' })]
            : [];
        return { book, trades };
      },
    });
    assert.ok(Math.abs(coord.getExecutionRiskState().accounting.currentInventory) <= 100);
  });

  it('S07: Repeated aggressive selling (sustained informed SELL sweeps)', () => {
    const { coord } = runStressDriver({
      label: 'S07_AggSelling',
      maxInventoryLimit: 100,
      circuitBreakerEnabled: false,
      maxDailyLoss: 5000,
      maxDrawdownLimit: 5000,
      steps: 40,
      buildTick: (step) => {
        const mid = 100 - step * 0.03;
        const book = makeBook({ mid, halfSpread: 0.02, bidSize: 80, askSize: 300, step });
        const trades =
          step > 0
            ? [makeTrade({ id: `ASELL-${step}`, step, side: 'SELL', price: mid - 0.5, quantity: 35, flowType: 'INFORMED' })]
            : [];
        return { book, trades };
      },
    });
    assert.ok(Math.abs(coord.getExecutionRiskState().accounting.currentInventory) <= 100);
  });

  it('S08: Large inventory accumulation hits hard ±limit and strictly disables accumulating side', () => {
    const { coord } = runStressDriver({
      label: 'S08_LargeInventory',
      maxInventoryLimit: 80,
      baseQuoteSize: 40,
      circuitBreakerEnabled: false,
      maxDailyLoss: 10000,
      maxDrawdownLimit: 10000,
      steps: 25,
      buildTick: (step) => {
        const book = makeBook({ mid: 100, halfSpread: 0.02, bidSize: 400, askSize: 400, step });
        const trades =
          step > 0
            ? [makeTrade({ id: `ACC-${step}`, step, side: 'SELL', price: 99.0, quantity: 40, flowType: 'UNINFORMED' })]
            : [];
        return { book, trades };
      },
    });
    const risk = coord.getExecutionRiskState();
    assert.equal(risk.accounting.currentInventory, 80);
    assert.equal(risk.activeOrders.some((o) => o.side === 'BUY'), false);
    assert.equal(risk.activeOrders.some((o) => o.side === 'SELL'), true);
  });

  it('S09: Repeated partial fills (1-unit trades chipping resting quote cleanly with zero overfill)', () => {
    const { coord } = runStressDriver({
      label: 'S09_RepeatedPartials',
      maxInventoryLimit: 50,
      baseQuoteSize: 50,
      circuitBreakerEnabled: false,
      maxDailyLoss: 10000,
      maxDrawdownLimit: 10000,
      steps: 65,
      buildTick: (step) => {
        const book = makeBook({ mid: 100, halfSpread: 0.02, bidSize: 500, askSize: 500, step });
        const trades =
          step > 0
            ? [makeTrade({ id: `PF-${step}`, step, side: 'SELL', price: 99.5, quantity: 1, flowType: 'UNINFORMED' })]
            : [];
        return { book, trades };
      },
    });
    const risk = coord.getExecutionRiskState();
    assert.equal(risk.accounting.currentInventory, 50);
    assert.ok(risk.executionSummary.partialFillCount >= 10);
    assert.equal(risk.executionSummary.totalFilledQuantity, 50);
  });

  it('S10: Sudden loss-limit breach immediately halts, cancels all quotes, and permits zero post-halt fills', () => {
    let haltedSeen = false;
    const { coord } = runStressDriver({
      label: 'S10_LossLimitBreach',
      maxInventoryLimit: 100,
      maxDailyLoss: 150,
      maxDrawdownLimit: 150,
      steps: 25,
      buildTick: (step, c) => {
        if (c.getExecutionRiskState().tradingHalt.halted) haltedSeen = true;
        // Build long position at $100, then crash to $94 at step 5 to breach $150 daily loss
        const mid = step < 5 ? 100 : step < 15 ? 94 : 96; // small bounce at step 15 tests latch
        const book = makeBook({ mid, halfSpread: 0.02, bidSize: 300, askSize: 300, step });
        const trades =
          step > 0
            ? [makeTrade({ id: `LOSS-${step}`, step, side: 'SELL', price: mid - 0.5, quantity: 30, flowType: 'UNINFORMED' })]
            : [];
        return { book, trades };
      },
    });
    const risk = coord.getExecutionRiskState();
    assert.equal(haltedSeen, true);
    assert.equal(risk.tradingHalt.halted, true);
    assert.equal(risk.activeOrders.length, 0);
  });

  it('S11: Empty order book cancels active quotes, suppresses new quotes, and keeps all state finite', () => {
    const { coord } = runStressDriver({
      label: 'S11_EmptyOrderBook',
      steps: 20,
      buildTick: (step) => {
        // Empty book on step 0, valid on 1..5, empty on 6..12, valid again on 13..19
        const isEmpty = step === 0 || (step >= 6 && step <= 12);
        if (isEmpty) {
          return {
            book: {
              symbol: 'YUBI-BOND-10Y',
              timestamp: `09:30:${String(step).padStart(2, '0')}.000`,
              sequence: step,
              bids: [],
              asks: [],
              midPrice: 0,
              spread: 0,
              spreadBps: 0,
              imbalance: 0,
            },
            trades: [],
          };
        }
        return { book: makeBook({ mid: 100, halfSpread: 0.02, step }), trades: [] };
      },
    });
    // Recovered cleanly after empty period
    assert.ok(coord.getExecutionRiskState().activeOrders.length === 2);
  });

  it('S12: Invalid market input (NaN, Infinity, negative prices, fractional/NaN qty, crossed book)', () => {
    const { coord } = runStressDriver({
      label: 'S12_InvalidInput',
      steps: 20,
      buildTick: (step) => {
        if (step === 3) {
          // Crossed book: bestBid (105) > bestAsk (95)
          return {
            book: {
              symbol: 'YUBI-BOND-10Y',
              timestamp: '09:30:03.000',
              sequence: step,
              bids: [{ price: 105, size: 100, orderCount: 2 }],
              asks: [{ price: 95, size: 100, orderCount: 2 }],
              midPrice: 100,
              spread: -10,
              spreadBps: -1000,
              imbalance: 0,
            },
            trades: [makeTrade({ id: 'INV-C1', step, side: 'SELL', price: 95, quantity: 20 })],
          };
        }
        if (step === 6) {
          // NaN / Infinity / negative levels & corrupt trades
          return {
            book: {
              symbol: 'YUBI-BOND-10Y',
              timestamp: '09:30:06.000',
              sequence: step,
              bids: [
                { price: Number.NaN, size: 50, orderCount: 1 },
                { price: -10, size: Number.POSITIVE_INFINITY, orderCount: 1 },
              ],
              asks: [{ price: Number.POSITIVE_INFINITY, size: -5, orderCount: 1 }],
              midPrice: Number.NaN,
              spread: Number.NaN,
              spreadBps: Number.NaN,
              imbalance: Number.NaN,
            },
            trades: [
              makeTrade({ id: 'INV-BAD1', step, side: 'SELL', price: Number.NaN, quantity: 10 }),
              makeTrade({ id: 'INV-BAD2', step, side: 'BUY', price: -100, quantity: 10 }),
              makeTrade({ id: 'INV-BAD3', step, side: 'SELL', price: 99, quantity: Number.NaN }),
              makeTrade({ id: 'INV-BAD4', step, side: 'SELL', price: 99, quantity: Number.POSITIVE_INFINITY }),
              makeTrade({ id: 'INV-BAD5', step, side: 'SELL', price: 99, quantity: -25 }),
              makeTrade({ id: 'INV-BAD6', step, side: 'SELL', price: 99, quantity: 0.75 }),
            ],
          };
        }
        const book = makeBook({ mid: 100, halfSpread: 0.02, step });
        const trades =
          step === 9
            ? [
                // Mix fractional quantity (3.9 -> floored to 3) with corrupt trade
                makeTrade({ id: 'INV-FRAC', step, side: 'SELL', price: 99.5, quantity: 3.9 }),
                makeTrade({ id: 'INV-INF', step, side: 'BUY', price: Number.POSITIVE_INFINITY, quantity: 10 }),
              ]
            : [];
        return { book, trades };
      },
    });
    const risk = coord.getExecutionRiskState();
    assert.equal(risk.accounting.isInternallyConsistent, true);
    assert.ok(Number.isInteger(risk.accounting.currentInventory));
  });
});
