import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SyntheticMarketSimulator } from '../src/engine/marketSimulator.ts';
import type { MarketScenarioId } from '../src/engine/types.ts';

const ALL_SCENARIOS: MarketScenarioId[] = [
  'NORMAL',
  'BULLISH',
  'BEARISH',
  'HIGH_VOLATILITY',
  'TOXIC_FLOW',
];

describe('SyntheticMarketSimulator', () => {
  it('maintains strict price validity and order-book consistency across all 5 scenarios', () => {
    for (const scenario of ALL_SCENARIOS) {
      const sim = new SyntheticMarketSimulator({
        seed: 2026,
        scenario,
        initialPrice: 100.0,
        tickSize: 0.01,
      });

      for (let i = 0; i < 150; i++) {
        const state = sim.step();
        const book = state.orderBook;

        assert.ok(Number.isFinite(state.referencePrice) && state.referencePrice > 0);
        assert.ok(book.bids.length >= 2 && book.asks.length >= 2);
        assert.ok(book.bids[0].price < book.asks[0].price, `Crossed book in ${scenario}`);
        assert.ok(book.midPrice > book.bids[0].price && book.midPrice < book.asks[0].price);
        assert.ok(book.spread > 0 && book.spreadBps > 0);
        assert.ok(book.imbalance >= -1 && book.imbalance <= 1);

        for (const trade of state.recentTrades.slice(0, 5)) {
          assert.ok(Number.isFinite(trade.price) && trade.price > 0);
          assert.ok(Number.isInteger(trade.quantity) && trade.quantity > 0);
          assert.ok(trade.notional > 0);
        }
      }

      const finalState = sim.getState();
      assert.equal(finalState.step, 150);
      assert.ok(finalState.stats.totalTrades > 0, `Expected trades in ${scenario}`);
      assert.ok(finalState.stats.totalVolume > 0, `Expected volume in ${scenario}`);
    }
  });

  it('guarantees bit-exact reproducibility across independent instances and resets', () => {
    const simA = new SyntheticMarketSimulator({ seed: 7777, scenario: 'TOXIC_FLOW' });
    const simB = new SyntheticMarketSimulator({ seed: 7777, scenario: 'TOXIC_FLOW' });

    for (let i = 0; i < 60; i++) {
      simA.step();
      simB.step();
    }

    assert.deepEqual(simA.getState(), simB.getState());

    // Reset simA with same seed and replay
    simA.reset({ seed: 7777, scenario: 'TOXIC_FLOW' });
    assert.equal(simA.getState().step, 0);
    assert.equal(simA.getState().stats.totalTrades, 0);

    for (let i = 0; i < 60; i++) {
      simA.step();
    }

    assert.deepEqual(simA.getState(), simB.getState());
  });

  it('exhibits distinct statistical dynamics for Bullish, Bearish, High Vol, and Toxic Flow', () => {
    const steps = 200;

    const runScenario = (scenario: MarketScenarioId) => {
      const sim = new SyntheticMarketSimulator({ seed: 42019, scenario });
      const mids: number[] = [sim.getState().orderBook.midPrice];
      for (let i = 0; i < steps; i++) {
        mids.push(sim.step().orderBook.midPrice);
      }
      const returns = mids.slice(1).map((p, idx) => (p - mids[idx]) / mids[idx]);
      const meanRet = returns.reduce((a, b) => a + b, 0) / returns.length;
      const variance =
        returns.reduce((acc, r) => acc + (r - meanRet) ** 2, 0) / returns.length;
      return { state: sim.getState(), stdDev: Math.sqrt(variance) };
    };

    const normal = runScenario('NORMAL');
    const bullish = runScenario('BULLISH');
    const bearish = runScenario('BEARISH');
    const highVol = runScenario('HIGH_VOLATILITY');
    const toxic = runScenario('TOXIC_FLOW');

    // Bullish should show stronger buy volume share and higher price than Bearish
    const bullishBuyShare = bullish.state.stats.buyVolume / bullish.state.stats.totalVolume;
    const bearishBuyShare = bearish.state.stats.buyVolume / bearish.state.stats.totalVolume;
    assert.ok(
      bullishBuyShare > bearishBuyShare,
      `Expected bullish buy share (${bullishBuyShare}) > bearish (${bearishBuyShare})`
    );
    assert.ok(
      bullish.state.orderBook.midPrice > bearish.state.orderBook.midPrice,
      'Expected bullish ending price > bearish ending price'
    );

    // High volatility should have noticeably higher return stdDev than Normal
    assert.ok(
      highVol.stdDev > normal.stdDev * 1.8,
      `Expected highVol stdDev (${highVol.stdDev}) > 1.8x normal (${normal.stdDev})`
    );

    // Toxic flow should produce significantly more informed trades than Normal
    assert.ok(
      toxic.state.stats.informedTradeCount > normal.state.stats.informedTradeCount,
      `Expected toxic informed trades (${toxic.state.stats.informedTradeCount}) > normal (${normal.state.stats.informedTradeCount})`
    );
  });

  it('enforces valid simulator lifecycle state transitions and configuration bounds', () => {
    const sim = new SyntheticMarketSimulator({ seed: 101 });
    assert.equal(sim.getRunState(), 'IDLE');

    // Cannot pause or resume from IDLE
    assert.equal(sim.pause(), false);
    assert.equal(sim.resume(), false);
    assert.equal(sim.getRunState(), 'IDLE');

    // IDLE -> RUNNING
    assert.equal(sim.start(), true);
    assert.equal(sim.getRunState(), 'RUNNING');
    assert.equal(sim.start(), false); // idempotent guard
    assert.equal(sim.resume(), false); // already running

    // RUNNING -> PAUSED
    assert.equal(sim.pause(), true);
    assert.equal(sim.getRunState(), 'PAUSED');
    assert.equal(sim.pause(), false);

    // PAUSED -> RUNNING
    assert.equal(sim.resume(), true);
    assert.equal(sim.getRunState(), 'RUNNING');

    // Speed & scenario updates
    sim.setSpeedMs(250);
    assert.equal(sim.getSpeedMs(), 250);
    sim.setScenario('HIGH_VOLATILITY');
    assert.equal(sim.getState().config.scenario, 'HIGH_VOLATILITY');

    // Invalid speed rejected
    assert.throws(() => sim.setSpeedMs(10), RangeError);
    assert.throws(() => sim.setSpeedMs(99999), RangeError);

    // Reset returns cleanly to IDLE and step 0
    sim.step();
    sim.step();
    assert.equal(sim.getState().step, 2);
    sim.reset();
    assert.equal(sim.getRunState(), 'IDLE');
    assert.equal(sim.getState().step, 0);
  });
});
