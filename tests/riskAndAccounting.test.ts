import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TradingAgentCoordinator } from '../src/engine/executionEngine.ts';
import { InventoryManager } from '../src/engine/inventoryManager.ts';
import { MarketAnalysisEngine } from '../src/engine/marketAnalysis.ts';
import { SyntheticMarketSimulator } from '../src/engine/marketSimulator.ts';
import { RiskManagementEngine } from '../src/engine/riskManager.ts';
import type { MarketScenarioId } from '../src/engine/types.ts';

describe('Phase 6: Financial Accounting & Double-Entry Consistency', () => {
  it('maintains exact cash + inventory = startingCash + netPnl across opens, adds, partial closes, flips, and fees with zero double-counting', () => {
    const inv = new InventoryManager(100000);

    const assertReconciled = (markPrice: number) => {
      const snap = inv.getAccountingSnapshot(markPrice);
      assert.equal(snap.isInternallyConsistent, true);
      assert.ok(
        snap.accountingDiscrepancy < 1e-6,
        `Expected discrepancy < 1e-6, got ${snap.accountingDiscrepancy}`
      );
      assert.ok(
        Math.abs(snap.grossPnl - (snap.realizedPnl + snap.unrealizedPnl)) < 1e-3,
        'Gross P&L must equal Realized + Unrealized'
      );
      assert.ok(
        Math.abs(snap.netPnl - (snap.grossPnl - snap.transactionFees)) < 1e-3,
        'Net P&L must deduct fees exactly once (Gross - Fees)'
      );
      return snap;
    };

    // 1. Open BUY 100 @ 100.00, fee = $1.25
    inv.applyFill('BUY', 100.0, 100, 1.25);
    let snap = assertReconciled(101.0);
    assert.equal(snap.currentInventory, 100);
    assert.equal(snap.averageEntryPrice, 100);
    assert.equal(snap.totalPurchasedQuantity, 100);
    assert.equal(snap.totalSoldQuantity, 0);
    assert.equal(snap.cashBalance, 89998.75); // 100000 - 10000 - 1.25
    assert.equal(snap.realizedPnl, 0);
    assert.equal(snap.unrealizedPnl, 100);
    assert.equal(snap.grossPnl, 100);
    assert.equal(snap.transactionFees, 1.25);
    assert.equal(snap.netPnl, 98.75);
    assert.equal(snap.inventoryExposureNotional, 10100);

    // 2. Add BUY 50 @ 103.00, fee = $0.75 -> VWAP = (10000 + 5150) / 150 = 101.00
    inv.applyFill('BUY', 103.0, 50, 0.75);
    snap = assertReconciled(102.0);
    assert.equal(snap.currentInventory, 150);
    assert.equal(snap.averageEntryPrice, 101);
    assert.equal(snap.totalPurchasedQuantity, 150);
    assert.equal(snap.transactionFees, 2.0);
    assert.equal(snap.unrealizedPnl, 150);
    assert.equal(snap.netPnl, 148);

    // 3. Partial close SELL 60 @ 104.00, fee = $1.00 -> realized gross = (104 - 101) * 60 = +180
    inv.applyFill('SELL', 104.0, 60, 1.0);
    snap = assertReconciled(104.0);
    assert.equal(snap.currentInventory, 90);
    assert.equal(snap.totalSoldQuantity, 60);
    assert.equal(snap.realizedPnl, 180); // Gross before fees (no double counting!)
    assert.equal(snap.unrealizedPnl, 270); // (104 - 101) * 90
    assert.equal(snap.grossPnl, 450);
    assert.equal(snap.transactionFees, 3.0);
    assert.equal(snap.netPnl, 447);

    // 4. Flip across zero: SELL 140 @ 102.00, fee = $1.50
    //    Closes 90 long for (102 - 101)*90 = +90 realized; opens -50 short @ 102.00
    inv.applyFill('SELL', 102.0, 140, 1.5);
    snap = assertReconciled(100.0);
    assert.equal(snap.currentInventory, -50);
    assert.equal(snap.averageEntryPrice, 102);
    assert.equal(snap.totalSoldQuantity, 200);
    assert.equal(snap.realizedPnl, 270); // 180 + 90
    assert.equal(snap.unrealizedPnl, 100); // (100 - 102) * -50
    assert.equal(snap.grossPnl, 370);
    assert.equal(snap.transactionFees, 4.5);
    assert.equal(snap.netPnl, 365.5);
    assert.equal(snap.signedExposureNotional, -5000);
    assert.equal(snap.inventoryExposureNotional, 5000);

    // 5. Close short completely: BUY 50 @ 101.00, fee = $0.50 -> realized +(102-101)*50 = +50
    inv.applyFill('BUY', 101.0, 50, 0.5);
    snap = assertReconciled(101.0);
    assert.equal(snap.currentInventory, 0);
    assert.equal(snap.realizedPnl, 320);
    assert.equal(snap.unrealizedPnl, 0);
    assert.equal(snap.transactionFees, 5.0);
    assert.equal(snap.netPnl, 315);
    assert.equal(snap.cashBalance, 100315); // Starting 100000 + 315 exact net P&L
    assert.equal(snap.totalEquity, 100315);
  });

  it('rejects non-finite/non-positive prices, invalid quantities, and negative fees', () => {
    const inv = new InventoryManager();
    assert.throws(() => inv.applyFill('BUY', Number.NaN, 10), RangeError);
    assert.throws(() => inv.applyFill('BUY', Number.POSITIVE_INFINITY, 10), RangeError);
    assert.throws(() => inv.applyFill('BUY', 0, 10), RangeError);
    assert.throws(() => inv.applyFill('BUY', -100, 10), RangeError);
    assert.throws(() => inv.applyFill('BUY', 100, 0), RangeError);
    assert.throws(() => inv.applyFill('BUY', 100, -5), RangeError);
    assert.throws(() => inv.applyFill('BUY', 100, 10.5), RangeError);
    assert.throws(() => inv.applyFill('BUY', 100, 10, -0.1), RangeError);
  });
});

