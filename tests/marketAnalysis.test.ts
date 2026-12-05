import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MARKET_ANALYSIS_CONFIG,
  MarketAnalysisEngine,
  computeMicroPrice,
  computeMidPrice,
  computeOrderBookImbalance,
  computePriceMomentum,
  computeShortTermVolatility,
} from '../src/engine/marketAnalysis.ts';
import { FairPriceEstimator } from '../src/engine/fairPriceEstimator.ts';
import { SyntheticMarketSimulator } from '../src/engine/marketSimulator.ts';
import type { MarketAnalysisPoint, OrderBookSnapshot } from '../src/engine/types.ts';

function assertPointIsFiniteAndValid(pt: MarketAnalysisPoint) {
  const numericFields: Array<[string, number]> = [
    ['midPrice', pt.midPrice],
    ['microPrice', pt.microPrice],
    ['fairPrice', pt.fairPrice],
    ['bestBid', pt.bestBid],
    ['bestAsk', pt.bestAsk],
    ['spread', pt.spread],
    ['spreadBps', pt.spreadBps],
    ['orderBookImbalance', pt.orderBookImbalance],
    ['shortTermVolatility', pt.shortTermVolatility],
    ['shortTermVolatilityBps', pt.shortTermVolatilityBps],
    ['priceMomentum', pt.priceMomentum],
    ['priceMomentumBps', pt.priceMomentumBps],
    ['normalizedMomentum', pt.normalizedMomentum],
    ['orderFlowImbalance', pt.orderFlowImbalance],
    ['normalizedOfi', pt.normalizedOfi],
    ['recentVolume', pt.recentVolume],
    ['recentBuyVolume', pt.recentBuyVolume],
    ['recentSellVolume', pt.recentSellVolume],
    ['attribution.baseAnchor', pt.attribution.baseAnchor],
    ['attribution.totalAdjustment', pt.attribution.totalAdjustment],
    ['attribution.fairPrice', pt.attribution.fairPrice],
    ['attribution.deviationFromMidBps', pt.attribution.deviationFromMidBps],
  ];

  for (const [name, val] of numericFields) {
    assert.ok(Number.isFinite(val), `${name} must be finite, got ${val}`);
  }

  assert.ok(pt.midPrice >= 0);
  assert.ok(pt.microPrice >= 0);
  assert.ok(pt.fairPrice >= 0);
  assert.ok(pt.spread >= 0);
  assert.ok(pt.orderBookImbalance >= -1 && pt.orderBookImbalance <= 1);
  assert.ok(pt.shortTermVolatility >= 0);
  assert.ok(pt.normalizedMomentum >= -1 && pt.normalizedMomentum <= 1);
  assert.ok(pt.normalizedOfi >= -1 && pt.normalizedOfi <= 1);
  assert.ok(pt.recentVolume >= 0);
}

function makeBook(overrides: Partial<OrderBookSnapshot> = {}): OrderBookSnapshot {
  return {
    symbol: 'TEST',
    timestamp: '09:30:00.000',
    sequence: 1,
    bids: [{ price: 99.9, size: 100, orderCount: 3 }],
    asks: [{ price: 100.1, size: 100, orderCount: 3 }],
    midPrice: 100.0,
    spread: 0.2,
    spreadBps: 20,
    imbalance: 0,
    ...overrides,
  };
}

