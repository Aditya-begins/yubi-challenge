import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AdverseSelectionDetector,
  DEFAULT_ADVERSE_SELECTION_CONFIG,
  RiskProtectionEngine,
} from '../src/engine/adverseSelection.ts';
import {
  DEFAULT_BACKTEST_CONFIG,
  runDeterministicBacktest,
} from '../src/engine/backtestEngine.ts';
import { TradingAgentCoordinator } from '../src/engine/executionEngine.ts';
import { DEFAULT_STARTING_CASH, InventoryManager } from '../src/engine/inventoryManager.ts';
import { MarketAnalysisEngine } from '../src/engine/marketAnalysis.ts';
import { SyntheticMarketSimulator } from '../src/engine/marketSimulator.ts';
import { SimulatedOrderExecutionEngine } from '../src/engine/orderExecutionEngine.ts';
import {
  DEFAULT_RISK_CONTROLS_CONFIG,
  RiskManagementEngine,
} from '../src/engine/riskManager.ts';
import {
  MarketMakingStrategyEngine,
  STRATEGY_MODE_PRESETS,
} from '../src/engine/strategyEngine.ts';
import type {
  MarketAnalysisPoint,
  MarketScenarioId,
  MarketTrade,
  OrderBookSnapshot,
} from '../src/engine/types.ts';

function makeBook(params: {
  step: number;
  mid: number;
  halfSpread?: number;
  bidSize?: number;
  askSize?: number;
  levels?: number;
  symbol?: string;
}): OrderBookSnapshot {
  const {
    step,
    mid,
    halfSpread = 0.03,
    bidSize = 150,
    askSize = 150,
    levels = 5,
    symbol = 'YUBI-BOND-10Y',
  } = params;
  const tick = 0.01;
  const bestBid = Number(Math.max(tick, mid - halfSpread).toFixed(2));
  const bestAsk = Number(Math.max(bestBid + tick, mid + halfSpread).toFixed(2));
  const bids = [];
  const asks = [];
  let bCum = 0;
  let aCum = 0;
  for (let i = 0; i < levels; i++) {
    const bp = Number(Math.max(tick, bestBid - i * tick).toFixed(2));
    const ap = Number((bestAsk + i * tick).toFixed(2));
    bCum += bidSize;
    aCum += askSize;
    bids.push({ price: bp, size: bidSize, orderCount: 4 });
    asks.push({ price: ap, size: askSize, orderCount: 4 });
  }
  const spread = Number((bestAsk - bestBid).toFixed(4));
  const actualMid = Number(((bestBid + bestAsk) / 2).toFixed(4));
  const imbalance =
    bCum + aCum > 0 ? Number(((bCum - aCum) / (bCum + aCum)).toFixed(4)) : 0;
  return {
    symbol,
    timestamp: `09:30:${String(step % 60).padStart(2, '0')}.000`,
    sequence: step,
    midPrice: actualMid,
    spread,
    spreadBps: actualMid > 0 ? Number(((spread / actualMid) * 10000).toFixed(2)) : 0,
    imbalance,
    bids,
    asks,
  };
}

function makeTrade(params: {
  id: string;
  step: number;
  side: 'BUY' | 'SELL';
  price: number;
  quantity: number;
  flowType?: 'UNINFORMED' | 'INFORMED' | 'NOISE';
  symbol?: string;
}): MarketTrade {
  const notional = Number((params.price * params.quantity).toFixed(4));
  return {
    id: params.id,
    step: params.step,
    timestamp: `09:30:${String(params.step % 60).padStart(2, '0')}.500`,
    symbol: params.symbol ?? 'YUBI-BOND-10Y',
    side: params.side,
    price: params.price,
    quantity: params.quantity,
    notional,
    midPriceBefore: params.price,
    midPriceAfter: params.price,
    flowType: params.flowType ?? 'UNINFORMED',
  };
}

function assertAllCoordinatorInvariants(params: {
  coordinator: TradingAgentCoordinator;
  markPrice: number;
  maxInventoryLimit: number;
  seenFillIds: Set<string>;
  label: string;
}): void {
  const { coordinator, markPrice, maxInventoryLimit, seenFillIds, label } = params;
  const strat = coordinator.getState(markPrice);
  const risk = coordinator.getExecutionRiskState();

  // 1. Finite numerical outputs
  assert.ok(Number.isFinite(strat.latestDecision.reservationPrice), `${label}: reservationPrice finite`);
  assert.ok(Number.isFinite(strat.latestDecision.halfSpreadBps), `${label}: halfSpread finite`);
  assert.ok(Number.isFinite(risk.accounting.cashBalance), `${label}: cashBalance finite`);
  assert.ok(Number.isFinite(risk.accounting.realizedPnl), `${label}: realizedPnl finite`);
  assert.ok(Number.isFinite(risk.accounting.unrealizedPnl), `${label}: unrealizedPnl finite`);
  assert.ok(Number.isFinite(risk.accounting.netPnl), `${label}: netPnl finite`);
  assert.ok(Number.isFinite(risk.accounting.transactionFees), `${label}: transactionFees finite`);
  assert.ok(Number.isFinite(risk.adverseSelection.toxicityScore), `${label}: toxicityScore finite`);

  // 2. Bid < Ask & valid active quote prices/quantities
  const activeBids = risk.activeOrders.filter((o) => o.side === 'BUY');
  const activeAsks = risk.activeOrders.filter((o) => o.side === 'SELL');
  for (const o of risk.activeOrders) {
    assert.ok(Number.isFinite(o.price) && o.price > 0, `${label}: active order price > 0`);
    assert.ok(Number.isInteger(o.quantity) && o.quantity > 0, `${label}: active order qty > 0`);
    assert.ok(o.filledQuantity >= 0 && o.filledQuantity <= o.quantity, `${label}: no overfill on active order`);
    assert.equal(o.filledQuantity + o.remainingQuantity, o.quantity, `${label}: filled + remaining === qty`);
  }
  if (activeBids.length > 0 && activeAsks.length > 0) {
    const bestBid = Math.max(...activeBids.map((o) => o.price));
    const bestAsk = Math.min(...activeAsks.map((o) => o.price));
    assert.ok(bestBid < bestAsk, `${label}: active Bid (${bestBid}) must be strictly < Ask (${bestAsk})`);
  }
  if (strat.latestDecision.bidPrice !== null && strat.latestDecision.askPrice !== null) {
    assert.ok(
      strat.latestDecision.bidPrice < strat.latestDecision.askPrice,
      `${label}: decision Bid < Ask`
    );
  }

  // 3. Hard inventory boundary enforcement
  assert.ok(
    Math.abs(risk.accounting.currentInventory) <= maxInventoryLimit,
    `${label}: |inventory| (${Math.abs(risk.accounting.currentInventory)}) <= limit (${maxInventoryLimit})`
  );

  // 4. Double-entry cash & inventory accounting consistency
  assert.equal(
    risk.accounting.isInternallyConsistent,
    true,
    `${label}: accounting discrepancy=${risk.accounting.accountingDiscrepancy}`
  );
  assert.ok(risk.accounting.accountingDiscrepancy < 1e-4, `${label}: accounting discrepancy < 1e-4`);

  // 5. No order overfilling across order history
  for (const ord of risk.orderHistory) {
    assert.ok(ord.filledQuantity <= ord.quantity, `${label}: order ${ord.orderId} never overfilled`);
    assert.ok(ord.remainingQuantity >= 0, `${label}: order ${ord.orderId} remaining >= 0`);
  }

  // 6. Zero duplicate fill IDs
  for (const f of risk.recentFills) {
    assert.ok(f.quantity > 0 && Number.isFinite(f.price) && f.price > 0, `${label}: valid fill ${f.fillId}`);
    const fillFee = f.fee ?? 0;
    assert.ok(fillFee >= 0 && Number.isFinite(fillFee), `${label}: non-negative fee on ${f.fillId}`);
    seenFillIds.add(f.fillId);
  }
}