describe('Phase 6: RiskManagementEngine — All 9 Controls & Pre-Trade Invariants', () => {
  it('enforces maxInventoryLimit, maxOrderQuantity, maxNotionalExposure, and maxPermittedSpreadBps', () => {
    const risk = new RiskManagementEngine({
      maxInventoryLimit: 100,
      maxOrderQuantity: 40,
      maxNotionalExposure: 8000, // At $100 mark, caps exposure at 80 units!
      maxPermittedSpreadBps: 20, // Max $0.20 spread at $100
    });

    // Rejects invalid price / qty / > maxOrderQuantity
    assert.equal(
      risk.validateOrderPlacement({ side: 'BUY', price: Number.NaN, quantity: 10, position: 0, markPrice: 100 }).allowed,
      false
    );
    assert.equal(
      risk.validateOrderPlacement({ side: 'BUY', price: -5, quantity: 10, position: 0, markPrice: 100 }).allowed,
      false
    );
    assert.equal(
      risk.validateOrderPlacement({ side: 'BUY', price: 100, quantity: 0, position: 0, markPrice: 100 }).allowed,
      false
    );
    assert.equal(
      risk.validateOrderPlacement({ side: 'BUY', price: 100, quantity: 45, position: 0, markPrice: 100 }).allowed,
      false
    );

    // At +80 position ($8,000 notional = maxNotionalExposure), BUY is rejected, SELL (reducing) is allowed
    assert.equal(
      risk.validateOrderPlacement({ side: 'BUY', price: 100, quantity: 10, position: 80, markPrice: 100 }).allowed,
      false
    );
    assert.equal(
      risk.validateOrderPlacement({ side: 'SELL', price: 100, quantity: 20, position: 80, markPrice: 100 }).allowed,
      true
    );

    // Quote gate blocks BUY at notional cap & allows SELL capped at maxOrderQuantity (40)
    const gatedAtNotional = risk.gateQuoteProposal({
      bidPrice: 99.9,
      askPrice: 100.1,
      bidSize: 60,
      askSize: 60,
      position: 80,
      markPrice: 100,
      tickSize: 0.01,
      maxLongStrategyLimit: 200,
      maxShortStrategyLimit: 200,
    });
    assert.equal(gatedAtNotional.bidPrice, null);
    assert.equal(gatedAtNotional.bidSize, 0);
    assert.equal(gatedAtNotional.askPrice, 100.1);
    assert.equal(gatedAtNotional.askSize, 40); // capped to maxOrderQuantity

    // Quote gate clamps excessively wide 80 bps spread ($0.80) down to <= 20 bps ($0.20) with Bid < Ask
    const gatedSpread = risk.gateQuoteProposal({
      bidPrice: 99.6,
      askPrice: 100.4,
      bidSize: 25,
      askSize: 25,
      position: 0,
      markPrice: 100,
      tickSize: 0.01,
      maxLongStrategyLimit: 100,
      maxShortStrategyLimit: 100,
    });
    assert.equal(gatedSpread.spreadClamped, true);
    assert.ok(gatedSpread.bidPrice !== null && gatedSpread.askPrice !== null);
    assert.ok(gatedSpread.bidPrice < gatedSpread.askPrice);
    assert.ok(
      gatedSpread.resultingSpreadBps !== null && gatedSpread.resultingSpreadBps <= 20.01,
      `Expected spread <= 20 bps, got ${gatedSpread.resultingSpreadBps}`
    );
  });

  it('triggers trading halts on daily loss, drawdown, volatility, circuit breaker, and manual pause and blocks all post-halt orders', () => {
    const inv = new InventoryManager(100000);
    const risk = new RiskManagementEngine({
      maxDailyLoss: 200,
      maxDrawdownLimit: 150,
      maxVolatilityThresholdBps: 25,
      circuitBreakerEnabled: true,
    });

    // 1. Volatility breach -> VOLATILITY_THRESHOLD halt
    let evalRes = risk.evaluateTickState({
      step: 5,
      timestamp: '09:30:05.000',
      accounting: inv.getAccountingSnapshot(100),
      volatilityBps: 30,
      quotedSpreadBps: 5,
      circuitBreakerTripped: false,
      circuitBreakerReason: null,
    });
    assert.equal(evalRes.haltState.halted, true);
    assert.equal(evalRes.haltState.reasonCode, 'VOLATILITY_THRESHOLD');
    assert.equal(
      risk.validateOrderPlacement({ side: 'BUY', price: 100, quantity: 10, position: 0, markPrice: 100 }).allowed,
      false
    );

    // Volatility normalizes -> clears
    evalRes = risk.evaluateTickState({
      step: 6,
      timestamp: '09:30:06.000',
      accounting: inv.getAccountingSnapshot(100),
      volatilityBps: 8,
      quotedSpreadBps: 5,
      circuitBreakerTripped: false,
      circuitBreakerReason: null,
    });
    assert.equal(evalRes.haltState.halted, false);

    // 2. Circuit breaker tripped -> CIRCUIT_BREAKER halt
    evalRes = risk.evaluateTickState({
      step: 7,
      timestamp: '09:30:07.000',
      accounting: inv.getAccountingSnapshot(100),
      volatilityBps: 8,
      quotedSpreadBps: 5,
      circuitBreakerTripped: true,
      circuitBreakerReason: 'Sustained toxicity',
    });
    assert.equal(evalRes.haltState.halted, true);
    assert.equal(evalRes.haltState.reasonCode, 'CIRCUIT_BREAKER');

    // 3. Drawdown limit breach: earn +200 then lose 160 -> drawdown = 160 >= 150 (netPnl still +40)
    inv.applyFill('BUY', 100, 100, 0);
    inv.markToMarket(102); // peakNetPnl = +200
    inv.markToMarket(100.4); // netPnl = +40, drawdown = 160
    evalRes = risk.evaluateTickState({
      step: 8,
      timestamp: '09:30:08.000',
      accounting: inv.getAccountingSnapshot(100.4),
      volatilityBps: 5,
      quotedSpreadBps: 5,
      circuitBreakerTripped: false,
      circuitBreakerReason: null,
    });
    assert.equal(evalRes.haltState.halted, true);
    assert.equal(evalRes.haltState.reasonCode, 'MAX_DRAWDOWN_LIMIT');

    // 4. Daily loss limit breach: mark drops to 97.50 -> netPnl = -250 -> daily loss 250 >= 200
    inv.markToMarket(97.5);
    evalRes = risk.evaluateTickState({
      step: 9,
      timestamp: '09:30:09.000',
      accounting: inv.getAccountingSnapshot(97.5),
      volatilityBps: 5,
      quotedSpreadBps: 5,
      circuitBreakerTripped: false,
      circuitBreakerReason: null,
    });
    assert.equal(evalRes.haltState.halted, true);
    assert.equal(evalRes.haltState.reasonCode, 'DAILY_LOSS_LIMIT');

    // 5. Manual pause and resume
    const freshRisk = new RiskManagementEngine();
    freshRisk.pauseTrading(10, '09:30:10.000', 'Operator stop');
    assert.equal(freshRisk.getHaltState().halted, true);
    assert.equal(freshRisk.getHaltState().reasonCode, 'MANUAL_PAUSE');
    const rej = freshRisk.validateOrderPlacement({
      side: 'BUY',
      price: 100,
      quantity: 10,
      position: 0,
      markPrice: 100,
    });
    assert.equal(rej.allowed, false);
    assert.equal(freshRisk.getHaltState().rejectedOrdersCount, 1);

    freshRisk.resumeTrading(11, '09:30:11.000');
    assert.equal(freshRisk.getHaltState().halted, false);
    assert.equal(
      freshRisk.validateOrderPlacement({
        side: 'BUY',
        price: 100,
        quantity: 10,
        position: 0,
        markPrice: 100,
      }).allowed,
      true
    );
  });
});

