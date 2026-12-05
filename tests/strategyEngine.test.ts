import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InventoryManager } from '../src/engine/inventoryManager.ts';
import {
  MarketMakingStrategyEngine,
  STRATEGY_MODE_PRESETS,
  ceilToTick,
  computeFixedSpreadBaselineQuote,
  floorToTick,
} from '../src/engine/strategyEngine.ts';
import { TradingAgentCoordinator } from '../src/engine/executionEngine.ts';
import { SyntheticMarketSimulator } from '../src/engine/marketSimulator.ts';
import { MarketAnalysisEngine } from '../src/engine/marketAnalysis.ts';
import type {
  MarketAnalysisPoint,
  MarketScenarioId,
  OrderBookSnapshot,
} from '../src/engine/types.ts';

function makeBook(mid = 100, spread = 0.04, size = 200): OrderBookSnapshot {
  const half = spread / 2;
  return {
    symbol: 'YUBI-BOND-10Y',
    timestamp: '09:30:05.000',
    sequence: 10,
    bids: [
      { price: Number((mid - half).toFixed(2)), size, orderCount: 4 },
      { price: Number((mid - half - 0.01).toFixed(2)), size, orderCount: 4 },
      { price: Number((mid - half - 0.02).toFixed(2)), size, orderCount: 4 },
    ],
    asks: [
      { price: Number((mid + half).toFixed(2)), size, orderCount: 4 },
      { price: Number((mid + half + 0.01).toFixed(2)), size, orderCount: 4 },
      { price: Number((mid + half + 0.02).toFixed(2)), size, orderCount: 4 },
    ],
    midPrice: mid,
    spread,
    spreadBps: (spread / mid) * 10000,
    imbalance: 0,
  };
}

function makeAnalysis(overrides: Partial<MarketAnalysisPoint> = {}): MarketAnalysisPoint {
  const mid = overrides.midPrice ?? 100;
  const fair = overrides.fairPrice ?? mid;
  return {
    step: overrides.step ?? 1,
    timestamp: overrides.timestamp ?? '09:30:05.000',
    midPrice: mid,
    microPrice: mid,
    fairPrice: fair,
    bestBid: mid - 0.02,
    bestAsk: mid + 0.02,
    spread: 0.04,
    spreadBps: 4,
    orderBookImbalance: overrides.orderBookImbalance ?? 0,
    shortTermVolatility: overrides.shortTermVolatility ?? 0.0004,
    shortTermVolatilityBps: overrides.shortTermVolatilityBps ?? 4,
    priceMomentum: overrides.priceMomentum ?? 0,
    priceMomentumBps: overrides.priceMomentumBps ?? 0,
    normalizedMomentum: overrides.normalizedMomentum ?? 0,
    orderFlowImbalance: overrides.orderFlowImbalance ?? 0,
    normalizedOfi: overrides.normalizedOfi ?? 0,
    recentVolume: overrides.recentVolume ?? 500,
    recentBuyVolume: 250,
    recentSellVolume: 250,
    attribution: {
      normalizedMidWeight: 0.5,
      normalizedMicroWeight: 0.5,
      baseAnchor: mid,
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
      fairPrice: fair,
      deviationFromMid: fair - mid,
      deviationFromMidBps: ((fair - mid) / mid) * 10000,
    },
  };
}

describe('Phase 4: InventoryManager Accounting', () => {
  it('computes exact VWAP cost basis, realized P&L, unrealized P&L, and position flips', () => {
    const inv = new InventoryManager();

    // Buy 100 @ 100.00
    const f1 = inv.applyFill('BUY', 100.0, 100);
    assert.equal(f1.realizedPnlDelta, 0);
    assert.equal(inv.getPosition(), 100);
    assert.equal(inv.getAverageEntryPrice(), 100.0);

    // Add 100 @ 102.00 -> VWAP 101.00, pos +200
    const f2 = inv.applyFill('BUY', 102.0, 100);
    assert.equal(f2.realizedPnlDelta, 0);
    assert.equal(inv.getPosition(), 200);
    assert.equal(inv.getAverageEntryPrice(), 101.0);

    // Mark at 103.00 -> unrealized = (103 - 101) * 200 = +400
    assert.equal(inv.getUnrealizedPnl(103.0), 400);

    // Partial sell 50 @ 103.00 -> realized = +100, remaining +150 @ 101.00
    const f3 = inv.applyFill('SELL', 103.0, 50);
    assert.equal(f3.realizedPnlDelta, 100);
    assert.equal(inv.getPosition(), 150);
    assert.equal(inv.getAverageEntryPrice(), 101.0);

    // Flip across zero: sell 200 @ 105.00 -> closes 150 for (105-101)*150 = +600, opens -50 @ 105.00
    const f4 = inv.applyFill('SELL', 105.0, 200, 0, true);
    assert.equal(f4.realizedPnlDelta, 600);
    assert.equal(inv.getPosition(), -50);
    assert.equal(inv.getAverageEntryPrice(), 105.0);
    assert.equal(inv.getRealizedPnl(), 700);
    assert.equal(inv.getInformedFillCount(), 1);

    // Mark short -50 at 104.00 -> unrealized = (104 - 105) * -50 = +50
    assert.equal(inv.getUnrealizedPnl(104.0), 50);
    assert.equal(inv.getTotalNetPnl(104.0), 750);
  });
});