describe('Market Analysis Engine — Core Formulas & Normalization', () => {
  it('computes exact mid-price, order-book imbalance, and liquidity-weighted microprice', () => {
    assert.equal(computeMidPrice(99.9, 100.1), 100.0);

    // Bid heavier than ask -> positive OBI and microprice skewed toward ask
    const obi = computeOrderBookImbalance(
      [
        { price: 99.9, size: 300, orderCount: 5 },
        { price: 99.8, size: 100, orderCount: 2 },
      ],
      [
        { price: 100.1, size: 100, orderCount: 2 },
        { price: 100.2, size: 100, orderCount: 2 },
      ],
      2
    );
    // (400 - 200) / (400 + 200) = 1/3
    assert.ok(Math.abs(obi - 1 / 3) < 1e-12);

    // Microprice = (100.1 * 300 + 99.9 * 100) / 400 = 100.05
    const micro = computeMicroPrice(99.9, 100.1, 300, 100);
    assert.ok(Math.abs(micro - 100.05) < 1e-12);
    assert.ok(micro > 100.0 && micro < 100.1);
  });

  it('computes volatility and normalized momentum cleanly across trending and flat series', () => {
    // Flat series -> zero volatility, zero momentum
    assert.equal(computeShortTermVolatility([100, 100, 100, 100], 10), 0);
    const flatMom = computePriceMomentum([100, 100, 100], 5, 0, 0.001);
    assert.equal(flatMom.raw, 0);
    assert.equal(flatMom.normalized, 0);

    // Steadily rising series -> positive raw and positive bounded normalized momentum
    const rising = [100, 100.2, 100.5, 100.9, 101.2, 101.7];
    const vol = computeShortTermVolatility(rising, 10);
    assert.ok(vol > 0 && Number.isFinite(vol));
    const upMom = computePriceMomentum(rising, 5, vol, 0.0005);
    assert.ok(upMom.raw > 0);
    assert.ok(upMom.normalized > 0 && upMom.normalized <= 1);

    // Steadily falling series -> negative normalized momentum in [-1, 0)
    const falling = [101.7, 101.2, 100.9, 100.5, 100.2, 100];
    const downMom = computePriceMomentum(falling, 5, vol, 0.0005);
    assert.ok(downMom.raw < 0);
    assert.ok(downMom.normalized < 0 && downMom.normalized >= -1);
  });

  it('applies configurable weights and enforces fair-price adjustment clamp', () => {
    const estimator = new FairPriceEstimator({
      ...DEFAULT_MARKET_ANALYSIS_CONFIG,
      midPriceWeight: 0.25,
      microPriceWeight: 0.75,
      imbalanceAlpha: 1.5,
      momentumBeta: 1.5,
      ofiGamma: 1.5,
      maxFairAdjustmentHalfSpreads: 1.0,
    });

    // Mid=100, Micro=100.04, halfSpread=0.10, all signals=+1 => unclamped=4.5*0.10=0.45, clamped to 1.0*0.10=0.10
    const attr = estimator.estimate({
      midPrice: 100.0,
      microPrice: 100.04,
      bestBid: 99.9,
      bestAsk: 100.1,
      normalizedImbalance: 1.0,
      normalizedMomentum: 1.0,
      normalizedOfi: 1.0,
    });

    assert.equal(attr.normalizedMidWeight, 0.25);
    assert.equal(attr.normalizedMicroWeight, 0.75);
    assert.ok(Math.abs(attr.baseAnchor - 100.03) < 1e-6);
    assert.equal(attr.wasClamped, true);
    assert.ok(Math.abs(attr.totalAdjustment - 0.1) < 1e-6);
    assert.ok(Math.abs(attr.fairPrice - 100.13) < 1e-6);

    // Zero anchor weights safely fall back to 0.5 / 0.5
    estimator.updateConfig({
      ...DEFAULT_MARKET_ANALYSIS_CONFIG,
      midPriceWeight: 0,
      microPriceWeight: 0,
    });
    const zeroWeightAttr = estimator.estimate({
      midPrice: 100,
      microPrice: 100.04,
      bestBid: 99.9,
      bestAsk: 100.1,
      normalizedImbalance: 0,
      normalizedMomentum: 0,
      normalizedOfi: 0,
    });
    assert.equal(zeroWeightAttr.normalizedMidWeight, 0.5);
    assert.equal(zeroWeightAttr.normalizedMicroWeight, 0.5);
    assert.ok(Math.abs(zeroWeightAttr.baseAnchor - 100.02) < 1e-6);
  });
});

