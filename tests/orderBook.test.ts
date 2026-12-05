import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LimitOrderBook, roundToTick } from '../src/engine/orderBook.ts';
import { DeterministicPRNG } from '../src/engine/prng.ts';

function assertOrderBookInvariants(book: LimitOrderBook, tickSize: number) {
  const snap = book.getSnapshot();
  assert.ok(snap.bids.length >= 2, 'Expected multiple bid levels');
  assert.ok(snap.asks.length >= 2, 'Expected multiple ask levels');

  // Strict bid descending order & positive finite tick-aligned prices
  for (let i = 0; i < snap.bids.length; i++) {
    const lvl = snap.bids[i];
    assert.ok(Number.isFinite(lvl.price) && lvl.price > 0);
    assert.equal(lvl.price, roundToTick(lvl.price, tickSize));
    assert.ok(Number.isInteger(lvl.size) && lvl.size > 0);
    assert.ok(Number.isInteger(lvl.orderCount) && lvl.orderCount >= 1);
    if (i > 0) {
      assert.ok(snap.bids[i - 1].price > lvl.price, 'Bids must be strictly descending');
    }
  }

  // Strict ask ascending order & positive finite tick-aligned prices
  for (let i = 0; i < snap.asks.length; i++) {
    const lvl = snap.asks[i];
    assert.ok(Number.isFinite(lvl.price) && lvl.price > 0);
    assert.equal(lvl.price, roundToTick(lvl.price, tickSize));
    assert.ok(Number.isInteger(lvl.size) && lvl.size > 0);
    assert.ok(Number.isInteger(lvl.orderCount) && lvl.orderCount >= 1);
    if (i > 0) {
      assert.ok(snap.asks[i - 1].price < lvl.price, 'Asks must be strictly ascending');
    }
  }

  // Non-crossed book invariant & exact mid/spread math
  const bestBid = snap.bids[0].price;
  const bestAsk = snap.asks[0].price;
  assert.ok(bestBid < bestAsk, `Book crossed: bestBid=${bestBid} >= bestAsk=${bestAsk}`);
  assert.equal(snap.spread, Number((bestAsk - bestBid).toFixed(4)));
  assert.equal(snap.midPrice, Number(((bestBid + bestAsk) / 2).toFixed(4)));
  assert.ok(snap.spreadBps > 0 && Number.isFinite(snap.spreadBps));
  assert.ok(snap.imbalance >= -1 && snap.imbalance <= 1);
}

describe('LimitOrderBook invariants and execution', () => {
  it('initializes multi-level book satisfying all price and ordering invariants', () => {
    const prng = new DeterministicPRNG(42);
    const book = new LimitOrderBook('YUBI-BOND-10Y', 0.01, 10);
    book.initialize(
      {
        referencePrice: 100.0,
        baseHalfSpreadTicks: 2,
        baseDepthPerLevel: 150,
        bidBias: 1.0,
      },
      prng,
      '09:30:00.000'
    );

    const snap = book.getSnapshot();
    assert.equal(snap.bids.length, 10);
    assert.equal(snap.asks.length, 10);
    assertOrderBookInvariants(book, 0.01);
  });

  it('executes market BUY order sweeping asks in strict ascending price priority', () => {
    const prng = new DeterministicPRNG(77);
    const book = new LimitOrderBook('YUBI-BOND-10Y', 0.01, 8);
    book.initialize(
      {
        referencePrice: 100.0,
        baseHalfSpreadTicks: 2,
        baseDepthPerLevel: 80,
        bidBias: 1.0,
      },
      prng,
      '09:30:00.000'
    );

    const before = book.getSnapshot();
    const l1Ask = before.asks[0];
    const l2Ask = before.asks[1];
    const sweepQty = l1Ask.size + 15;

    const fills = book.executeMarketOrder('BUY', sweepQty, '09:30:01.000');
    assert.equal(fills.length, 2);
    assert.equal(fills[0].price, l1Ask.price);
    assert.equal(fills[0].quantity, l1Ask.size);
    assert.equal(fills[1].price, l2Ask.price);
    assert.equal(fills[1].quantity, 15);

    const after = book.getSnapshot();
    assert.equal(after.asks[0].price, l2Ask.price);
    assert.equal(after.asks[0].size, l2Ask.size - 15);
    assertOrderBookInvariants(book, 0.01);
  });

  it('executes market SELL order sweeping bids in strict descending price priority', () => {
    const prng = new DeterministicPRNG(88);
    const book = new LimitOrderBook('YUBI-BOND-10Y', 0.01, 8);
    book.initialize(
      {
        referencePrice: 100.0,
        baseHalfSpreadTicks: 2,
        baseDepthPerLevel: 80,
        bidBias: 1.0,
      },
      prng,
      '09:30:00.000'
    );

    const before = book.getSnapshot();
    const l1Bid = before.bids[0];
    const l2Bid = before.bids[1];
    const sweepQty = l1Bid.size + 10;

    const fills = book.executeMarketOrder('SELL', sweepQty, '09:30:01.000');
    assert.equal(fills.length, 2);
    assert.equal(fills[0].price, l1Bid.price);
    assert.equal(fills[0].quantity, l1Bid.size);
    assert.equal(fills[1].price, l2Bid.price);
    assert.equal(fills[1].quantity, 10);

    const after = book.getSnapshot();
    assert.equal(after.bids[0].price, l2Bid.price);
    assert.equal(after.bids[0].size, l2Bid.size - 10);
    assertOrderBookInvariants(book, 0.01);
  });

  it('maintains non-crossed invariants through sharp reference price jumps', () => {
    const prng = new DeterministicPRNG(555);
    const book = new LimitOrderBook('YUBI-BOND-10Y', 0.01, 10);
    book.initialize(
      {
        referencePrice: 100.0,
        baseHalfSpreadTicks: 2,
        baseDepthPerLevel: 120,
        bidBias: 1.0,
      },
      prng,
      '09:30:00.000'
    );

    const shockPrices = [104.5, 95.25, 101.0, 88.75, 112.3, 1.5];
    for (const ref of shockPrices) {
      book.refreshLiquidity(
        {
          referencePrice: ref,
          baseHalfSpreadTicks: 3,
          baseDepthPerLevel: 120,
          bidBias: 1.0,
        },
        prng,
        '09:31:00.000'
      );
      assertOrderBookInvariants(book, 0.01);
    }
  });
});
