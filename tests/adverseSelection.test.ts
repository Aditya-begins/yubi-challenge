import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AdverseSelectionDetector,
  RiskProtectionEngine,
} from '../src/engine/adverseSelection.ts';
import { TradingAgentCoordinator } from '../src/engine/executionEngine.ts';
import { MarketAnalysisEngine } from '../src/engine/marketAnalysis.ts';
import { SyntheticMarketSimulator } from '../src/engine/marketSimulator.ts';
import type {
  MarketAnalysisPoint,
  MarketTrade,
  OrderFillEvent,
} from '../src/engine/types.ts';

function makeAnalysis(overrides: Partial<MarketAnalysisPoint> = {}): MarketAnalysisPoint {
  const mid = overrides.midPrice ?? 100;
  return {
    step: overrides.step ?? 1,
    timestamp: overrides.timestamp ?? '09:30:01.000',
    midPrice: mid,
    microPrice: overrides.microPrice ?? mid,
    fairPrice: overrides.fairPrice ?? mid,
    bestBid: mid - 0.02,
    bestAsk: mid + 0.02,
    spread: overrides.spread ?? 0.04,
    spreadBps: 4,
    orderBookImbalance: overrides.orderBookImbalance ?? 0,
    shortTermVolatility: overrides.shortTermVolatility ?? 0.0003,
    shortTermVolatilityBps: overrides.shortTermVolatilityBps ?? 3,
    priceMomentum: overrides.priceMomentum ?? 0,
    priceMomentumBps: overrides.priceMomentumBps ?? 0,
    normalizedMomentum: overrides.normalizedMomentum ?? 0,
    orderFlowImbalance: overrides.orderFlowImbalance ?? 0,
    normalizedOfi: overrides.normalizedOfi ?? 0,
    recentVolume: 100,
    recentBuyVolume: 50,
    recentSellVolume: 50,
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
      fairPrice: mid,
      deviationFromMid: 0,
      deviationFromMidBps: 0,
    },
  };
}

function makeFill(markoutBps: number, side: 'BUY' | 'SELL' = 'BUY'): OrderFillEvent {
  return {
    fillId: `FILL-${Math.abs(markoutBps)}`,
    orderId: 'ORD-00001',
    marketTradeId: 'MKT-00001',
    step: 1,
    timestamp: '09:30:01',
    symbol: 'YUBI-BOND-10Y',
    side,
    price: 100,
    quantity: 20,
    notional: 2000,
    realizedPnl: 0,
    cashDelta: side === 'BUY' ? -2000 : 2000,
    flowType: 'INFORMED',
    markoutMidAtFill: 100,
    markoutBps,
  };
}