describe('Market Analysis Engine — Edge Cases & Extreme Market Stress', () => {
  it('handles zero quantities without NaN or divide-by-zero', () => {
    const engine = new MarketAnalysisEngine();
    const zeroQtyBook = makeBook({
      bids: [{ price: 99.9, size: 0, orderCount: 0 }],
      asks: [{ price: 100.1, size: 0, orderCount: 0 }],
    });

    const pt = engine.ingest(zeroQtyBook, [], 1);
    assertPointIsFiniteAndValid(pt);
    assert.equal(pt.orderBookImbalance, 0);
    assert.equal(pt.midPrice, 100.0);
    assert.equal(pt.microPrice, 100.0);
  });

  it('handles completely empty and one-sided order books safely', () => {
    const engine = new MarketAnalysisEngine();

    // Missing observations before any ingest
    const initial = engine.getState().latest;
    assertPointIsFiniteAndValid(initial);
    assert.equal(initial.midPrice, 0);

    // Completely empty book
    const emptyPt = engine.ingest(makeBook({ bids: [], asks: [] }), [], 1);
    assertPointIsFiniteAndValid(emptyPt);
    assert.equal(emptyPt.orderBookImbalance, 0);

    // Bid-only book
    const bidOnly = engine.ingest(
      makeBook({ bids: [{ price: 101.25, size: 50, orderCount: 1 }], asks: [] }),
      [],
      2
    );
    assertPointIsFiniteAndValid(bidOnly);
    assert.equal(bidOnly.midPrice, 101.25);
    assert.equal(bidOnly.microPrice, 101.25);

    // Ask-only book
    const askOnly = engine.ingest(
      makeBook({ bids: [], asks: [{ price: 102.5, size: 75, orderCount: 2 }] }),
      [],
      3
    );
    assertPointIsFiniteAndValid(askOnly);
    assert.equal(askOnly.midPrice, 102.5);
    assert.equal(askOnly.microPrice, 102.5);
  });

  it('handles unusual price magnitudes, zero spreads, and corrupted NaN/negative inputs', () => {
    const engine = new MarketAnalysisEngine();

    // Ultra-small price
    const microPricePt = engine.ingest(
      makeBook({
        bids: [{ price: 0.0001, size: 500, orderCount: 2 }],
        asks: [{ price: 0.00012, size: 300, orderCount: 2 }],
      }),
      [],
      1
    );
    assertPointIsFiniteAndValid(microPricePt);
    assert.ok(microPricePt.fairPrice > 0);

    // Ultra-large price
    const megaPricePt = engine.ingest(
      makeBook({
        bids: [{ price: 999999.5, size: 10, orderCount: 1 }],
        asks: [{ price: 1000000.5, size: 20, orderCount: 1 }],
      }),
      [],
      2
    );
    assertPointIsFiniteAndValid(megaPricePt);
    assert.ok(megaPricePt.fairPrice > 999000);

    // Zero spread (bid === ask)
    const zeroSpreadPt = engine.ingest(
      makeBook({
        bids: [{ price: 50.0, size: 100, orderCount: 2 }],
        asks: [{ price: 50.0, size: 25, orderCount: 1 }],
      }),
      [],
      3
    );
    assertPointIsFiniteAndValid(zeroSpreadPt);
    assert.equal(zeroSpreadPt.spread, 0);
    assert.equal(zeroSpreadPt.fairPrice, 50.0);

    // Corrupted NaN / Infinity / negative entries filtered out cleanly
    const corruptedPt = engine.ingest(
      makeBook({
        bids: [
          { price: Number.NaN, size: 100, orderCount: 1 },
          { price: -5, size: 50, orderCount: 1 },
          { price: 50.1, size: 40, orderCount: 1 },
        ],
        asks: [
          { price: Number.POSITIVE_INFINITY, size: 20, orderCount: 1 },
          { price: 50.3, size: -10, orderCount: 1 },
          { price: 50.4, size: 60, orderCount: 1 },
        ],
      }),
      [],
      4
    );
    assertPointIsFiniteAndValid(corruptedPt);
    assert.equal(corruptedPt.bestBid, 50.1);
    assert.equal(corruptedPt.bestAsk, 50.4);
  });

  it('remains finite, bounded, and recomputable across rapidly changing markets', () => {
    for (const scenario of ['HIGH_VOLATILITY', 'TOXIC_FLOW'] as const) {
      const sim = new SyntheticMarketSimulator({ seed: 9102, scenario });
      const engine = new MarketAnalysisEngine();
      const init = sim.getState();
      engine.reset(init.config.symbol);
      engine.ingest(init.orderBook, [], 0);

      for (let i = 0; i < 150; i++) {
        const next = sim.step();
        const stepTrades = next.recentTrades.filter((t) => t.step === next.step);
        const pt = engine.ingest(next.orderBook, stepTrades, next.step);
        assertPointIsFiniteAndValid(pt);
        assert.ok(pt.fairPrice > 0);
      }

      const beforeUpdate = engine.getState();
      assert.ok(beforeUpdate.latest.shortTermVolatility > 0);
      assert.ok(beforeUpdate.latest.recentVolume > 0);

      // Dynamically update estimator weights and verify deterministic recomputation
      const afterUpdate = engine.updateConfig({
        ...DEFAULT_MARKET_ANALYSIS_CONFIG,
        midPriceWeight: 0.9,
        microPriceWeight: 0.1,
        imbalanceAlpha: 0.0,
        momentumBeta: 0.0,
        ofiGamma: 0.0,
      });
      assert.equal(afterUpdate.history.length, beforeUpdate.history.length);
      for (const pt of afterUpdate.history) {
        assertPointIsFiniteAndValid(pt);
        assert.equal(pt.attribution.totalAdjustment, 0);
      }
    }
  });
});
