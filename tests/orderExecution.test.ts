import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InventoryManager } from '../src/engine/inventoryManager.ts';
import { SimulatedOrderExecutionEngine } from '../src/engine/orderExecutionEngine.ts';
import type { MarketTrade } from '../src/engine/types.ts';

function makeTrade(overrides: Partial<MarketTrade> = {}): MarketTrade {
  return {
    id: overrides.id ?? 'MKT-00001',
    step: overrides.step ?? 2,
    timestamp: overrides.timestamp ?? '09:30:02.000',
    symbol: overrides.symbol ?? 'YUBI-BOND-10Y',
    side: overrides.side ?? 'SELL',
    price: overrides.price ?? 99.95,
    quantity: overrides.quantity ?? 30,
    notional: Number(((overrides.price ?? 99.95) * (overrides.quantity ?? 30)).toFixed(2)),
    flowType: overrides.flowType ?? 'UNINFORMED',
    midPriceBefore: overrides.midPriceBefore ?? 100.0,
    midPriceAfter: overrides.midPriceAfter ?? 99.98,
  };
}

describe('Phase 5 Part A: SimulatedOrderExecutionEngine Lifecycle & Invariants', () => {
  it('supports NEW -> ACTIVE -> PARTIALLY_FILLED -> FILLED with exact inventory, cash, and VWAP updates', () => {
    const exec = new SimulatedOrderExecutionEngine();
    const inv = new InventoryManager();
    exec.reset('YUBI-BOND-10Y', 100000);

    // Create in NEW state first, verify not active yet
    const created = exec.placeOrder({
      side: 'BUY',
      price: 100.0,
      quantity: 50,
      timestamp: '09:30:01.000',
      step: 1,
      activateImmediately: false,
    });
    assert.equal(created.status, 'NEW');
    assert.equal(created.filledQuantity, 0);
    assert.equal(created.remainingQuantity, 50);
    assert.equal(exec.getActiveOrders().length, 0);

    // Activate order -> ACTIVE
    const activated = exec.activateOrder(created.orderId, '09:30:01.100');
    assert.ok(activated);
    assert.equal(activated.status, 'ACTIVE');
    assert.equal(exec.getActiveOrders().length, 1);

    // Partial fill of 20 units at step 2
    const r1 = exec.matchMarketTrades({
      trades: [makeTrade({ id: 'MKT-1', step: 2, side: 'SELL', price: 99.98, quantity: 20 })],
      inventory: inv,
      maxLongInventory: 500,
      maxShortInventory: 500,
      currentStep: 2,
      currentMidPrice: 100.0,
    });
    assert.equal(r1.fills.length, 1);
    assert.equal(r1.fills[0].quantity, 20);
    assert.equal(r1.fills[0].price, 100.0); // passive maker limit price
    assert.equal(inv.getPosition(), 20);
    assert.equal(exec.getCashBalance(), 98000); // 100000 - 20 * 100

    const partial = exec.getActiveOrders()[0];
    assert.equal(partial.status, 'PARTIALLY_FILLED');
    assert.equal(partial.filledQuantity, 20);
    assert.equal(partial.remainingQuantity, 30);

    // Incoming trade larger than remaining quantity (80 > 30) MUST NOT overfill
    const r2 = exec.matchMarketTrades({
      trades: [makeTrade({ id: 'MKT-2', step: 3, side: 'SELL', price: 99.9, quantity: 80 })],
      inventory: inv,
      maxLongInventory: 500,
      maxShortInventory: 500,
      currentStep: 3,
      currentMidPrice: 99.92,
    });
    assert.equal(r2.fills.length, 1);
    assert.equal(r2.fills[0].quantity, 30); // capped strictly to remainingQuantity
    assert.equal(inv.getPosition(), 50);
    assert.equal(exec.getCashBalance(), 95000);
    assert.equal(exec.getActiveOrders().length, 0); // FILLED removed from active book

    const histOrder = exec.getOrderHistory().find((o) => o.orderId === created.orderId);
    assert.ok(histOrder);
    assert.equal(histOrder.status, 'FILLED');
    assert.equal(histOrder.filledQuantity, 50);
    assert.equal(histOrder.remainingQuantity, 0);
    assert.equal(exec.getSummary().averageBuyPrice, 100.0);
  });

  it('prevents duplicate fill events and enforces no-lookahead matching', () => {
    const exec = new SimulatedOrderExecutionEngine();
    const inv = new InventoryManager();
    exec.reset('YUBI-BOND-10Y', 100000);

    const order = exec.placeOrder({
      side: 'SELL',
      price: 100.1,
      quantity: 40,
      timestamp: '09:30:05.000',
      step: 5,
    });

    // Trade on SAME step (step 5) MUST NOT match order placed at step 5 (no lookahead)
    const sameStep = exec.matchMarketTrades({
      trades: [makeTrade({ id: 'MKT-5', step: 5, side: 'BUY', price: 100.2, quantity: 15 })],
      inventory: inv,
      maxLongInventory: 500,
      maxShortInventory: 500,
      currentStep: 5,
      currentMidPrice: 100.15,
    });
    assert.equal(sameStep.fills.length, 0);

    // Trade on step 6 matches once
    const trade6 = makeTrade({ id: 'MKT-6', step: 6, side: 'BUY', price: 100.2, quantity: 15 });
    const first = exec.matchMarketTrades({
      trades: [trade6],
      inventory: inv,
      maxLongInventory: 500,
      maxShortInventory: 500,
      currentStep: 6,
      currentMidPrice: 100.15,
    });
    assert.equal(first.fills.length, 1);

    // Replaying exact same marketTradeId against same orderId MUST produce zero duplicate fills
    const replay = exec.matchMarketTrades({
      trades: [trade6],
      inventory: inv,
      maxLongInventory: 500,
      maxShortInventory: 500,
      currentStep: 7,
      currentMidPrice: 100.15,
    });
    assert.equal(replay.fills.length, 0);
    assert.equal(inv.getPosition(), -15);
    assert.equal(exec.getRecentFills().length, 1);
    assert.equal(exec.getActiveOrders()[0].orderId, order.orderId);
  });

  it('guarantees cancelled and replaced orders can never subsequently fill', () => {
    const exec = new SimulatedOrderExecutionEngine();
    const inv = new InventoryManager();
    exec.reset('YUBI-BOND-10Y', 100000);

    const bid1 = exec.placeOrder({
      side: 'BUY',
      price: 100.0,
      quantity: 40,
      timestamp: '09:30:01.000',
      step: 1,
    });

    // Cancel bid1
    const cancelled = exec.cancelOrder(bid1.orderId, '09:30:01.500', 'Toxic flow shield');
    assert.ok(cancelled);
    assert.equal(cancelled.status, 'CANCELLED');

    // Aggressive sell sweeping through 100.00 MUST NOT fill cancelled bid1
    const afterCancel = exec.matchMarketTrades({
      trades: [makeTrade({ id: 'MKT-10', step: 2, side: 'SELL', price: 99.5, quantity: 50 })],
      inventory: inv,
      maxLongInventory: 500,
      maxShortInventory: 500,
      currentStep: 2,
      currentMidPrice: 99.6,
    });
    assert.equal(afterCancel.fills.length, 0);
    assert.equal(inv.getPosition(), 0);

    // Place ask1 and replace it with ask2 at higher price 100.50
    const ask1 = exec.placeOrder({
      side: 'SELL',
      price: 100.05,
      quantity: 30,
      timestamp: '09:30:02.000',
      step: 2,
    });
    const { replaced, created: ask2 } = exec.replaceOrder({
      existingOrderId: ask1.orderId,
      price: 100.5,
      quantity: 25,
      timestamp: '09:30:02.500',
      step: 2,
      reason: 'Spread widened',
    });
    assert.ok(replaced);
    assert.equal(replaced.status, 'REPLACED');
    assert.equal(replaced.replacedByOrderId, ask2.orderId);

    // Market BUY at 100.20 would have crossed old ask1 (100.05) but NOT new ask2 (100.50)
    const afterReplace = exec.matchMarketTrades({
      trades: [makeTrade({ id: 'MKT-11', step: 3, side: 'BUY', price: 100.2, quantity: 30 })],
      inventory: inv,
      maxLongInventory: 500,
      maxShortInventory: 500,
      currentStep: 3,
      currentMidPrice: 100.18,
    });
    assert.equal(afterReplace.fills.length, 0);
    assert.equal(exec.getSummary().cancelledOrderCount, 1);
    assert.equal(exec.getSummary().replacedOrderCount, 1);
  });

  it('computes signed post-fill markout accurately after markoutHorizonSteps', () => {
    const exec = new SimulatedOrderExecutionEngine();
    const inv = new InventoryManager();
    exec.reset('YUBI-BOND-10Y', 100000);

    exec.placeOrder({
      side: 'BUY',
      price: 100.0,
      quantity: 20,
      timestamp: '09:30:01.000',
      step: 1,
    });

    exec.matchMarketTrades({
      trades: [makeTrade({ id: 'MKT-20', step: 2, side: 'SELL', price: 99.99, quantity: 20 })],
      inventory: inv,
      maxLongInventory: 500,
      maxShortInventory: 500,
      currentStep: 2,
      currentMidPrice: 100.0,
    });

    // Before horizon (step 4, horizon 3 -> 4 - 2 = 2 < 3): markout still null
    exec.updatePostFillMarkouts(4, 99.8, 3);
    assert.equal(exec.getRecentFills()[0].markoutBps, null);

    // At horizon (step 5, mid dropped to 99.90): BUY markout = (99.90 - 100.00)/100 * 10000 = -10 bps
    exec.updatePostFillMarkouts(5, 99.9, 3);
    assert.equal(exec.getRecentFills()[0].markoutBps, -10);
  });
});