describe('Phase 4: MarketMakingStrategyEngine Mathematics & Safeguards', () => {
  it('computes reservation price skew accurately for long and short inventory', () => {
    const engine = new MarketMakingStrategyEngine({
      mode: 'BALANCED',
      inventorySkewBpsPerUnit: 0.1, // 0.1 bps * 100 = $0.001 per unit
    });

    const flat = engine.evaluate({
      step: 1,
      timestamp: '09:30:01.000',
      analysis: makeAnalysis({ fairPrice: 100 }),
      orderBook: makeBook(100),
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });
    assert.equal(flat.reservationPrice, 100);

    // Long +200 units lowers reservation price by 200 * 0.001 = $0.20 -> 99.80
    engine.reset();
    const longDec = engine.evaluate({
      step: 2,
      timestamp: '09:30:02.000',
      analysis: makeAnalysis({ fairPrice: 100 }),
      orderBook: makeBook(100),
      inventory: 200,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });
    assert.ok(Math.abs(longDec.reservationPrice - 99.8) < 1e-6);

    // Short -200 units raises reservation price to 100.20
    engine.reset();
    const shortDec = engine.evaluate({
      step: 3,
      timestamp: '09:30:03.000',
      analysis: makeAnalysis({ fairPrice: 100 }),
      orderBook: makeBook(100),
      inventory: -200,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });
    assert.ok(Math.abs(shortDec.reservationPrice - 100.2) < 1e-6);
  });

  it('widens dynamic half-spread with volatility and toxicity and enforces min/max bounds', () => {
    const engine = new MarketMakingStrategyEngine({
      mode: 'BALANCED',
      baseHalfSpreadBps: 5,
      minHalfSpreadBps: 2,
      maxHalfSpreadBps: 25,
      volatilitySpreadMultiplier: 2.0,
      toxicitySpreadBps: 10,
    });

    const calm = engine.evaluate({
      step: 1,
      timestamp: '09:30:01.000',
      analysis: makeAnalysis({ fairPrice: 100, shortTermVolatility: 0.0001, shortTermVolatilityBps: 1 }),
      orderBook: makeBook(100),
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });

    engine.reset();
    const stressed = engine.evaluate({
      step: 2,
      timestamp: '09:30:02.000',
      analysis: makeAnalysis({ fairPrice: 100, shortTermVolatility: 0.0008, shortTermVolatilityBps: 8 }),
      orderBook: makeBook(100),
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0.8,
    });

    assert.ok(stressed.halfSpread > calm.halfSpread);
    assert.ok(stressed.volatilityAdjustment > calm.volatilityAdjustment);
    assert.ok(stressed.toxicityAdjustment > 0);

    // Extreme volatility & toxicity must clamp to maxHalfSpreadBps (25 bps of 100 = $0.25)
    engine.reset();
    const extreme = engine.evaluate({
      step: 3,
      timestamp: '09:30:03.000',
      analysis: makeAnalysis({ fairPrice: 100, shortTermVolatility: 0.05, shortTermVolatilityBps: 500 }),
      orderBook: makeBook(100),
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 1.0,
    });
    assert.ok(Math.abs(extreme.halfSpread - 0.25) < 1e-6);
  });

  it('rounds bid/ask to tick grid and guarantees strict Bid < Ask', () => {
    assert.equal(floorToTick(100.019, 0.01), 100.01);
    assert.equal(ceilToTick(100.011, 0.01), 100.02);
    assert.equal(floorToTick(100.04, 0.05), 100.0);
    assert.equal(ceilToTick(100.01, 0.05), 100.05);

    const engine = new MarketMakingStrategyEngine({ mode: 'AGGRESSIVE' });
    const dec = engine.evaluate({
      step: 1,
      timestamp: '09:30:01.000',
      analysis: makeAnalysis({ fairPrice: 100.003 }),
      orderBook: makeBook(100.0),
      inventory: 0,
      tickSize: 0.05,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });

    assert.ok(dec.bidPrice !== null && dec.askPrice !== null);
    assert.ok(dec.bidPrice < dec.askPrice);
    assert.ok(Math.abs(Math.round(dec.bidPrice / 0.05) * 0.05 - dec.bidPrice) < 1e-9);
    assert.ok(Math.abs(Math.round(dec.askPrice / 0.05) * 0.05 - dec.askPrice) < 1e-9);
  });

  it('strictly disables BUY at maxLongInventory and disables SELL at -maxShortInventory', () => {
    const engine = new MarketMakingStrategyEngine({
      mode: 'BALANCED',
      maxLongInventory: 200,
      maxShortInventory: 150,
    });

    const atMaxLong = engine.evaluate({
      step: 1,
      timestamp: '09:30:01.000',
      analysis: makeAnalysis({ fairPrice: 100 }),
      orderBook: makeBook(100),
      inventory: 200,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });
    assert.equal(atMaxLong.bidEnabled, false);
    assert.equal(atMaxLong.bidPrice, null);
    assert.equal(atMaxLong.bidSize, 0);
    assert.equal(atMaxLong.askEnabled, true);
    assert.ok(atMaxLong.askPrice !== null && atMaxLong.askSize > 0);
    assert.equal(atMaxLong.quoteStatus, 'ONE_SIDED_MAX_LONG');

    const atMaxShort = engine.evaluate({
      step: 2,
      timestamp: '09:30:02.000',
      analysis: makeAnalysis({ fairPrice: 100 }),
      orderBook: makeBook(100),
      inventory: -150,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });
    assert.equal(atMaxShort.askEnabled, false);
    assert.equal(atMaxShort.askPrice, null);
    assert.equal(atMaxShort.askSize, 0);
    assert.equal(atMaxShort.bidEnabled, true);
    assert.ok(atMaxShort.bidPrice !== null && atMaxShort.bidSize > 0);
    assert.equal(atMaxShort.quoteStatus, 'ONE_SIDED_MAX_SHORT');
  });

  it('scales quote sizes down under elevated volatility, risk status, and thin liquidity', () => {
    const engine = new MarketMakingStrategyEngine({
      mode: 'BALANCED',
      baseQuoteSize: 50,
    });

    const nominal = engine.evaluate({
      step: 1,
      timestamp: '09:30:01.000',
      analysis: makeAnalysis({ fairPrice: 100, shortTermVolatilityBps: 2 }),
      orderBook: makeBook(100, 0.04, 500),
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });

    engine.reset();
    const stressed = engine.evaluate({
      step: 2,
      timestamp: '09:30:02.000',
      analysis: makeAnalysis({ fairPrice: 100, shortTermVolatilityBps: 25 }),
      orderBook: makeBook(100, 0.04, 500),
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'CRITICAL',
      quotingEnabled: true,
      toxicityScore: 0.5,
    });

    assert.ok(stressed.bidSize < nominal.bidSize);
    assert.ok(stressed.askSize < nominal.askSize);
    assert.ok(stressed.sizingFactors.riskFactor < nominal.sizingFactors.riskFactor);
    assert.ok(stressed.sizingFactors.volatilityFactor < nominal.sizingFactors.volatilityFactor);

    // Thin liquidity caps quote size
    engine.reset();
    const thinBook = engine.evaluate({
      step: 3,
      timestamp: '09:30:03.000',
      analysis: makeAnalysis({ fairPrice: 100, shortTermVolatilityBps: 1 }),
      orderBook: makeBook(100, 0.04, 10), // top-3 = 30 -> 35% cap = 10
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0,
    });
    assert.ok(thinBook.bidSize <= 10);
    assert.ok(thinBook.askSize <= 10);
  });

  it('avoids unnecessary quote cancellations via refresh hysteresis', () => {
    const engine = new MarketMakingStrategyEngine({
      mode: 'CONSERVATIVE',
      quoteRefreshThresholdTicks: 2, // 0.02 threshold
    });

    const d1 = engine.evaluate({
      step: 1,
      timestamp: '09:30:01.000',
      analysis: makeAnalysis({ fairPrice: 100.0 }),
      orderBook: makeBook(100.0),
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0.1,
    });
    assert.equal(d1.refreshed, true);

    // Tiny $0.003 fair-price wobble should NOT trigger refresh
    const d2 = engine.evaluate({
      step: 2,
      timestamp: '09:30:02.000',
      analysis: makeAnalysis({ fairPrice: 100.003 }),
      orderBook: makeBook(100.0),
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0.1,
    });
    assert.equal(d2.refreshed, false);
    assert.equal(d2.bidPrice, d1.bidPrice);
    assert.equal(d2.askPrice, d1.askPrice);
    assert.equal(engine.getRefreshStats().quoteRefreshSkips, 1);

    // Material $0.05 move MUST trigger refresh
    const d3 = engine.evaluate({
      step: 3,
      timestamp: '09:30:03.000',
      analysis: makeAnalysis({ fairPrice: 100.05 }),
      orderBook: makeBook(100.05),
      inventory: 0,
      tickSize: 0.01,
      riskStatus: 'NOMINAL',
      quotingEnabled: true,
      toxicityScore: 0.1,
    });
    assert.equal(d3.refreshed, true);
    assert.equal(engine.getRefreshStats().quoteRefreshes, 2);
  });

  it('maintains ordered spread & risk hierarchy across Conservative, Balanced, Aggressive presets', () => {
    const cons = STRATEGY_MODE_PRESETS.CONSERVATIVE.parameters;
    const bal = STRATEGY_MODE_PRESETS.BALANCED.parameters;
    const agg = STRATEGY_MODE_PRESETS.AGGRESSIVE.parameters;

    assert.ok(cons.baseHalfSpreadBps > bal.baseHalfSpreadBps);
    assert.ok(bal.baseHalfSpreadBps > agg.baseHalfSpreadBps);
    assert.ok(cons.inventorySkewBpsPerUnit > bal.inventorySkewBpsPerUnit);
    assert.ok(bal.inventorySkewBpsPerUnit > agg.inventorySkewBpsPerUnit);
    assert.ok(cons.maxLongInventory < bal.maxLongInventory);
    assert.ok(bal.maxLongInventory < agg.maxLongInventory);

    // Baseline quote helper respects limits
    const baseAtMax = computeFixedSpreadBaselineQuote({
      midPrice: 100,
      tickSize: 0.01,
      fixedHalfSpreadBps: 4.5,
      quoteSize: 40,
      inventory: 400,
      maxLongInventory: 400,
      maxShortInventory: 400,
      quotingEnabled: true,
    });
    assert.equal(baseAtMax.bidPrice, null);
    assert.equal(baseAtMax.bidSize, 0);
    assert.ok(baseAtMax.askPrice !== null && baseAtMax.askSize === 40);
  });
});