describe('Phase 5 Parts B & C: AdverseSelectionDetector & RiskProtectionEngine', () => {
  it('classifies NORMAL, ELEVATED, HIGH, and CRITICAL regimes with clear signal explanations', () => {
    const detector = new AdverseSelectionDetector();

    // 1. Calm baseline -> NORMAL
    const calm = detector.evaluate({
      step: 1,
      timestamp: '09:30:01.000',
      analysis: makeAnalysis({ midPrice: 100, microPrice: 100, normalizedOfi: 0.05, shortTermVolatilityBps: 3 }),
      stepTrades: [],
      recentFills: [],
    });
    assert.equal(calm.regime, 'NORMAL');
    assert.equal(calm.signals.length, 6);
    assert.ok(calm.toxicityScore < 0.35);
    assert.ok(calm.explanation.includes('Normal'));

    // 2. Moderate stress -> ELEVATED
    const elevated = detector.evaluate({
      step: 2,
      timestamp: '09:30:02.000',
      analysis: makeAnalysis({
        midPrice: 100.06,
        microPrice: 100.075,
        priceMomentumBps: 11,
        normalizedOfi: 0.65,
        shortTermVolatilityBps: 9,
      }),
      stepTrades: [
        {
          id: 'M1',
          step: 2,
          timestamp: '09:30:02.000',
          symbol: 'YUBI-BOND-10Y',
          side: 'BUY',
          price: 100.08,
          quantity: 60,
          notional: 6004.8,
          flowType: 'UNINFORMED',
          midPriceBefore: 100.0,
          midPriceAfter: 100.06,
        },
      ],
      recentFills: [],
    });
    assert.ok(
      elevated.regime === 'ELEVATED' || elevated.regime === 'HIGH',
      `Expected ELEVATED/HIGH, got ${elevated.regime} (${elevated.toxicityScore})`
    );
    assert.ok(elevated.toxicityScore > calm.toxicityScore);

    // 3. Severe sell-side toxic cascade + adverse post-fill markout -> CRITICAL & BUY_SIDE_TOXIC
    const sellTrades: MarketTrade[] = Array.from({ length: 8 }, (_, idx) => ({
      id: `TOX-${idx}`,
      step: 3,
      timestamp: '09:30:03.000',
      symbol: 'YUBI-BOND-10Y',
      side: 'SELL',
      price: 99.65,
      quantity: 120,
      notional: 11958,
      flowType: 'INFORMED',
      midPriceBefore: 100.0,
      midPriceAfter: 99.65,
    }));

    const critical = detector.evaluate({
      step: 3,
      timestamp: '09:30:03.000',
      analysis: makeAnalysis({
        midPrice: 99.65,
        microPrice: 99.63,
        priceMomentumBps: -28,
        normalizedOfi: -0.96,
        shortTermVolatilityBps: 24,
      }),
      stepTrades: sellTrades,
      recentFills: [makeFill(-14, 'BUY'), makeFill(-11, 'BUY')],
    });
    assert.equal(critical.regime, 'CRITICAL');
    assert.ok(critical.toxicityScore >= 0.76);
    assert.equal(critical.dominantThreatSide, 'BUY_SIDE_TOXIC');
    assert.ok(critical.explanation.includes('CRITICAL'));
    assert.ok(critical.explanation.includes('bids'));
  });

  it('triggers spread widening, size reduction, side suppression, and circuit breaker halt + cooldown recovery', () => {
    const protection = new RiskProtectionEngine({
      circuitBreakerEnabled: true,
      circuitBreakerToxicityThreshold: 0.78,
      circuitBreakerConsecutiveTicks: 2,
      circuitBreakerCooldownSteps: 3,
      circuitBreakerMaxDrawdown: 500,
      autoResumeAfterCooldown: true,
    });

    const highSellSnapshot = {
      step: 10,
      timestamp: '09:30:10.000',
      toxicityScore: 0.65,
      regime: 'HIGH' as const,
      dominantThreatSide: 'BUY_SIDE_TOXIC' as const,
      signals: [],
      explanation: 'High sell-flow toxicity',
      recentPostFillMarkoutBps: -6,
      adverseMarkoutFillPct: 75,
    };

    const highDir = protection.evaluate({
      snapshot: highSellSnapshot,
      currentDrawdown: 50,
      inventory: 20,
      maxInventoryLimit: 400,
    });
    assert.ok(highDir.spreadMultiplier > 1.5);
    assert.ok(highDir.sizeMultiplier < 0.6);
    assert.equal(highDir.suppressBid, true);
    assert.equal(highDir.cancelVulnerableBid, true);
    assert.equal(highDir.suppressAsk, false);
    assert.equal(highDir.pauseQuoting, false);

    // Two consecutive critical ticks trip the circuit breaker
    const crit1 = protection.evaluate({
      snapshot: { ...highSellSnapshot, step: 11, toxicityScore: 0.85, regime: 'CRITICAL' },
      currentDrawdown: 100,
      inventory: 20,
      maxInventoryLimit: 400,
    });
    assert.equal(crit1.pauseQuoting, false); // tick 1 of 2

    const crit2 = protection.evaluate({
      snapshot: { ...highSellSnapshot, step: 12, toxicityScore: 0.88, regime: 'CRITICAL' },
      currentDrawdown: 120,
      inventory: 20,
      maxInventoryLimit: 400,
    });
    assert.equal(crit2.pauseQuoting, true);
    assert.equal(protection.getCircuitBreakerState().tripped, true);
    assert.equal(protection.getCircuitBreakerState().tripCount, 1);

    // Cooldown ticks (3 steps) with normalized toxicity -> auto-resume
    for (let s = 13; s <= 15; s++) {
      protection.evaluate({
        snapshot: {
          ...highSellSnapshot,
          step: s,
          toxicityScore: 0.15,
          regime: 'NORMAL',
          dominantThreatSide: 'NONE',
        },
        currentDrawdown: 80,
        inventory: 20,
        maxInventoryLimit: 400,
      });
    }
    assert.equal(protection.getCircuitBreakerState().tripped, false);
    assert.ok(protection.getProtectiveActions().some((a) => a.type === 'CIRCUIT_BREAKER_PAUSE'));
    assert.ok(protection.getProtectiveActions().some((a) => a.type === 'CIRCUIT_BREAKER_RESUME'));
    assert.ok(protection.getAlerts().length >= 2);
  });

  it('integrates end-to-end with SyntheticMarketSimulator under TOXIC_FLOW without overfills or invalid order states', () => {
    const sim = new SyntheticMarketSimulator({
      seed: 202605,
      scenario: 'TOXIC_FLOW',
      tickSize: 0.01,
    });
    const analysis = new MarketAnalysisEngine();
    const coordinator = new TradingAgentCoordinator({ mode: 'BALANCED' });

    const init = sim.getState();
    analysis.reset(init.config.symbol);
    const initPt = analysis.ingest(init.orderBook, [], init.step);
    coordinator.reset(init.config.symbol, init.config.tickSize);
    coordinator.onMarketTick({
      step: init.step,
      orderBook: init.orderBook,
      analysis: initPt,
      stepTrades: [],
      tickSize: init.config.tickSize,
    });

    for (let i = 0; i < 120; i++) {
      const next = sim.step();
      const stepTrades = next.recentTrades.filter((t) => t.step === next.step);
      const pt = analysis.ingest(next.orderBook, stepTrades, next.step);
      coordinator.onMarketTick({
        step: next.step,
        orderBook: next.orderBook,
        analysis: pt,
        stepTrades,
        tickSize: next.config.tickSize,
      });
    }

    const riskState = coordinator.getExecutionRiskState();
    assert.ok(riskState.executionSummary.totalOrdersCreated > 0);
    assert.ok(riskState.toxicityHistory.length > 50);

    // Every single order in history satisfies conservation: filled + remaining === quantity & filled <= quantity
    for (const o of riskState.orderHistory) {
      assert.equal(o.filledQuantity + o.remainingQuantity, o.quantity);
      assert.ok(o.filledQuantity <= o.quantity);
      assert.ok(o.remainingQuantity >= 0);
    }

    // All fill IDs are unique (zero duplicate fill events)
    const fillIds = new Set(riskState.recentFills.map((f) => f.fillId));
    assert.equal(fillIds.size, riskState.recentFills.length);

    // Under 120 ticks of TOXIC_FLOW, protective actions and/or alerts must genuinely activate
    assert.ok(
      riskState.protectiveActions.length > 0,
      'Expected protective actions to trigger under TOXIC_FLOW'
    );
  });
});