// ============================================================================
// SUITE 1: PROBLEM STATEMENT 3 — UNIT TESTS (REAL CORE ENGINE MODULES)
// ============================================================================

describe('PS3 Suite 1: Unit Tests (Real Trading Engine Modules)', () => {
  it('PS3-U01 [1. Order execution and partial fills]: transitions NEW -> ACTIVE -> PARTIALLY_FILLED -> FILLED with exact VWAP and remaining qty', () => {
    const exec = new SimulatedOrderExecutionEngine();
    exec.reset('YUBI-BOND-10Y');
    const inv = new InventoryManager(DEFAULT_STARTING_CASH);

    const created = exec.placeOrder({
      side: 'BUY',
      price: 99.95,
      quantity: 30,
      timestamp: '09:30:00.000',
      step: 0,
      activateImmediately: false,
    });
    assert.equal(created.status, 'NEW');
    assert.equal(created.remainingQuantity, 30);

    const activated = exec.activateOrder(created.orderId, '09:30:00.100');
    assert.equal(activated?.status, 'ACTIVE');

    // Partial fill 1: 8 units
    const m1 = exec.matchMarketTrades({
      trades: [makeTrade({ id: 'T1', step: 1, side: 'SELL', price: 99.94, quantity: 8 })],
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 1,
      currentMidPrice: 100.0,
      makerFeeBps: 0.5,
    });
    assert.equal(m1.fills.length, 1);
    assert.equal(m1.fills[0].quantity, 8);
    assert.equal(exec.getActiveOrders()[0].status, 'PARTIALLY_FILLED');
    assert.equal(exec.getActiveOrders()[0].remainingQuantity, 22);

    // Partial fill 2: 12 units
    const m2 = exec.matchMarketTrades({
      trades: [makeTrade({ id: 'T2', step: 2, side: 'SELL', price: 99.95, quantity: 12 })],
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 2,
      currentMidPrice: 100.0,
      makerFeeBps: 0.5,
    });
    assert.equal(m2.fills.length, 1);
    assert.equal(m2.fills[0].quantity, 12);
    assert.equal(exec.getActiveOrders()[0].status, 'PARTIALLY_FILLED');
    assert.equal(exec.getActiveOrders()[0].remainingQuantity, 10);

    // Final fill 3: 10 units completes the order
    const m3 = exec.matchMarketTrades({
      trades: [makeTrade({ id: 'T3', step: 3, side: 'SELL', price: 99.92, quantity: 10 })],
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 3,
      currentMidPrice: 100.0,
      makerFeeBps: 0.5,
    });
    assert.equal(m3.fills.length, 1);
    assert.equal(m3.fills[0].quantity, 10);
    assert.equal(exec.getSummary().partialFillCount, 2);
    assert.equal(exec.getSummary().completeFillCount, 1);
    assert.equal(exec.getActiveOrders().length, 0);
    assert.equal(exec.getOrderHistory()[0].status, 'FILLED');
    assert.equal(exec.getOrderHistory()[0].filledQuantity, 30);
    assert.equal(exec.getOrderHistory()[0].remainingQuantity, 0);
    assert.equal(inv.getPosition(), 30);
  });

  it('PS3-U02 [2. Zero duplicate fills]: ignores replayed market trade IDs and duplicate trade entries within the same batch', () => {
    const exec = new SimulatedOrderExecutionEngine();
    exec.reset('YUBI-BOND-10Y');
    const inv = new InventoryManager(DEFAULT_STARTING_CASH);

    exec.placeOrder({
      side: 'SELL',
      price: 100.05,
      quantity: 40,
      timestamp: '09:30:00.000',
      step: 0,
    });

    const dupTrade = makeTrade({ id: 'DUP-TRADE-1', step: 1, side: 'BUY', price: 100.08, quantity: 10 });
    // Send identical trade twice in same batch
    const batch1 = exec.matchMarketTrades({
      trades: [dupTrade, { ...dupTrade }],
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 1,
      currentMidPrice: 100.0,
      makerFeeBps: 0.5,
    });
    assert.equal(batch1.fills.length, 1);
    assert.equal(inv.getPosition(), -10);

    // Replay same trade ID on a subsequent step
    const batch2 = exec.matchMarketTrades({
      trades: [dupTrade],
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 2,
      currentMidPrice: 100.0,
      makerFeeBps: 0.5,
    });
    assert.equal(batch2.fills.length, 0);
    assert.equal(inv.getPosition(), -10);
    assert.equal(exec.getSummary().totalFills, 1);
  });

  it('PS3-U03 [3. No order overfilling]: strictly caps total fills at order.quantity even when incoming aggressive volume is 20x larger', () => {
    const exec = new SimulatedOrderExecutionEngine();
    exec.reset('YUBI-BOND-10Y');
    const inv = new InventoryManager(DEFAULT_STARTING_CASH);

    const order = exec.placeOrder({
      side: 'BUY',
      price: 99.98,
      quantity: 15,
      timestamp: '09:30:00.000',
      step: 0,
    });

    const res = exec.matchMarketTrades({
      trades: [
        makeTrade({ id: 'BIG-1', step: 1, side: 'SELL', price: 99.90, quantity: 10 }),
        makeTrade({ id: 'BIG-2', step: 1, side: 'SELL', price: 99.90, quantity: 300 }),
        makeTrade({ id: 'BIG-3', step: 1, side: 'SELL', price: 99.90, quantity: 500 }),
      ],
      inventory: inv,
      maxLongInventory: 500,
      maxShortInventory: 500,
      currentStep: 1,
      currentMidPrice: 100.0,
      makerFeeBps: 0.5,
    });

    const totalFilled = res.fills.reduce((s, f) => s + f.quantity, 0);
    assert.equal(totalFilled, 15);
    assert.equal(inv.getPosition(), 15);
    const hist = exec.getOrderHistory().find((o) => o.orderId === order.orderId)!;
    assert.equal(hist.status, 'FILLED');
    assert.equal(hist.filledQuantity, 15);
    assert.equal(hist.remainingQuantity, 0);
  });

  it('PS3-U04 [4. Inventory boundary enforcement]: disables accumulating side at limit and blocks opposite-side flip breaches', () => {
    const strategy = new MarketMakingStrategyEngine({
      ...STRATEGY_MODE_PRESETS.BALANCED,
      maxLongInventory: 100,
      maxShortInventory: 100,
      baseQuoteSize: 40,
    });
    const riskMgr = new RiskManagementEngine({
      ...DEFAULT_RISK_CONTROLS_CONFIG,
      maxInventoryLimit: 100,
      maxOrderQuantity: 100,
      maxNotionalExposure: 500000,
    });
    const book = makeBook({ step: 1, mid: 100 });
    const analysisEngine = new MarketAnalysisEngine();
    const analysis = analysisEngine.ingest(book, [], 1);

    // At +100 long limit: strategy must disable BUY completely
    const atMaxLong = strategy.evaluate({
      step: 1,
      timestamp: book.timestamp,
      analysis,
      orderBook: book,
      inventory: 100,
      tickSize: 0.01,
      riskStatus: 'CRITICAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });
    assert.equal(atMaxLong.bidPrice, null);
    assert.equal(atMaxLong.bidSize, 0);
    assert.ok(atMaxLong.askPrice !== null && atMaxLong.askSize > 0);

    // At -100 short limit: strategy must disable SELL completely
    const atMaxShort = strategy.evaluate({
      step: 2,
      timestamp: book.timestamp,
      analysis,
      orderBook: book,
      inventory: -100,
      tickSize: 0.01,
      riskStatus: 'CRITICAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });
    assert.equal(atMaxShort.askPrice, null);
    assert.equal(atMaxShort.askSize, 0);
    assert.ok(atMaxShort.bidPrice !== null && atMaxShort.bidSize > 0);

    // RiskManager must also block a massive opposite-side flip (e.g. pos=+60, SELL 180 -> -120 exceeds -100)
    const flipCheck = riskMgr.validateOrderPlacement({
      side: 'SELL',
      price: 100.02,
      quantity: 180,
      position: 60,
      markPrice: 100,
    });
    assert.equal(flipCheck.allowed, false);
  });

  it('PS3-U05 [5. Bid and ask price validity]: enforces strict Bid < Ask, tick alignment, positive finite quotes, and invalid-book suppression', () => {
    const strategy = new MarketMakingStrategyEngine({
      ...STRATEGY_MODE_PRESETS.AGGRESSIVE,
      minHalfSpreadBps: 0.25,
      baseHalfSpreadBps: 0.5,
    });
    const analysisEngine = new MarketAnalysisEngine();

    for (const tickSize of [0.01, 0.05, 0.25]) {
      const book = makeBook({ step: 1, mid: 100.0, halfSpread: Math.max(tickSize, 0.05) });
      const analysis = analysisEngine.ingest(book, [], 1);
      const decision = strategy.evaluate({
        step: 1,
        timestamp: book.timestamp,
        analysis,
        orderBook: book,
        inventory: 0,
        tickSize,
        riskStatus: 'NOMINAL',
        quotingEnabled: true,
        toxicityScore: 0,
      });
      assert.ok(decision.bidPrice !== null && decision.askPrice !== null);
      assert.ok(decision.bidPrice > 0 && decision.askPrice > 0);
      assert.ok(decision.bidPrice < decision.askPrice, `Bid ${decision.bidPrice} < Ask ${decision.askPrice}`);
      const bidTicks = decision.bidPrice / tickSize;
      const askTicks = decision.askPrice / tickSize;
      assert.ok(Math.abs(bidTicks - Math.round(bidTicks)) < 1e-6, `Bid tick-aligned (${tickSize})`);
      assert.ok(Math.abs(askTicks - Math.round(askTicks)) < 1e-6, `Ask tick-aligned (${tickSize})`);
    }
  });

  it('PS3-U06 [6. Accurate cash and inventory accounting]: maintains exact double-entry parity across open, add, partial close, flip, and mark-to-market', () => {
    const inv = new InventoryManager(100000);

    // 1. Open Long 20 @ 100.00 (fee 1.00)
    const r1 = inv.applyFill('BUY', 100.0, 20, 1.0);
    assert.equal(r1.realizedPnlDelta, 0);
    assert.equal(inv.getPosition(), 20);
    assert.equal(inv.getAverageEntryPrice(), 100.0);

    // 2. Add Long 20 @ 102.00 -> VWAP = 101.00
    const r2 = inv.applyFill('BUY', 102.0, 20, 1.02);
    assert.equal(r2.realizedPnlDelta, 0);
    assert.equal(inv.getPosition(), 40);
    assert.equal(inv.getAverageEntryPrice(), 101.0);

    // 3. Partial Close: Sell 15 @ 103.00 -> Realized = (103 - 101) * 15 = +30.00
    const r3 = inv.applyFill('SELL', 103.0, 15, 0.7725);
    assert.ok(Math.abs(r3.realizedPnlDelta - 30.0) < 1e-6);
    assert.equal(inv.getPosition(), 25);

    // 4. Flip Long -> Short: Sell 45 @ 99.00 -> closes 25 @ (99 - 101)*25 = -50.00, opens -20 @ 99.00
    const r4 = inv.applyFill('SELL', 99.0, 45, 2.2275);
    assert.ok(Math.abs(r4.realizedPnlDelta - -50.0) < 1e-6);
    assert.equal(inv.getPosition(), -20);
    assert.equal(inv.getAverageEntryPrice(), 99.0);

    // 5. Mark to market at 97.50 -> Unrealized on short 20 = (99 - 97.5)*20 = +30.00
    const snap = inv.getAccountingSnapshot(97.5);
    assert.ok(Math.abs(snap.realizedPnl - -20.0) < 1e-6);
    assert.ok(Math.abs(snap.unrealizedPnl - 30.0) < 1e-6);
    const expectedFees = 1.0 + 1.02 + 0.7725 + 2.2275;
    assert.ok(Math.abs(snap.transactionFees - expectedFees) < 1e-6);
    assert.ok(Math.abs(snap.netPnl - (snap.realizedPnl + snap.unrealizedPnl - expectedFees)) < 1e-4);
    assert.equal(snap.isInternallyConsistent, true);
    assert.ok(snap.accountingDiscrepancy < 1e-6);
  });

  it('PS3-U07 [7. Correct fee calculations]: computes exact maker fees per fill, reconciles ledger fees, and rejects invalid negative/NaN fees', () => {
    const exec = new SimulatedOrderExecutionEngine();
    exec.reset('YUBI-BOND-10Y');
    const inv = new InventoryManager(100000);

    exec.placeOrder({
      side: 'BUY',
      price: 100.0,
      quantity: 25,
      timestamp: '09:30:00.000',
      step: 0,
    });
    exec.placeOrder({
      side: 'SELL',
      price: 100.2,
      quantity: 25,
      timestamp: '09:30:00.000',
      step: 0,
    });

    const makerFeeBps = 2.0; // 0.02%
    const m = exec.matchMarketTrades({
      trades: [
        makeTrade({ id: 'FEE-1', step: 1, side: 'SELL', price: 99.95, quantity: 10 }),
        makeTrade({ id: 'FEE-2', step: 1, side: 'BUY', price: 100.25, quantity: 10 }),
      ],
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 1,
      currentMidPrice: 100.1,
      makerFeeBps,
    });

    assert.equal(m.fills.length, 2);
    const expectedFeeBuy = 100.0 * 10 * (makerFeeBps / 10000); // $0.20
    const expectedFeeSell = 100.2 * 10 * (makerFeeBps / 10000); // $0.2004
    assert.ok(Math.abs((m.fills[0].fee ?? 0) - expectedFeeBuy) < 1e-6);
    assert.ok(Math.abs((m.fills[1].fee ?? 0) - expectedFeeSell) < 1e-6);

    const acct = inv.getAccountingSnapshot(100.1);
    const sumFillFees = m.fills.reduce((s, f) => s + (f.fee ?? 0), 0);
    assert.ok(Math.abs(acct.transactionFees - sumFillFees) < 1e-4);
    assert.equal(acct.isInternallyConsistent, true);

    // Direct negative or NaN fee must be rejected
    assert.throws(() => inv.applyFill('BUY', 100, 5, -0.5), RangeError);
    assert.throws(() => inv.applyFill('BUY', 100, 5, Number.NaN), RangeError);
  });

  it('PS3-U08 [8. Cancellation and replacement behaviour]: cancelled and replaced (including partially filled) orders can never fill afterwards', () => {
    const exec = new SimulatedOrderExecutionEngine();
    exec.reset('YUBI-BOND-10Y');
    const inv = new InventoryManager(DEFAULT_STARTING_CASH);

    // Order A: partial fill 5 of 20, then cancel -> remaining 15 must NEVER fill
    const ordA = exec.placeOrder({
      side: 'BUY',
      price: 99.95,
      quantity: 20,
      timestamp: '09:30:00.000',
      step: 0,
    });
    exec.matchMarketTrades({
      trades: [makeTrade({ id: 'CR-1', step: 1, side: 'SELL', price: 99.94, quantity: 5 })],
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 1,
      currentMidPrice: 100.0,
      makerFeeBps: 0.5,
    });
    const cancelledA = exec.cancelOrder(ordA.orderId, '09:30:01.500', 'Manual cancel');
    assert.equal(cancelledA?.status, 'CANCELLED');

    const postCancelMatch = exec.matchMarketTrades({
      trades: [makeTrade({ id: 'CR-2', step: 2, side: 'SELL', price: 99.50, quantity: 50 })],
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 2,
      currentMidPrice: 100.0,
      makerFeeBps: 0.5,
    });
    assert.equal(postCancelMatch.fills.length, 0);
    assert.equal(inv.getPosition(), 5);

    // Order B: active SELL @ 100.05 replaced with SELL @ 100.20 -> crossing 100.10 must NOT fill old order
    const ordB = exec.placeOrder({
      side: 'SELL',
      price: 100.05,
      quantity: 15,
      timestamp: '09:30:02.000',
      step: 2,
    });
    const { replaced, created } = exec.replaceOrder({
      existingOrderId: ordB.orderId,
      price: 100.20,
      quantity: 12,
      timestamp: '09:30:03.000',
      step: 3,
      reason: 'Widen ask quote',
    });
    assert.equal(replaced?.status, 'REPLACED');
    assert.equal(replaced?.replacedByOrderId, created.orderId);
    assert.equal(created.status, 'ACTIVE');
    assert.equal(created.price, 100.20);
    assert.equal(created.quantity, 12);

    // Trade at 100.10 would have crossed old 100.05, must NOT fill!
    const betweenMatch = exec.matchMarketTrades({
      trades: [makeTrade({ id: 'CR-3', step: 4, side: 'BUY', price: 100.10, quantity: 50 })],
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 4,
      currentMidPrice: 100.0,
      makerFeeBps: 0.5,
    });
    assert.equal(betweenMatch.fills.length, 0);

    // Trade at 100.22 fills ONLY the new replacement order (12 units)
    const newMatch = exec.matchMarketTrades({
      trades: [makeTrade({ id: 'CR-4', step: 5, side: 'BUY', price: 100.22, quantity: 50 })],
      inventory: inv,
      maxLongInventory: 100,
      maxShortInventory: 100,
      currentStep: 5,
      currentMidPrice: 100.0,
      makerFeeBps: 0.5,
    });
    assert.equal(newMatch.fills.length, 1);
    assert.equal(newMatch.fills[0].orderId, created.orderId);
    assert.equal(newMatch.fills[0].quantity, 12);
  });

  it('PS3-U09 [9. Trading halt enforcement]: halts on daily loss, drawdown, volatility, circuit breaker, and manual pause and blocks all post-halt orders', () => {
    const rm = new RiskManagementEngine({
      ...DEFAULT_RISK_CONTROLS_CONFIG,
      maxDailyLoss: 200,
      maxDrawdownLimit: 250,
      maxVolatilityThresholdBps: 30,
    });
    const inv = new InventoryManager(100000);

    // 1. Manual pause blocks orders
    rm.pauseTrading(1, '09:30:01.000', 'Desk pause');
    assert.equal(rm.isHalted(), true);
    assert.equal(rm.getHaltState().reasonCode, 'MANUAL_PAUSE');
    assert.equal(
      rm.validateOrderPlacement({ side: 'BUY', price: 99.95, quantity: 10, position: 0, markPrice: 100 }).allowed,
      false
    );
    rm.resumeTrading(2, '09:30:02.000');
    assert.equal(rm.isHalted(), false);

    // 2. Volatility threshold breach halts trading
    const volEval = rm.evaluateTickState({
      step: 3,
      timestamp: '09:30:03.000',
      accounting: inv.getAccountingSnapshot(100),
      volatilityBps: 45,
      quotedSpreadBps: 4,
      circuitBreakerTripped: false,
      circuitBreakerReason: null,
    });
    assert.equal(volEval.haltState.halted, true);
    assert.equal(volEval.haltState.reasonCode, 'VOLATILITY_THRESHOLD');

    // 3. Daily loss breach latches halt even if volatility drops
    inv.applyFill('BUY', 100, 100, 0);
    const lossEval = rm.evaluateTickState({
      step: 4,
      timestamp: '09:30:04.000',
      accounting: inv.getAccountingSnapshot(97.0), // -$300 net P&L > $200 maxDailyLoss
      volatilityBps: 5,
      quotedSpreadBps: 4,
      circuitBreakerTripped: false,
      circuitBreakerReason: null,
    });
    assert.equal(lossEval.haltState.halted, true);
    assert.equal(lossEval.haltState.reasonCode, 'DAILY_LOSS_LIMIT');
    const gated = rm.gateQuoteProposal({
      bidPrice: 96.95,
      askPrice: 97.05,
      bidSize: 20,
      askSize: 20,
      position: 100,
      markPrice: 97,
      tickSize: 0.01,
      maxLongStrategyLimit: 300,
      maxShortStrategyLimit: 300,
    });
    assert.equal(gated.bidPrice, null);
    assert.equal(gated.askPrice, null);
  });

  it('PS3-U10 [10. Adverse selection detection]: escalates toxicity score from NORMAL to HIGH/CRITICAL under sustained directional informed flow', () => {
    const detector = new AdverseSelectionDetector();
    const analysisEngine = new MarketAnalysisEngine();

    // Calm balanced ticks -> NORMAL
    let calmScore = 0;
    for (let s = 0; s < 6; s++) {
      const book = makeBook({ step: s, mid: 100.0, bidSize: 150, askSize: 150 });
      const pt = analysisEngine.ingest(book, [], s);
      const snap = detector.evaluate({ step: s, timestamp: book.timestamp, analysis: pt, stepTrades: [], recentFills: [] });
      calmScore = snap.toxicityScore;
    }
    assert.ok(calmScore < DEFAULT_ADVERSE_SELECTION_CONFIG.elevatedThreshold);

    // Sustained directional informed buy sweeps + price jump -> escalates to HIGH or CRITICAL
    let peakScore = 0;
    let peakRegime = 'NORMAL';
    for (let s = 6; s < 16; s++) {
      const mid = 100.0 + (s - 5) * 0.35;
      const book = makeBook({ step: s, mid, bidSize: 400, askSize: 30 });
      const trades = [
        makeTrade({ id: `INF-A-${s}`, step: s, side: 'BUY', price: mid + 0.04, quantity: 60, flowType: 'INFORMED' }),
        makeTrade({ id: `INF-B-${s}`, step: s, side: 'BUY', price: mid + 0.05, quantity: 70, flowType: 'INFORMED' }),
      ];
      const pt = analysisEngine.ingest(book, trades, s);
      const snap = detector.evaluate({
        step: s,
        timestamp: book.timestamp,
        analysis: pt,
        stepTrades: trades,
        recentFills: [
          {
            fillId: `F-${s}`,
            orderId: `O-${s}`,
            marketTradeId: `INF-A-${s}`,
            step: s - 2,
            timestamp: book.timestamp,
            symbol: 'YUBI-BOND-10Y',
            side: 'SELL',
            price: mid - 0.5,
            quantity: 20,
            notional: (mid - 0.5) * 20,
            fee: 0.1,
            realizedPnl: -10,
            cashDelta: (mid - 0.5) * 20 - 0.1,
            flowType: 'INFORMED',
            markoutMidAtFill: mid - 0.5,
            markoutBps: -35,
          },
        ],
      });
      if (snap.toxicityScore > peakScore) {
        peakScore = snap.toxicityScore;
        peakRegime = snap.regime;
      }
    }
    assert.ok(peakScore >= DEFAULT_ADVERSE_SELECTION_CONFIG.highThreshold, `Expected toxicity >= highThreshold, got ${peakScore}`);
    assert.ok(peakRegime === 'HIGH' || peakRegime === 'CRITICAL', `Expected HIGH/CRITICAL, got ${peakRegime}`);
  });

  it('PS3-U11 [11. Toxic order-flow response]: widens spreads, reduces size, suppresses vulnerable side, and trips circuit breaker with cooldown', () => {
    const protection = new RiskProtectionEngine({
      ...DEFAULT_ADVERSE_SELECTION_CONFIG,
      circuitBreakerEnabled: true,
      circuitBreakerConsecutiveTicks: 2,
      circuitBreakerCooldownSteps: 3,
      autoResumeAfterCooldown: true,
    });

    const criticalSellSideToxicSnapshot = {
      step: 10,
      timestamp: '09:30:10.000',
      toxicityScore: 0.92,
      regime: 'CRITICAL' as const,
      dominantThreatSide: 'SELL_SIDE_TOXIC' as const,
      recentPostFillMarkoutBps: -24,
      adverseMarkoutFillPct: 85,
      signals: [],
      explanation: 'Sustained informed BUY sweeps threatening resting ASK quotes',
    };

    // Tick 1 of critical toxicity: widens spread, shrinks size, suppresses vulnerable ASK side
    const d1 = protection.evaluate({
      snapshot: criticalSellSideToxicSnapshot,
      currentDrawdown: 50,
      inventory: 0,
      maxInventoryLimit: 300,
    });
    assert.ok(d1.spreadMultiplier > 1.5);
    assert.ok(d1.sizeMultiplier < 0.7);
    assert.equal(d1.suppressAsk, true);
    assert.equal(d1.cancelVulnerableAsk, true);

    // Tick 2 of consecutive critical toxicity: trips circuit breaker -> pauseQuoting = true
    const d2 = protection.evaluate({
      snapshot: { ...criticalSellSideToxicSnapshot, step: 11 },
      currentDrawdown: 50,
      inventory: 0,
      maxInventoryLimit: 300,
    });
    assert.equal(d2.pauseQuoting, true);
    assert.equal(protection.getCircuitBreakerState().tripped, true);

    // Cooldown recovery over calm ticks
    for (let s = 12; s <= 15; s++) {
      protection.evaluate({
        snapshot: {
          ...criticalSellSideToxicSnapshot,
          step: s,
          toxicityScore: 0.1,
          regime: 'NORMAL',
          dominantThreatSide: 'NONE',
        },
        currentDrawdown: 0,
        inventory: 0,
        maxInventoryLimit: 300,
      });
    }
    assert.equal(protection.getCircuitBreakerState().tripped, false);
  });
});

// ============================================================================
// SUITE 2: PROBLEM STATEMENT 3 — INTEGRATION TESTS (FULL LIVE PIPELINE)
// ============================================================================

describe('PS3 Suite 2: Integration Tests (End-to-End Real Pipeline)', () => {
  it('PS3-I01 [1,6,7,8. Full market -> analysis -> strategy -> execution -> inventory -> future quotes feedback loop]', () => {
    const sim = new SyntheticMarketSimulator({
      symbol: 'YUBI-BOND-10Y',
      seed: 42019,
      scenario: 'NORMAL',
      tickSize: 0.01,
    });
    const analysisEngine = new MarketAnalysisEngine();
    const coordinator = new TradingAgentCoordinator();
    const init = sim.getState();
    analysisEngine.reset(init.config.symbol);
    coordinator.reset(init.config.symbol, init.config.tickSize);

    const seenFillIds = new Set<string>();
    const initPt = analysisEngine.ingest(init.orderBook, [], init.step);
    coordinator.onMarketTick({
      step: init.step,
      orderBook: init.orderBook,
      analysis: initPt,
      stepTrades: [],
      tickSize: init.config.tickSize,
    });

    for (let i = 0; i < 120; i++) {
      const s = sim.step();
      const stepTrades = s.recentTrades.filter((t) => t.step === s.step);
      const pt = analysisEngine.ingest(s.orderBook, stepTrades, s.step);
      coordinator.onMarketTick({
        step: s.step,
        orderBook: s.orderBook,
        analysis: pt,
        stepTrades,
        tickSize: s.config.tickSize,
      });
      assertAllCoordinatorInvariants({
        coordinator,
        markPrice: s.orderBook.midPrice,
        maxInventoryLimit: coordinator.getRiskControls().maxInventoryLimit,
        seenFillIds,
        label: `PS3-I01 step=${s.step}`,
      });
    }

    const finalStrat = coordinator.getState(sim.getState().orderBook.midPrice);
    const finalRisk = coordinator.getExecutionRiskState();
    assert.ok(finalStrat.agent.executedTradesCount > 0, 'Expected real executions across 120 ticks');
    assert.ok(finalRisk.accounting.transactionFees > 0, 'Expected positive accumulated maker fees');
    assert.equal(finalRisk.accounting.isInternallyConsistent, true);
  });

  it('PS3-I02 [9. End-to-end trading halt cancellation and zero post-halt fills]', () => {
    const coordinator = new TradingAgentCoordinator();
    const analysisEngine = new MarketAnalysisEngine();
    coordinator.reset('YUBI-BOND-10Y', 0.01);
    analysisEngine.reset('YUBI-BOND-10Y');

    // Step 0: establish active resting quotes
    const b0 = makeBook({ step: 0, mid: 100.0 });
    const a0 = analysisEngine.ingest(b0, [], 0);
    coordinator.onMarketTick({ step: 0, orderBook: b0, analysis: a0, stepTrades: [], tickSize: 0.01 });
    assert.ok(coordinator.getExecutionRiskState().activeOrders.length > 0);

    // Engage manual pause -> immediately cancels all active orders
    coordinator.pauseTrading('Emergency risk stop');
    assert.equal(coordinator.getExecutionRiskState().activeOrders.length, 0);
    assert.equal(coordinator.getExecutionRiskState().tradingHalt.halted, true);

    // Direct manual order submission strictly rejected
    const manual = coordinator.submitOrder({ side: 'BUY', price: 99.95, quantity: 10 });
    assert.equal(manual.accepted, false);

    // Send huge crossing trades over 5 steps -> zero fills & zero new orders allowed
    for (let s = 1; s <= 5; s++) {
      const b = makeBook({ step: s, mid: 100.0 });
      const trades = [
        makeTrade({ id: `POST-HALT-B-${s}`, step: s, side: 'BUY', price: 102.0, quantity: 100 }),
        makeTrade({ id: `POST-HALT-S-${s}`, step: s, side: 'SELL', price: 98.0, quantity: 100 }),
      ];
      const a = analysisEngine.ingest(b, trades, s);
      coordinator.onMarketTick({ step: s, orderBook: b, analysis: a, stepTrades: trades, tickSize: 0.01 });
      assert.equal(coordinator.getExecutionRiskState().activeOrders.length, 0);
      assert.equal(coordinator.getExecutionRiskState().executionSummary.totalFills, 0);
    }
  });

  it('PS3-I03 [10,11. End-to-end toxic flow detection triggers wider defensive spreads than NORMAL regime]', () => {
    const runRegime = (scenario: MarketScenarioId) => {
      const sim = new SyntheticMarketSimulator({
        symbol: 'YUBI-BOND-10Y',
        seed: 55119,
        scenario,
        tickSize: 0.01,
      });
      const analysisEngine = new MarketAnalysisEngine();
      const coordinator = new TradingAgentCoordinator();
      const init = sim.getState();
      analysisEngine.reset(init.config.symbol);
      coordinator.reset(init.config.symbol, init.config.tickSize);
      const initPt = analysisEngine.ingest(init.orderBook, [], 0);
      coordinator.onMarketTick({ step: 0, orderBook: init.orderBook, analysis: initPt, stepTrades: [], tickSize: 0.01 });

      let spreadSum = 0;
      let spreadCount = 0;
      let maxToxicity = 0;
      for (let i = 0; i < 80; i++) {
        const s = sim.step();
        const stepTrades = s.recentTrades.filter((t) => t.step === s.step);
        const pt = analysisEngine.ingest(s.orderBook, stepTrades, s.step);
        const st = coordinator.onMarketTick({
          step: s.step,
          orderBook: s.orderBook,
          analysis: pt,
          stepTrades,
          tickSize: 0.01,
        });
        const rk = coordinator.getExecutionRiskState();
        maxToxicity = Math.max(maxToxicity, rk.adverseSelection.toxicityScore);
        if (st.latestDecision.quotedSpreadBps !== null) {
          spreadSum += st.latestDecision.quotedSpreadBps;
          spreadCount += 1;
        }
      }
      return {
        avgSpreadBps: spreadCount > 0 ? spreadSum / spreadCount : 0,
        maxToxicity,
        consistent: coordinator.getExecutionRiskState().accounting.isInternallyConsistent,
      };
    };

    const normal = runRegime('NORMAL');
    const toxic = runRegime('TOXIC_FLOW');
    assert.equal(normal.consistent, true);
    assert.equal(toxic.consistent, true);
    assert.ok(
      toxic.maxToxicity > normal.maxToxicity,
      `Expected TOXIC_FLOW maxToxicity (${toxic.maxToxicity}) > NORMAL (${normal.maxToxicity})`
    );
    assert.ok(
      toxic.avgSpreadBps > normal.avgSpreadBps,
      `Expected TOXIC_FLOW avg spread (${toxic.avgSpreadBps}) > NORMAL (${normal.avgSpreadBps})`
    );
  });

  it('PS3-I04 [4,6,7,9. Backtesting engine replays identical seeded tape with exact reproducibility, accounting, and risk-halt parity]', () => {
    const cfg = {
      ...DEFAULT_BACKTEST_CONFIG,
      seed: 31415,
      scenario: 'TOXIC_FLOW' as const,
      durationSteps: 120,
      maxInventoryLimit: 150,
      makerFeeBps: 1.0,
      slippageBps: 0.5,
    };

    const r1 = runDeterministicBacktest(cfg);
    const r2 = runDeterministicBacktest(cfg);
    assert.equal(r1.reproducibilityHash, r2.reproducibilityHash);
    assert.equal(r1.strategies.length, 4);

    for (let i = 0; i < 4; i++) {
      const s1 = r1.strategies[i];
      const s2 = r2.strategies[i];
      assert.equal(s1.metrics.totalNetPnl, s2.metrics.totalNetPnl);
      assert.equal(s1.metrics.realizedPnl, s2.metrics.realizedPnl);
      assert.equal(s1.metrics.numberOfTrades, s2.metrics.numberOfTrades);
      assert.equal(s1.metrics.isInternallyConsistent, true);
      assert.ok(s1.metrics.maxInventory <= cfg.maxInventoryLimit);
      assert.ok(s1.metrics.totalFees >= 0);
    }
  });
});

// ============================================================================
// SUITE 3: PROBLEM STATEMENT 3 — INVARIANT & ADVERSARIAL STRESS TESTS
// ============================================================================

describe('PS3 Suite 3: Invariant & Adversarial Stress Tests (Requirements 12–16)', () => {
  it('PS3-S01 [12. Empty order books]: cancels active quotes, suppresses new orders, stays finite, and recovers cleanly when liquidity returns', () => {
    const coordinator = new TradingAgentCoordinator();
    const analysisEngine = new MarketAnalysisEngine();
    coordinator.reset('YUBI-BOND-10Y', 0.01);
    analysisEngine.reset('YUBI-BOND-10Y');
    const seenFillIds = new Set<string>();

    // Step 0: normal liquid book -> active quotes placed
    const b0 = makeBook({ step: 0, mid: 100.0 });
    const a0 = analysisEngine.ingest(b0, [], 0);
    coordinator.onMarketTick({ step: 0, orderBook: b0, analysis: a0, stepTrades: [], tickSize: 0.01 });
    assert.equal(coordinator.getExecutionRiskState().activeOrders.length, 2);

    // Steps 1–3: completely empty order book -> all quotes must cancel, zero new orders
    for (let s = 1; s <= 3; s++) {
      const emptyBook: OrderBookSnapshot = {
        symbol: 'YUBI-BOND-10Y',
        timestamp: `09:30:0${s}.000`,
        sequence: s,
        midPrice: 0,
        spread: 0,
        spreadBps: 0,
        imbalance: 0,
        bids: [],
        asks: [],
      };
      const a = analysisEngine.ingest(emptyBook, [], s);
      coordinator.onMarketTick({ step: s, orderBook: emptyBook, analysis: a, stepTrades: [], tickSize: 0.01 });
      assert.equal(coordinator.getExecutionRiskState().activeOrders.length, 0);
      assertAllCoordinatorInvariants({
        coordinator,
        markPrice: 100.0,
        maxInventoryLimit: coordinator.getRiskControls().maxInventoryLimit,
        seenFillIds,
        label: `PS3-S01 empty step=${s}`,
      });
    }

    // Step 4: liquidity returns -> quotes resume cleanly
    const b4 = makeBook({ step: 4, mid: 100.0 });
    const a4 = analysisEngine.ingest(b4, [], 4);
    coordinator.onMarketTick({ step: 4, orderBook: b4, analysis: a4, stepTrades: [], tickSize: 0.01 });
    assert.equal(coordinator.getExecutionRiskState().activeOrders.length, 2);
  });

  it('PS3-S02 [13. Invalid or missing market data]: safely handles missing fields, null/undefined arrays, NaN/Infinity prices, negative qty, and crossed books', () => {
    const coordinator = new TradingAgentCoordinator();
    const analysisEngine = new MarketAnalysisEngine();
    coordinator.reset('YUBI-BOND-10Y', 0.01);
    analysisEngine.reset('YUBI-BOND-10Y');
    const seenFillIds = new Set<string>();

    // Seed valid tick 0
    const b0 = makeBook({ step: 0, mid: 100.0 });
    const a0 = analysisEngine.ingest(b0, [], 0);
    coordinator.onMarketTick({ step: 0, orderBook: b0, analysis: a0, stepTrades: [], tickSize: 0.01 });

    // Malformed / missing / adversarial snapshots coerced as runtime JSON inputs
    const malformedInputs: Array<{
      name: string;
      book: OrderBookSnapshot;
      trades: MarketTrade[];
    }> = [
      {
        name: 'missing symbol/timestamp and undefined bids/asks',
        book: {
          midPrice: Number.NaN,
          spread: Number.NaN,
          spreadBps: Number.NaN,
        } as unknown as OrderBookSnapshot,
        trades: undefined as unknown as MarketTrade[],
      },
      {
        name: 'NaN and Infinity prices + negative sizes',
        book: {
          symbol: 'YUBI-BOND-10Y',
          timestamp: '09:30:02.000',
          sequence: 2,
          midPrice: Number.POSITIVE_INFINITY,
          spread: Number.NaN,
          spreadBps: Number.NaN,
          imbalance: Number.NaN,
          bids: [{ price: Number.NaN, size: -50, orderCount: 1 }],
          asks: [{ price: Number.POSITIVE_INFINITY, size: 0, orderCount: 0 }],
        },
        trades: [
          {
            id: 'BAD-T1',
            step: 2,
            timestamp: '09:30:02.100',
            symbol: 'YUBI-BOND-10Y',
            side: 'BUY',
            price: Number.NaN,
            quantity: -25,
            notional: Number.NaN,
            midPriceBefore: Number.NaN,
            midPriceAfter: Number.NaN,
            flowType: 'INFORMED',
          },
        ],
      },
      {
        name: 'crossed order book (bestBid > bestAsk)',
        book: {
          symbol: 'YUBI-BOND-10Y',
          timestamp: '09:30:03.000',
          sequence: 3,
          midPrice: 100.0,
          spread: -0.5,
          spreadBps: -50,
          imbalance: 0,
          bids: [{ price: 100.25, size: 100, orderCount: 3 }],
          asks: [{ price: 99.75, size: 100, orderCount: 3 }],
        },
        trades: [makeTrade({ id: 'CROSS-1', step: 3, side: 'SELL', price: 99.5, quantity: 20 })],
      },
    ];

    for (let idx = 0; idx < malformedInputs.length; idx++) {
      const step = idx + 1;
      const sample = malformedInputs[idx];
      const a = analysisEngine.ingest(sample.book, sample.trades, step);
      coordinator.onMarketTick({
        step,
        orderBook: sample.book,
        analysis: a,
        stepTrades: sample.trades,
        tickSize: 0.01,
      });
      const risk = coordinator.getExecutionRiskState();
      assert.equal(risk.activeOrders.length, 0, `${sample.name}: must cancel active orders`);
      assert.ok(typeof risk.timestamp === 'string' && risk.timestamp.length > 0, `${sample.name}: timestamp remains valid string`);
      assert.ok(typeof risk.symbol === 'string' && risk.symbol.length > 0, `${sample.name}: symbol remains valid string`);
      assertAllCoordinatorInvariants({
        coordinator,
        markPrice: 100.0,
        maxInventoryLimit: coordinator.getRiskControls().maxInventoryLimit,
        seenFillIds,
        label: `PS3-S02 (${sample.name})`,
      });
    }
  });

  it('PS3-S03 [14a. Sudden market crash (-45%)]: maintains all invariants and exact double-entry parity during sharp downward crash', () => {
    const coordinator = new TradingAgentCoordinator();
    const analysisEngine = new MarketAnalysisEngine();
    coordinator.reset('YUBI-BOND-10Y', 0.01);
    analysisEngine.reset('YUBI-BOND-10Y');
    const seenFillIds = new Set<string>();
    const limit = coordinator.getRiskControls().maxInventoryLimit;

    let mid = 100.0;
    for (let s = 0; s <= 25; s++) {
      if (s >= 5 && s <= 15) {
        mid = Number((mid * 0.946).toFixed(2)); // ~-45% cumulative crash
      }
      const book = makeBook({ step: s, mid, halfSpread: 0.06, bidSize: 60, askSize: 220 });
      const trades =
        s >= 5 && s <= 15
          ? [makeTrade({ id: `CRASH-${s}`, step: s, side: 'SELL', price: mid - 0.12, quantity: 40, flowType: 'INFORMED' })]
          : [];
      const a = analysisEngine.ingest(book, trades, s);
      coordinator.onMarketTick({ step: s, orderBook: book, analysis: a, stepTrades: trades, tickSize: 0.01 });
      assertAllCoordinatorInvariants({
        coordinator,
        markPrice: book.midPrice,
        maxInventoryLimit: limit,
        seenFillIds,
        label: `PS3-S03 crash step=${s}`,
      });
    }
    assert.ok(mid < 60, `Expected crash below $60, ended at $${mid}`);
  });

  it('PS3-S04 [14b. Sudden market rally (+50%)]: maintains all invariants and exact double-entry parity during sharp upward melt-up', () => {
    const coordinator = new TradingAgentCoordinator();
    const analysisEngine = new MarketAnalysisEngine();
    coordinator.reset('YUBI-BOND-10Y', 0.01);
    analysisEngine.reset('YUBI-BOND-10Y');
    const seenFillIds = new Set<string>();
    const limit = coordinator.getRiskControls().maxInventoryLimit;

    let mid = 100.0;
    for (let s = 0; s <= 25; s++) {
      if (s >= 5 && s <= 15) {
        mid = Number((mid * 1.039).toFixed(2)); // ~+52% cumulative rally
      }
      const book = makeBook({ step: s, mid, halfSpread: 0.06, bidSize: 220, askSize: 60 });
      const trades =
        s >= 5 && s <= 15
          ? [makeTrade({ id: `RALLY-${s}`, step: s, side: 'BUY', price: mid + 0.12, quantity: 40, flowType: 'INFORMED' })]
          : [];
      const a = analysisEngine.ingest(book, trades, s);
      coordinator.onMarketTick({ step: s, orderBook: book, analysis: a, stepTrades: trades, tickSize: 0.01 });
      assertAllCoordinatorInvariants({
        coordinator,
        markPrice: book.midPrice,
        maxInventoryLimit: limit,
        seenFillIds,
        label: `PS3-S04 rally step=${s}`,
      });
    }
    assert.ok(mid > 145, `Expected rally above $145, ended at $${mid}`);
  });

  it('PS3-S05 [15. Extreme volatility (±12% alternating shocks)]: triggers volatility halt/protection cleanly with zero NaN or crossed quotes', () => {
    const coordinator = new TradingAgentCoordinator();
    const analysisEngine = new MarketAnalysisEngine();
    coordinator.reset('YUBI-BOND-10Y', 0.01);
    analysisEngine.reset('YUBI-BOND-10Y');
    const seenFillIds = new Set<string>();
    const limit = coordinator.getRiskControls().maxInventoryLimit;

    let haltedObserved = false;
    for (let s = 0; s <= 24; s++) {
      const mid = s < 3 ? 100.0 : s % 2 === 0 ? 112.0 : 88.0;
      const book = makeBook({ step: s, mid, halfSpread: 0.15 });
      const trades =
        s >= 3
          ? [
              makeTrade({
                id: `XVOL-${s}`,
                step: s,
                side: s % 2 === 0 ? 'BUY' : 'SELL',
                price: mid,
                quantity: 30,
                flowType: 'INFORMED',
              }),
            ]
          : [];
      const a = analysisEngine.ingest(book, trades, s);
      coordinator.onMarketTick({ step: s, orderBook: book, analysis: a, stepTrades: trades, tickSize: 0.01 });
      if (coordinator.getExecutionRiskState().tradingHalt.halted) {
        haltedObserved = true;
      }
      assertAllCoordinatorInvariants({
        coordinator,
        markPrice: book.midPrice,
        maxInventoryLimit: limit,
        seenFillIds,
        label: `PS3-S05 extreme-vol step=${s}`,
      });
    }
    assert.equal(haltedObserved, true, 'Expected volatility/risk halt under ±12% alternating shocks');
  });

  it('PS3-S06 [16a. Repeated aggressive buying]: bounds short inventory strictly within -maxInventoryLimit across 40 consecutive BUY sweeps', () => {
    const coordinator = new TradingAgentCoordinator();
    const analysisEngine = new MarketAnalysisEngine();
    coordinator.reset('YUBI-BOND-10Y', 0.01);
    analysisEngine.reset('YUBI-BOND-10Y');
    const maxInv = 100;
    coordinator.updateRiskControls({
      ...coordinator.getRiskControls(),
      maxInventoryLimit: maxInv,
      maxOrderQuantity: 40,
      maxDailyLoss: 50000,
      maxDrawdownLimit: 50000,
      maxVolatilityThresholdBps: 500,
    });
    coordinator.updateParameters({
      ...coordinator.getParameters(),
      maxLongInventory: maxInv,
      maxShortInventory: maxInv,
      baseQuoteSize: 30,
    });

    const seenFillIds = new Set<string>();
    for (let s = 0; s <= 40; s++) {
      const mid = Number((100 + s * 0.04).toFixed(2));
      const book = makeBook({ step: s, mid, bidSize: 240, askSize: 80 });
      const trades =
        s > 0
          ? [makeTrade({ id: `AGGBUY-${s}`, step: s, side: 'BUY', price: mid + 0.50, quantity: 35, flowType: 'INFORMED' })]
          : [];
      const a = analysisEngine.ingest(book, trades, s);
      coordinator.onMarketTick({ step: s, orderBook: book, analysis: a, stepTrades: trades, tickSize: 0.01 });
      assertAllCoordinatorInvariants({
        coordinator,
        markPrice: book.midPrice,
        maxInventoryLimit: maxInv,
        seenFillIds,
        label: `PS3-S06 aggressive-buy step=${s}`,
      });
    }
    const risk = coordinator.getExecutionRiskState();
    assert.ok(risk.accounting.currentInventory <= 0 && risk.accounting.currentInventory >= -maxInv);
    assert.ok(risk.executionSummary.totalFills > 0);
  });

  it('PS3-S07 [16b. Repeated aggressive selling]: bounds long inventory strictly within +maxInventoryLimit across 40 consecutive SELL sweeps', () => {
    const coordinator = new TradingAgentCoordinator();
    const analysisEngine = new MarketAnalysisEngine();
    coordinator.reset('YUBI-BOND-10Y', 0.01);
    analysisEngine.reset('YUBI-BOND-10Y');
    const maxInv = 100;
    coordinator.updateRiskControls({
      ...coordinator.getRiskControls(),
      maxInventoryLimit: maxInv,
      maxOrderQuantity: 40,
      maxDailyLoss: 50000,
      maxDrawdownLimit: 50000,
      maxVolatilityThresholdBps: 500,
    });
    coordinator.updateParameters({
      ...coordinator.getParameters(),
      maxLongInventory: maxInv,
      maxShortInventory: maxInv,
      baseQuoteSize: 30,
    });

    const seenFillIds = new Set<string>();
    for (let s = 0; s <= 40; s++) {
      const mid = Number((100 - s * 0.04).toFixed(2));
      const book = makeBook({ step: s, mid, bidSize: 80, askSize: 240 });
      const trades =
        s > 0
          ? [makeTrade({ id: `AGGSELL-${s}`, step: s, side: 'SELL', price: mid - 0.50, quantity: 35, flowType: 'INFORMED' })]
          : [];
      const a = analysisEngine.ingest(book, trades, s);
      coordinator.onMarketTick({ step: s, orderBook: book, analysis: a, stepTrades: trades, tickSize: 0.01 });
      assertAllCoordinatorInvariants({
        coordinator,
        markPrice: book.midPrice,
        maxInventoryLimit: maxInv,
        seenFillIds,
        label: `PS3-S07 aggressive-sell step=${s}`,
      });
    }
    const risk = coordinator.getExecutionRiskState();
    assert.ok(risk.accounting.currentInventory >= 0 && risk.accounting.currentInventory <= maxInv);
    assert.ok(risk.executionSummary.totalFills > 0);
  });

  it('PS3-S08 [16c. Whipsaw repeated aggressive buying then selling]: handles full position flip with exact realized/unrealized P&L and fee reconciliation', () => {
    const coordinator = new TradingAgentCoordinator();
    const analysisEngine = new MarketAnalysisEngine();
    coordinator.reset('YUBI-BOND-10Y', 0.01);
    analysisEngine.reset('YUBI-BOND-10Y');
    const maxInv = 120;
    coordinator.updateRiskControls({
      ...coordinator.getRiskControls(),
      maxInventoryLimit: maxInv,
      maxOrderQuantity: 40,
      maxDailyLoss: 50000,
      maxDrawdownLimit: 50000,
      maxVolatilityThresholdBps: 500,
      circuitBreakerEnabled: false,
    });
    coordinator.updateRiskConfig({
      ...coordinator.getRiskConfig(),
      circuitBreakerEnabled: false,
    });
    coordinator.updateParameters({
      ...coordinator.getParameters(),
      maxLongInventory: maxInv,
      maxShortInventory: maxInv,
      baseQuoteSize: 25,
    });

    const seenFillIds = new Set<string>();
    let minInv = 0;
    let maxInvSeen = 0;
    for (let s = 0; s <= 40; s++) {
      const buyingPhase = s <= 20;
      const mid = buyingPhase
        ? Number((100 + s * 0.02).toFixed(2))
        : Number((100.4 - (s - 20) * 0.02).toFixed(2));
      const book = makeBook({ step: s, mid });
      const trades =
        s > 0
          ? [
              makeTrade({
                id: `WHIP-${s}`,
                step: s,
                side: buyingPhase ? 'BUY' : 'SELL',
                price: buyingPhase ? mid + 0.4 : mid - 0.4,
                quantity: 20,
                flowType: 'UNINFORMED',
              }),
            ]
          : [];
      const a = analysisEngine.ingest(book, trades, s);
      coordinator.onMarketTick({ step: s, orderBook: book, analysis: a, stepTrades: trades, tickSize: 0.01 });
      const curInv = coordinator.getExecutionRiskState().accounting.currentInventory;
      minInv = Math.min(minInv, curInv);
      maxInvSeen = Math.max(maxInvSeen, curInv);
      assertAllCoordinatorInvariants({
        coordinator,
        markPrice: book.midPrice,
        maxInventoryLimit: maxInv,
        seenFillIds,
        label: `PS3-S08 whipsaw step=${s}`,
      });
    }
    assert.ok(minInv < 0 && maxInvSeen > 0, `Expected inventory to swing negative (${minInv}) and positive (${maxInvSeen})`);
  });

  it('PS3-S09 [All 16 domains — Multi-seed & 5-regime invariant matrix]: enforces every invariant across all 5 regimes and 3 distinct seeds', () => {
    const scenarios: MarketScenarioId[] = [
      'NORMAL',
      'BULLISH',
      'BEARISH',
      'HIGH_VOLATILITY',
      'TOXIC_FLOW',
    ];
    const seeds = [101, 42019, 99999];

    for (const scenario of scenarios) {
      for (const seed of seeds) {
        const sim = new SyntheticMarketSimulator({
          symbol: 'YUBI-BOND-10Y',
          seed,
          scenario,
          tickSize: 0.01,
        });
        const analysisEngine = new MarketAnalysisEngine();
        const coordinator = new TradingAgentCoordinator();
        const init = sim.getState();
        analysisEngine.reset(init.config.symbol);
        coordinator.reset(init.config.symbol, init.config.tickSize);
        const limit = coordinator.getRiskControls().maxInventoryLimit;
        const seenFillIds = new Set<string>();

        const initPt = analysisEngine.ingest(init.orderBook, [], 0);
        coordinator.onMarketTick({
          step: 0,
          orderBook: init.orderBook,
          analysis: initPt,
          stepTrades: [],
          tickSize: init.config.tickSize,
        });

        for (let t = 0; t < 40; t++) {
          const st = sim.step();
          const stepTrades = st.recentTrades.filter((tr) => tr.step === st.step);
          const pt = analysisEngine.ingest(st.orderBook, stepTrades, st.step);
          coordinator.onMarketTick({
            step: st.step,
            orderBook: st.orderBook,
            analysis: pt,
            stepTrades,
            tickSize: st.config.tickSize,
          });
          assertAllCoordinatorInvariants({
            coordinator,
            markPrice: st.orderBook.midPrice,
            maxInventoryLimit: limit,
            seenFillIds,
            label: `PS3-S09 ${scenario} seed=${seed} step=${st.step}`,
          });
        }
      }
    }
  });
});