describe('Phase 6: Coordinator End-to-End Hard Invariant Verification', () => {
  it('guarantees zero new orders after a trading halt and strictly rejects manual submissions while halted', () => {
    const sim = new SyntheticMarketSimulator({ seed: 60601, scenario: 'NORMAL', tickSize: 0.01 });
    const analysis = new MarketAnalysisEngine();
    const coord = new TradingAgentCoordinator();

    const init = sim.getState();
    analysis.reset(init.config.symbol);
    const p0 = analysis.ingest(init.orderBook, [], init.step);
    coord.reset(init.config.symbol, init.config.tickSize);
    coord.onMarketTick({
      step: init.step,
      orderBook: init.orderBook,
      analysis: p0,
      stepTrades: [],
      tickSize: init.config.tickSize,
    });

    // Step 5 ticks normally -> orders should be created and active
    for (let i = 0; i < 5; i++) {
      const s = sim.step();
      const trades = s.recentTrades.filter((t) => t.step === s.step);
      const pt = analysis.ingest(s.orderBook, trades, s.step);
      coord.onMarketTick({ step: s.step, orderBook: s.orderBook, analysis: pt, stepTrades: trades });
    }
    const beforeHalt = coord.getExecutionRiskState();
    assert.ok(beforeHalt.executionSummary.totalOrdersCreated > 0);
    assert.ok(beforeHalt.activeOrders.length > 0);

    // Engage manual trading halt
    coord.pauseTrading('Emergency risk halt test');
    const atHalt = coord.getExecutionRiskState();
    assert.equal(atHalt.tradingHalt.halted, true);
    assert.equal(atHalt.activeOrders.length, 0);
    const createdAtHalt = atHalt.executionSummary.totalOrdersCreated;

    // Attempting manual order submission while halted MUST be rejected
    const blocked = coord.submitOrder({ side: 'BUY', price: 99.95, quantity: 10 });
    assert.equal(blocked.accepted, false);
    assert.equal(blocked.order, null);

    // Advance 15 market ticks while halted: ZERO new orders may be created
    for (let i = 0; i < 15; i++) {
      const s = sim.step();
      const trades = s.recentTrades.filter((t) => t.step === s.step);
      const pt = analysis.ingest(s.orderBook, trades, s.step);
      coord.onMarketTick({ step: s.step, orderBook: s.orderBook, analysis: pt, stepTrades: trades });
    }
    const afterHaltTicks = coord.getExecutionRiskState();
    assert.equal(afterHaltTicks.activeOrders.length, 0);
    assert.equal(afterHaltTicks.executionSummary.totalOrdersCreated, createdAtHalt);
    assert.ok(afterHaltTicks.tradingHalt.rejectedOrdersCount >= 1);

    // Resume trading and advance 1 tick -> active quotes restored
    coord.resumeTrading();
    const sNext = sim.step();
    const tradesNext = sNext.recentTrades.filter((t) => t.step === sNext.step);
    const ptNext = analysis.ingest(sNext.orderBook, tradesNext, sNext.step);
    coord.onMarketTick({
      step: sNext.step,
      orderBook: sNext.orderBook,
      analysis: ptNext,
      stepTrades: tradesNext,
    });
    const afterResume = coord.getExecutionRiskState();
    assert.equal(afterResume.tradingHalt.halted, false);
    assert.ok(afterResume.activeOrders.length > 0);
  });

  it('enforces inventory, notional, order size, halt, and double-entry accounting invariants on every tick across multiple regimes', () => {
    const scenarios: MarketScenarioId[] = ['NORMAL', 'HIGH_VOLATILITY', 'TOXIC_FLOW'];

    for (const scenario of scenarios) {
      const sim = new SyntheticMarketSimulator({ seed: 60602, scenario, tickSize: 0.01 });
      const analysis = new MarketAnalysisEngine();
      const coord = new TradingAgentCoordinator(
        { mode: 'BALANCED', maxLongInventory: 300, maxShortInventory: 300 },
        {},
        {
          maxInventoryLimit: 120,
          maxOrderQuantity: 25,
          maxNotionalExposure: 10000, // Tighter than 120 * 100 = 12000 -> tests notional cap live!
          maxDailyLoss: 500,
          maxDrawdownLimit: 400,
          maxPermittedSpreadBps: 35,
          maxVolatilityThresholdBps: 45,
          makerFeeBps: 0.5,
          circuitBreakerEnabled: true,
        }
      );

      const init = sim.getState();
      analysis.reset(init.config.symbol);
      const p0 = analysis.ingest(init.orderBook, [], init.step);
      coord.reset(init.config.symbol, init.config.tickSize);
      coord.onMarketTick({
        step: init.step,
        orderBook: init.orderBook,
        analysis: p0,
        stepTrades: [],
        tickSize: init.config.tickSize,
      });

      for (let i = 0; i < 120; i++) {
        const s = sim.step();
        const trades = s.recentTrades.filter((t) => t.step === s.step);
        const pt = analysis.ingest(s.orderBook, trades, s.step);
        coord.onMarketTick({
          step: s.step,
          orderBook: s.orderBook,
          analysis: pt,
          stepTrades: trades,
          tickSize: s.config.tickSize,
        });

        const risk = coord.getExecutionRiskState();
        const acct = risk.accounting;

        // 1. Inventory hard bound
        assert.ok(
          Math.abs(acct.currentInventory) <= 120,
          `${scenario} step ${s.step}: inventory ${acct.currentInventory} exceeded 120`
        );

        // 2. Notional exposure hard bound (allow tiny mark-price drift on already-held units only if no new risk-increasing fills occurred;
        //    specifically verify no risk-increasing order exists when notional >= cap)
        if (acct.inventoryExposureNotional >= 10000) {
          const riskySide = acct.currentInventory > 0 ? 'BUY' : 'SELL';
          assert.equal(
            risk.activeOrders.some((o) => o.side === riskySide),
            false,
            `${scenario} step ${s.step}: active ${riskySide} quote existed while at/over notional cap`
          );
        }

        // 3. Double-entry cash & P&L internal consistency
        assert.equal(
          acct.isInternallyConsistent,
          true,
          `${scenario} step ${s.step}: accounting discrepancy ${acct.accountingDiscrepancy}`
        );

        // 4. Every active order obeys maxOrderQuantity & finite positive price
        for (const o of risk.activeOrders) {
          assert.ok(Number.isFinite(o.price) && o.price > 0);
          assert.ok(o.quantity >= 1 && o.quantity <= 25);
          assert.equal(o.filledQuantity + o.remainingQuantity, o.quantity);
        }

        // 5. If halted, zero active orders
        if (risk.tradingHalt.halted) {
          assert.equal(
            risk.activeOrders.length,
            0,
            `${scenario} step ${s.step}: found active orders during trading halt (${risk.tradingHalt.reasonCode})`
          );
        }
      }
    }
  });
});