describe('Phase 4: End-to-End Multi-Scenario Invariant Verification', () => {
  it('enforces hard inventory bounds, finite pricing, and parallel baseline execution across all 5 scenarios', () => {
    const scenarios: MarketScenarioId[] = [
      'NORMAL',
      'BULLISH',
      'BEARISH',
      'HIGH_VOLATILITY',
      'TOXIC_FLOW',
    ];

    for (const scenario of scenarios) {
      const sim = new SyntheticMarketSimulator({
        seed: 202604,
        scenario,
        tickSize: 0.01,
      });
      const analysis = new MarketAnalysisEngine();
      const coordinator = new TradingAgentCoordinator({
        mode: 'BALANCED',
        maxLongInventory: 200,
        maxShortInventory: 200,
      });

      const init = sim.getState();
      analysis.reset(init.config.symbol);
      const initPoint = analysis.ingest(init.orderBook, [], init.step);
      coordinator.reset(init.config.symbol, init.config.tickSize);
      coordinator.onMarketTick({
        step: init.step,
        orderBook: init.orderBook,
        analysis: initPoint,
        stepTrades: [],
        tickSize: init.config.tickSize,
      });

      for (let i = 0; i < 150; i++) {
        const nextMarket = sim.step();
        const stepTrades = nextMarket.recentTrades.filter((t) => t.step === nextMarket.step);
        const pt = analysis.ingest(nextMarket.orderBook, stepTrades, nextMarket.step);
        const state = coordinator.onMarketTick({
          step: nextMarket.step,
          orderBook: nextMarket.orderBook,
          analysis: pt,
          stepTrades,
          tickSize: nextMarket.config.tickSize,
        });

        // Hard inventory limits NEVER breached
        assert.ok(
          state.agent.position <= 200 && state.agent.position >= -200,
          `Agent inventory breached in ${scenario}: ${state.agent.position}`
        );
        assert.ok(
          state.baseline.position <= 200 && state.baseline.position >= -200,
          `Baseline inventory breached in ${scenario}: ${state.baseline.position}`
        );

        // Quotes strictly non-crossed when both active
        if (state.latestDecision.bidPrice !== null && state.latestDecision.askPrice !== null) {
          assert.ok(
            state.latestDecision.bidPrice < state.latestDecision.askPrice,
            `Crossed quote in ${scenario}`
          );
        }

        // All numeric metrics finite
        assert.ok(Number.isFinite(state.agent.totalNetPnl));
        assert.ok(Number.isFinite(state.baseline.totalNetPnl));
        assert.ok(Number.isFinite(state.latestDecision.reservationPrice));
      }

      const finalState = coordinator.getState();
      assert.ok(finalState.comparisonSeries.length > 50);
      assert.ok(
        finalState.agent.executedTradesCount > 0 || finalState.baseline.executedTradesCount > 0,
        `Expected fills in ${scenario}`
      );
    }
  });
});
