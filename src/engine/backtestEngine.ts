/**
 * Deterministic Multi-Strategy Backtesting Engine (Module 10 & 11 — Phase 7).
 *
 * Replays an identical seeded synthetic market event tape (generated once from
 * SyntheticMarketSimulator + MarketAnalysisEngine) through 4 distinct market-making
 * strategies using the exact same live execution, inventory, risk, and adverse-selection
 * modules:
 *
 *  1. Fixed Spread Baseline
 *  2. Inventory-Aware Market Maker
 *  3. Dynamic Spread Market Maker
 *  4. Full Adverse-Selection-Aware Market Maker
 *
 * Guarantees:
 *  - 100% deterministic reproducibility (same seed + config -> bit-identical results & hash).
 *  - Strict separation of Realized P&L vs. Unrealized Mark-to-Market P&L.
 *  - Double-entry cash & inventory reconciliation verified for every strategy.
 *  - Zero hardcoded or fabricated results: all metrics and curves are computed strictly
 *    from actual simulated fills and tick-by-tick mark-to-market states.
 */

import {
  AdverseSelectionDetector,
  DEFAULT_ADVERSE_SELECTION_CONFIG,
  RiskProtectionEngine,
} from './adverseSelection.ts';
import { InventoryManager } from './inventoryManager.ts';
import { MarketAnalysisEngine } from './marketAnalysis.ts';
import { SyntheticMarketSimulator } from './marketSimulator.ts';
import { SimulatedOrderExecutionEngine } from './orderExecutionEngine.ts';
import { DEFAULT_RISK_CONTROLS_CONFIG, RiskManagementEngine } from './riskManager.ts';
import {
  MarketMakingStrategyEngine,
  STRATEGY_MODE_PRESETS,
  computeFixedSpreadBaselineQuote,
} from './strategyEngine.ts';
import type {
  BacktestConfig,
  BacktestMarketSummary,
  BacktestRunResult,
  BacktestStrategyId,
  BacktestStrategyMetrics,
  BacktestStrategyResult,
  BacktestStrategySeriesPoint,
  MarketAnalysisPoint,
  MarketTrade,
  OrderBookSnapshot,
  OrderFillEvent,
} from './types.ts';

export const DEFAULT_BACKTEST_CONFIG: BacktestConfig = {
  symbol: 'YUBI-BOND-10Y',
  initialCapital: 100000,
  startingInventory: 0,
  durationSteps: 250,
  seed: 42019,
  scenario: 'TOXIC_FLOW',
  selectedStrategy: 'ADVERSE_SELECTION_AWARE',
  strategyMode: 'BALANCED',
  baseHalfSpreadBps: 1.5,
  maxInventoryLimit: 300,
  makerFeeBps: 0.5,
  slippageBps: 0.25,
  tickSize: 0.01,
  initialPrice: 100,
};

export interface BacktestStrategyDescriptor {
  id: BacktestStrategyId;
  name: string;
  shortName: string;
  description: string;
  color: string;
}

export const BACKTEST_STRATEGY_CATALOG: BacktestStrategyDescriptor[] = [
  {
    id: 'FIXED_SPREAD_BASELINE',
    name: 'Fixed Spread Baseline',
    shortName: 'Fixed Spread',
    description:
      'Symmetric fixed half-spread around mid-price with fixed quote size, zero inventory skew, and no volatility or toxicity defense.',
    color: '#F59E0B',
  },
  {
    id: 'INVENTORY_AWARE',
    name: 'Inventory-Aware Market Maker',
    shortName: 'Inventory-Aware',
    description:
      'Fair-price anchor with reservation-price inventory skew and inventory-tapered sizing, using a static spread without volatility or toxicity widening.',
    color: '#38BDF8',
  },
  {
    id: 'DYNAMIC_SPREAD',
    name: 'Dynamic Spread Market Maker',
    shortName: 'Dynamic Spread',
    description:
      'Fair-price anchor, inventory reservation skew, and volatility-adaptive spread scaling without adverse-selection side suppression or circuit breaker.',
    color: '#A78BFA',
  },
  {
    id: 'ADVERSE_SELECTION_AWARE',
    name: 'Full Adverse-Selection-Aware Market Maker',
    shortName: 'Full Adversarial MM',
    description:
      'Complete YubiMM architecture combining fair-price estimation, inventory skew, dynamic volatility/toxicity spreads, 6-signal adverse-selection shield, vulnerable quote cancellation, and circuit breaker.',
    color: '#10B981',
  },
];

export interface RecordedMarketTick {
  step: number;
  timestamp: string;
  orderBook: OrderBookSnapshot;
  analysis: MarketAnalysisPoint;
  stepTrades: MarketTrade[];
  referencePrice: number;
  marketToxicityScore: number;
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

/**
 * Generates one deterministic market event sequence (steps 0..durationSteps)
 * that is replayed identically across all 4 competing strategies.
 */
export function generateMarketTape(config: BacktestConfig): {
  tape: RecordedMarketTick[];
  marketSummary: BacktestMarketSummary;
} {
  const sim = new SyntheticMarketSimulator({
    symbol: config.symbol,
    seed: config.seed,
    scenario: config.scenario,
    initialPrice: config.initialPrice,
    tickSize: config.tickSize,
    speedMs: 500,
    depthLevels: 10,
  });
  const analysisEngine = new MarketAnalysisEngine();
  const marketDetector = new AdverseSelectionDetector();

  const init = sim.getState();
  analysisEngine.reset(init.config.symbol);
  marketDetector.reset();

  const tape: RecordedMarketTick[] = [];
  const initAnalysis = analysisEngine.ingest(init.orderBook, [], init.step);
  const initTox = marketDetector.evaluate({
    step: init.step,
    timestamp: init.timestamp,
    analysis: initAnalysis,
    stepTrades: [],
    recentFills: [],
  });

  tape.push({
    step: init.step,
    timestamp: init.timestamp,
    orderBook: init.orderBook,
    analysis: initAnalysis,
    stepTrades: [],
    referencePrice: init.referencePrice,
    marketToxicityScore: initTox.toxicityScore,
  });

  let spreadSumBps = init.orderBook.spreadBps;
  let volSumBps = initAnalysis.shortTermVolatilityBps;
  let peakToxicity = initTox.toxicityScore;

  for (let s = 1; s <= config.durationSteps; s++) {
    const state = sim.step();
    const stepTrades = state.recentTrades.filter((t) => t.step === state.step);
    const analysis = analysisEngine.ingest(state.orderBook, stepTrades, state.step);
    const toxSnap = marketDetector.evaluate({
      step: state.step,
      timestamp: state.timestamp,
      analysis,
      stepTrades,
      recentFills: [],
    });

    spreadSumBps += state.orderBook.spreadBps;
    volSumBps += analysis.shortTermVolatilityBps;
    peakToxicity = Math.max(peakToxicity, toxSnap.toxicityScore);

    tape.push({
      step: state.step,
      timestamp: state.timestamp,
      orderBook: state.orderBook,
      analysis,
      stepTrades,
      referencePrice: state.referencePrice,
      marketToxicityScore: toxSnap.toxicityScore,
    });
  }

  const finalSim = sim.getState();
  const count = Math.max(1, tape.length);
  const startPrice = tape[0].orderBook.midPrice;
  const endPrice = tape[tape.length - 1].orderBook.midPrice;

  const marketSummary: BacktestMarketSummary = {
    symbol: config.symbol,
    scenario: config.scenario,
    seed: config.seed,
    durationSteps: config.durationSteps,
    startPrice: Number(startPrice.toFixed(4)),
    endPrice: Number(endPrice.toFixed(4)),
    priceChangePct:
      startPrice > 0 ? Number((((endPrice - startPrice) / startPrice) * 100).toFixed(3)) : 0,
    highPrice: Number(finalSim.stats.highPrice.toFixed(4)),
    lowPrice: Number(finalSim.stats.lowPrice.toFixed(4)),
    totalMarketTrades: finalSim.stats.totalTrades,
    totalMarketVolume: finalSim.stats.totalVolume,
    informedMarketTrades: finalSim.stats.informedTradeCount,
    informedFlowPct:
      finalSim.stats.totalTrades > 0
        ? Number(((finalSim.stats.informedTradeCount / finalSim.stats.totalTrades) * 100).toFixed(1))
        : 0,
    avgMarketSpreadBps: Number((spreadSumBps / count).toFixed(2)),
    avgVolatilityBps: Number((volSumBps / count).toFixed(2)),
    peakToxicityScore: Number(peakToxicity.toFixed(3)),
  };

  return { tape, marketSummary };
}

function replayStrategyOnTape(
  descriptor: BacktestStrategyDescriptor,
  config: BacktestConfig,
  tape: RecordedMarketTick[]
): BacktestStrategyResult {
  const preset = STRATEGY_MODE_PRESETS[config.strategyMode].parameters;
  const maxInv = config.maxInventoryLimit;
  const baseHalf = config.baseHalfSpreadBps;
  const minHalf = Math.min(preset.minHalfSpreadBps, baseHalf);
  const maxHalf = Math.max(preset.maxHalfSpreadBps, baseHalf * 3, 25);

  const strategyParams = {
    ...preset,
    baseHalfSpreadBps: baseHalf,
    minHalfSpreadBps: minHalf,
    maxHalfSpreadBps: maxHalf,
    maxLongInventory: maxInv,
    maxShortInventory: maxInv,
    inventorySkewBpsPerUnit:
      descriptor.id === 'FIXED_SPREAD_BASELINE' ? 0 : preset.inventorySkewBpsPerUnit,
    volatilitySpreadMultiplier:
      descriptor.id === 'FIXED_SPREAD_BASELINE' || descriptor.id === 'INVENTORY_AWARE'
        ? 0
        : preset.volatilitySpreadMultiplier,
    toxicitySpreadBps:
      descriptor.id === 'ADVERSE_SELECTION_AWARE' ? preset.toxicitySpreadBps : 0,
    fixedBaselineHalfSpreadBps: baseHalf,
    fixedBaselineQuoteSize: preset.baseQuoteSize,
  };

  const strategyEngine = new MarketMakingStrategyEngine(strategyParams);
  const inventory = new InventoryManager(config.initialCapital);
  const execution = new SimulatedOrderExecutionEngine();
  const adverseDetector = new AdverseSelectionDetector();
  const riskProtection = new RiskProtectionEngine({
    ...DEFAULT_ADVERSE_SELECTION_CONFIG,
    circuitBreakerEnabled: descriptor.id === 'ADVERSE_SELECTION_AWARE',
    circuitBreakerMaxDrawdown: Math.max(500, config.initialCapital * 0.03),
  });
  const riskManager = new RiskManagementEngine({
    ...DEFAULT_RISK_CONTROLS_CONFIG,
    maxInventoryLimit: maxInv,
    maxOrderQuantity: Math.max(preset.baseQuoteSize, Math.min(maxInv, 200)),
    maxNotionalExposure: Math.max(
      config.initialCapital * 2,
      maxInv * config.initialPrice * 1.5
    ),
    maxDailyLoss: Math.max(config.initialCapital * 0.25, 25000),
    maxDrawdownLimit: Math.max(config.initialCapital * 0.25, 25000),
    maxPermittedSpreadBps: 120,
    maxVolatilityThresholdBps: 150,
    makerFeeBps: config.makerFeeBps,
    circuitBreakerEnabled: descriptor.id === 'ADVERSE_SELECTION_AWARE',
  });

  execution.reset(config.symbol, config.initialCapital);
  inventory.reset(config.initialCapital);
  const initialMark = tape[0]?.orderBook.midPrice ?? config.initialPrice;
  if (config.startingInventory !== 0) {
    const clampedStart = Math.max(-maxInv, Math.min(maxInv, config.startingInventory));
    inventory.seedInitialInventory(clampedStart, initialMark);
  }

  const allFills: OrderFillEvent[] = [];
  const series: BacktestStrategySeriesPoint[] = [];
  const stepReturns: number[] = [];

  let prevEquity = config.initialCapital;
  let grossSpreadCapture = 0;
  let spreadCaptureBpsWeightedSum = 0;
  let totalSlippageCost = 0;
  let totalQuotedVolume = 0;
  let invSum = 0;
  let absInvSum = 0;
  let quotedSpreadSum = 0;
  let quotedSpreadSamples = 0;
  let haltedSteps = 0;
  let adverseFillsCumulative = 0;

  // Win/Loss tracking strictly on closing fills (realizedPnl !== 0)
  let closingTradeCount = 0;
  let winningTrades = 0;
  let losingTrades = 0;
  let grossWinSum = 0;
  let grossLossSum = 0;

  const markoutHorizon = adverseDetector.getConfig().markoutHorizonSteps;
  const slipFactor = config.slippageBps > 0 ? config.slippageBps * 1e-4 : 0;
  let prevHalted = false;
  let nextMarkoutIdx = 0;

  for (const tick of tape) {
    const { step, timestamp, orderBook, analysis, stepTrades } = tick;
    const markPrice = analysis.midPrice > 0 ? analysis.midPrice : orderBook.midPrice;

    // 1. Match incoming market trades against resting orders from prior steps
    let stepFillCount = 0;
    let stepFillVol = 0;

    if (step > 0 && stepTrades.length > 0 && !prevHalted) {
      const matchRes = execution.matchMarketTrades({
        trades: stepTrades,
        inventory,
        maxLongInventory: maxInv,
        maxShortInventory: maxInv,
        currentStep: step,
        currentMidPrice: markPrice,
        makerFeeBps: config.makerFeeBps,
        slippageBps: config.slippageBps,
        isHalted: prevHalted,
      });

      for (const fill of matchRes.fills) {
        allFills.push(fill);
        stepFillCount += 1;
        stepFillVol += fill.quantity;
        if (fill.flowType === 'INFORMED') {
          adverseFillsCumulative += 1;
        }

        // Recover pre-slippage limit quote price to separate gross spread capture from slippage cost
        const preSlipPrice =
          slipFactor > 0
            ? fill.side === 'BUY'
              ? fill.price / (1 + slipFactor)
              : fill.price / (1 - slipFactor)
            : fill.price;
        const fillSlippageCost = Math.abs(fill.price - preSlipPrice) * fill.quantity;
        totalSlippageCost += fillSlippageCost;

        const fillSpreadCapture =
          fill.side === 'BUY'
            ? (fill.markoutMidAtFill - preSlipPrice) * fill.quantity
            : (preSlipPrice - fill.markoutMidAtFill) * fill.quantity;
        grossSpreadCapture += fillSpreadCapture;

        if (fill.markoutMidAtFill > 0) {
          const capBps =
            ((fill.side === 'BUY'
              ? fill.markoutMidAtFill - preSlipPrice
              : preSlipPrice - fill.markoutMidAtFill) /
              fill.markoutMidAtFill) *
            10000;
          spreadCaptureBpsWeightedSum += capBps * fill.quantity;
        }

        if (fill.realizedPnl !== 0) {
          closingTradeCount += 1;
          if (fill.realizedPnl > 0) {
            winningTrades += 1;
            grossWinSum += fill.realizedPnl;
          } else {
            losingTrades += 1;
            grossLossSum += Math.abs(fill.realizedPnl);
          }
        }
      }
    }

    // 2. Update post-fill markout bps for matured fills using O(1) amortized cursor
    execution.updatePostFillMarkouts(step, markPrice, markoutHorizon);
    while (nextMarkoutIdx < allFills.length) {
      const fill = allFills[nextMarkoutIdx];
      if (step - fill.step < markoutHorizon) {
        break;
      }
      if (fill.markoutBps === null && markPrice > 0) {
        const dir = fill.side === 'BUY' ? 1 : -1;
        fill.markoutBps = Number((((markPrice - fill.price) * dir) / fill.price * 10000).toFixed(2));
      }
      nextMarkoutIdx += 1;
    }

    // 3. Mark-to-market & Adverse Selection / Protection Evaluation
    const mtm = inventory.markToMarket(markPrice);
    const inv = inventory.getPosition();

    const adverseSnap = adverseDetector.evaluate({
      step,
      timestamp,
      analysis,
      stepTrades,
      recentFills: execution.getRecentFills(),
    });

    const useFullShield = descriptor.id === 'ADVERSE_SELECTION_AWARE';
    const directive = useFullShield
      ? riskProtection.evaluate({
          snapshot: adverseSnap,
          currentDrawdown: mtm.drawdown,
          inventory: inv,
          maxInventoryLimit: maxInv,
        })
      : undefined;

    const isHalted = Boolean(directive?.pauseQuoting);
    prevHalted = isHalted;
    if (isHalted) {
      haltedSteps += 1;
      execution.cancelActiveBySide('ALL', timestamp, 'Circuit breaker halt');
    } else if (directive) {
      if (directive.cancelVulnerableBid) {
        execution.cancelActiveBySide('BUY', timestamp, 'Vulnerable BID cancelled');
      }
      if (directive.cancelVulnerableAsk) {
        execution.cancelActiveBySide('SELL', timestamp, 'Vulnerable ASK cancelled');
      }
    }

    // 4. Generate target bid/ask quotes for this strategy
    let targetBidPrice: number | null = null;
    let targetAskPrice: number | null = null;
    let targetBidSize = 0;
    let targetAskSize = 0;
    let quotedSpreadBps = 0;
    let mustSync = false;

    if (descriptor.id === 'FIXED_SPREAD_BASELINE') {
      const q = computeFixedSpreadBaselineQuote({
        midPrice: analysis.midPrice,
        tickSize: config.tickSize,
        fixedHalfSpreadBps: baseHalf,
        quoteSize: preset.baseQuoteSize,
        inventory: inv,
        maxLongInventory: maxInv,
        maxShortInventory: maxInv,
        quotingEnabled: true,
      });
      targetBidPrice = q.bidPrice;
      targetAskPrice = q.askPrice;
      targetBidSize = q.bidSize;
      targetAskSize = q.askSize;
      quotedSpreadBps = q.spreadBps ?? 0;
      mustSync = true;
    } else {
      const riskLevel = isHalted
        ? 'HALTED'
        : useFullShield && adverseSnap.regime === 'CRITICAL'
          ? 'CRITICAL'
          : useFullShield && (adverseSnap.regime === 'HIGH' || adverseSnap.regime === 'ELEVATED')
            ? 'ELEVATED'
            : Math.abs(inv) / Math.max(1, maxInv) >= 0.85
              ? 'CRITICAL'
              : 'NOMINAL';

      const decision = strategyEngine.evaluate({
        step,
        timestamp,
        analysis,
        orderBook,
        inventory: inv,
        tickSize: config.tickSize,
        riskStatus: riskLevel,
        quotingEnabled: !isHalted,
        toxicityScore: useFullShield ? adverseSnap.toxicityScore : 0,
        protection: directive,
      });

      const gated = riskManager.gateQuoteProposal({
        bidPrice: decision.bidPrice,
        askPrice: decision.askPrice,
        bidSize: decision.bidSize,
        askSize: decision.askSize,
        position: inv,
        markPrice,
        tickSize: config.tickSize,
        maxLongStrategyLimit: maxInv,
        maxShortStrategyLimit: maxInv,
      });

      targetBidPrice = gated.bidPrice;
      targetAskPrice = gated.askPrice;
      targetBidSize = gated.bidSize;
      targetAskSize = gated.askSize;
      quotedSpreadBps = gated.resultingSpreadBps ?? 0;
      mustSync =
        decision.refreshed ||
        isHalted ||
        Boolean(directive?.suppressBid) ||
        Boolean(directive?.suppressAsk) ||
        gated.spreadClamped;
    }

    // Synchronize resting simulated orders
    const activeOrders = execution.getActiveOrders();
    const hasBid = activeOrders.some((o) => o.side === 'BUY');
    const hasAsk = activeOrders.some((o) => o.side === 'SELL');

    const prevOrdersCreated = execution.getSummary().totalOrdersCreated;

    if (
      mustSync ||
      (targetBidPrice !== null && !hasBid) ||
      (targetBidPrice === null && hasBid)
    ) {
      execution.syncSideQuote({
        side: 'BUY',
        price: targetBidPrice,
        quantity: targetBidSize,
        timestamp,
        step,
        reason: isHalted ? 'Halt' : 'Backtest quote sync',
        isHalted,
      });
    }
    if (
      mustSync ||
      (targetAskPrice !== null && !hasAsk) ||
      (targetAskPrice === null && hasAsk)
    ) {
      execution.syncSideQuote({
        side: 'SELL',
        price: targetAskPrice,
        quantity: targetAskSize,
        timestamp,
        step,
        reason: isHalted ? 'Halt' : 'Backtest quote sync',
        isHalted,
      });
    }

    // Track newly quoted volume whenever a new order is placed/replaced
    const nextOrdersCreated = execution.getSummary().totalOrdersCreated;
    if (nextOrdersCreated > prevOrdersCreated) {
      const newlyCreated = execution
        .getOrderHistory()
        .slice(0, nextOrdersCreated - prevOrdersCreated);
      for (const ord of newlyCreated) {
        totalQuotedVolume += ord.quantity;
      }
    }

    if (quotedSpreadBps > 0) {
      quotedSpreadSum += quotedSpreadBps;
      quotedSpreadSamples += 1;
    }

    // 5. Record tick-level series & equity step return
    const acct = inventory.getAccountingSnapshot(markPrice);
    invSum += acct.currentInventory;
    absInvSum += Math.abs(acct.currentInventory);

    if (step > 0 && prevEquity > 0) {
      stepReturns.push((acct.totalEquity - prevEquity) / prevEquity);
    }
    prevEquity = acct.totalEquity;

    series.push({
      step,
      timestamp: timestamp.slice(0, 8),
      equity: Number(acct.totalEquity.toFixed(2)),
      netPnl: Number(acct.netPnl.toFixed(2)),
      realizedPnl: Number(acct.realizedPnl.toFixed(2)),
      unrealizedPnl: Number(acct.unrealizedPnl.toFixed(2)),
      inventory: acct.currentInventory,
      drawdown: Number(acct.currentDrawdown.toFixed(2)),
      quotedSpreadBps: Number(quotedSpreadBps.toFixed(2)),
      stepTrades: stepFillCount,
      cumulativeTrades: allFills.length,
      stepVolume: stepFillVol,
      toxicityScore: Number(adverseSnap.toxicityScore.toFixed(3)),
      adverseFillsCumulative,
    });
  }

  // Final accounting & statistical aggregation
  const finalMark = tape[tape.length - 1]?.orderBook.midPrice ?? config.initialPrice;
  const finalAcct = inventory.getAccountingSnapshot(finalMark);
  const execSummary = execution.getSummary();
  const totalTicks = Math.max(1, tape.length);

  // Matured markout stats
  const maturedMarkouts = allFills
    .map((f) => f.markoutBps)
    .filter((v): v is number => v !== null);
  const averagePostFillMarkoutBps =
    maturedMarkouts.length > 0
      ? Number(
          (maturedMarkouts.reduce((a, b) => a + b, 0) / maturedMarkouts.length).toFixed(2)
        )
      : null;
  const adverseMarkoutPct =
    maturedMarkouts.length > 0
      ? Number(
          (
            (maturedMarkouts.filter((m) => m < 0).length / maturedMarkouts.length) *
            100
          ).toFixed(1)
        )
      : null;

  const informedFillCount = inventory.getInformedFillCount();
  const numberOfTrades = allFills.length;
  const totalTradedVolume = inventory.getTotalFilledVolume();
  const totalOrdersCreated = execSummary.totalOrdersCreated;

  const fillRatePct =
    totalOrdersCreated > 0
      ? Number(((numberOfTrades / totalOrdersCreated) * 100).toFixed(1))
      : 0;
  const volumeFillRatePct =
    totalQuotedVolume > 0
      ? Number(((totalTradedVolume / totalQuotedVolume) * 100).toFixed(1))
      : 0;

  // Risk-adjusted metrics: only compute when statistically valid
  const nonZeroReturns = stepReturns.filter((r) => Math.abs(r) > 1e-12);
  let sharpePerStep: number | null = null;
  let sortinoPerStep: number | null = null;
  let riskAdjustedNote = '';

  if (stepReturns.length < 20 || nonZeroReturns.length < 10) {
    riskAdjustedNote = `Insufficient active return observations (${nonZeroReturns.length} active steps < 10 minimum); Sharpe/Sortino withheld.`;
  } else {
    const meanR = stepReturns.reduce((a, b) => a + b, 0) / stepReturns.length;
    const variance =
      stepReturns.reduce((acc, r) => acc + (r - meanR) ** 2, 0) / (stepReturns.length - 1);
    const stdR = Math.sqrt(variance);

    if (stdR > 1e-10) {
      sharpePerStep = Number((meanR / stdR).toFixed(4));
    }

    const downsideSq = stepReturns.filter((r) => r < 0).map((r) => r * r);
    if (downsideSq.length >= 3) {
      const downsideDev = Math.sqrt(
        downsideSq.reduce((a, b) => a + b, 0) / stepReturns.length
      );
      if (downsideDev > 1e-10) {
        sortinoPerStep = Number((meanR / downsideDev).toFixed(4));
      }
    }

    riskAdjustedNote = `Per-step ratios over ${stepReturns.length} ticks (${nonZeroReturns.length} active return ticks); unannualized synthetic tick scale.`;
  }

  const calmarRatio =
    finalAcct.maxDrawdown > 0.01
      ? Number((finalAcct.netPnl / finalAcct.maxDrawdown).toFixed(3))
      : null;

  const winRatePct =
    closingTradeCount > 0
      ? Number(((winningTrades / closingTradeCount) * 100).toFixed(1))
      : null;
  const avgWin = winningTrades > 0 ? Number((grossWinSum / winningTrades).toFixed(2)) : 0;
  const avgLoss = losingTrades > 0 ? Number((grossLossSum / losingTrades).toFixed(2)) : 0;
  const profitFactor =
    closingTradeCount === 0
      ? null
      : grossLossSum > 1e-9
        ? Number((grossWinSum / grossLossSum).toFixed(2))
        : grossWinSum > 0
          ? 99.99
          : null;

  const transactionCosts = Number((finalAcct.transactionFees + totalSlippageCost).toFixed(4));
  const avgSpreadCaptureBps =
    totalTradedVolume > 0
      ? Number((spreadCaptureBpsWeightedSum / totalTradedVolume).toFixed(2))
      : 0;

  const metrics: BacktestStrategyMetrics = {
    totalNetPnl: Number(finalAcct.netPnl.toFixed(2)),
    realizedPnl: Number(finalAcct.realizedPnl.toFixed(2)),
    unrealizedPnl: Number(finalAcct.unrealizedPnl.toFixed(2)),
    grossSpreadCapture: Number(grossSpreadCapture.toFixed(2)),
    avgSpreadCaptureBps,
    transactionCosts: Number(transactionCosts.toFixed(2)),
    totalFees: Number(finalAcct.transactionFees.toFixed(2)),
    totalSlippageCost: Number(totalSlippageCost.toFixed(2)),
    numberOfTrades,
    totalTradedVolume,
    totalOrdersCreated,
    fillRatePct,
    volumeFillRatePct,
    averageInventory: Number((invSum / totalTicks).toFixed(1)),
    averageAbsInventory: Number((absInvSum / totalTicks).toFixed(1)),
    maxInventory: inventory.getPeakAbsInventory(),
    finalInventory: finalAcct.currentInventory,
    inventoryTurnover: Number((totalTradedVolume / Math.max(1, maxInv)).toFixed(2)),
    maxDrawdown: Number(finalAcct.maxDrawdown.toFixed(2)),
    maxDrawdownPct: Number(((finalAcct.maxDrawdown / config.initialCapital) * 100).toFixed(3)),
    closingTradeCount,
    winningTrades,
    losingTrades,
    winRatePct,
    avgWin,
    avgLoss,
    profitFactor,
    averagePostFillMarkoutBps,
    adverseMarkoutPct,
    informedFillCount,
    informedFillPct:
      numberOfTrades > 0 ? Number(((informedFillCount / numberOfTrades) * 100).toFixed(1)) : 0,
    avgQuotedSpreadBps:
      quotedSpreadSamples > 0 ? Number((quotedSpreadSum / quotedSpreadSamples).toFixed(2)) : 0,
    haltedSteps,
    sharpePerStep,
    sortinoPerStep,
    calmarRatio,
    riskAdjustedNote,
    endingEquity: Number(finalAcct.totalEquity.toFixed(2)),
    returnPct: Number(((finalAcct.netPnl / config.initialCapital) * 100).toFixed(3)),
    accountingDiscrepancy: finalAcct.accountingDiscrepancy,
    isInternallyConsistent: finalAcct.isInternallyConsistent,
  };

  return {
    strategyId: descriptor.id,
    name: descriptor.name,
    shortName: descriptor.shortName,
    description: descriptor.description,
    color: descriptor.color,
    metrics,
    series,
  };
}

/**
 * Runs a complete reproducible 4-strategy backtest over the identical seeded market tape.
 */
export function runDeterministicBacktest(
  inputConfig: Partial<BacktestConfig> = {}
): BacktestRunResult {
  const startMs = Date.now();
  const config: BacktestConfig = {
    ...DEFAULT_BACKTEST_CONFIG,
    ...inputConfig,
  };

  const { tape, marketSummary } = generateMarketTape(config);
  const strategies = BACKTEST_STRATEGY_CATALOG.map((desc) =>
    replayStrategyOnTape(desc, config, tape)
  );

  const marketToxicitySeries = tape.map((t) => ({
    step: t.step,
    timestamp: t.timestamp.slice(0, 8),
    midPrice: Number(t.orderBook.midPrice.toFixed(4)),
    toxicityScore: Number(t.marketToxicityScore.toFixed(3)),
    volatilityBps: Number(t.analysis.shortTermVolatilityBps.toFixed(2)),
    marketSpreadBps: Number(t.orderBook.spreadBps.toFixed(2)),
    informedStepTrades: t.stepTrades.filter((tr) => tr.flowType === 'INFORMED').length,
    totalStepTrades: t.stepTrades.length,
  }));

  const fingerprintPayload = JSON.stringify({
    config,
    outcomes: strategies.map((s) => ({
      id: s.strategyId,
      net: s.metrics.totalNetPnl,
      real: s.metrics.realizedPnl,
      trades: s.metrics.numberOfTrades,
      dd: s.metrics.maxDrawdown,
      finalInv: s.metrics.finalInventory,
    })),
  });
  const reproducibilityHash = `BT-${fnv1aHex(fingerprintPayload)}`;

  const benchmarkAssumptions: string[] = [
    `Identical Tape Replay: All 4 strategies execute against the exact same deterministic market event sequence (seed=${config.seed}, scenario=${config.scenario}, ${config.durationSteps} ticks, tickSize=$${config.tickSize}).`,
    `Zero Lookahead Matching: Orders posted on tick t activate for matching starting on tick t+1. Aggressive market trades cross resting quotes at limit price adjusted by deterministic adverse slippage (${config.slippageBps.toFixed(2)} bps).`,
    `Transaction Cost Accounting: Passive maker fee of ${config.makerFeeBps.toFixed(2)} bps is charged per fill and deducted once from Cash and Net P&L. Slippage (${config.slippageBps.toFixed(2)} bps) is embedded in fill execution price and broken out transparently in Transaction Costs.`,
    `Strict Realized vs. Unrealized Separation: Realized P&L reflects only closed/flipped inventory using weighted average cost; remaining open inventory is marked to final mid-price as Unrealized P&L and never counted as realized profit.`,
    `Win/Loss & Risk-Adjusted Conventions: Win rate and Profit Factor are computed strictly on closing fills (realizedPnl ≠ 0). Sharpe and Sortino ratios are unannualized per-step tick ratios withheld whenever active return ticks < 10.`,
    `Starting Capital & Inventory Parity: Every strategy starts with $${config.initialCapital.toLocaleString('en-US')} total equity and ${config.startingInventory} units seeded at initial mid-price ($${marketSummary.startPrice.toFixed(2)}), with hard ±${config.maxInventoryLimit} unit inventory limits.`,
  ];

  const elapsedMs = Math.max(1, Date.now() - startMs);

  return {
    runId: `${reproducibilityHash}-${config.seed}-${config.durationSteps}`,
    reproducibilityHash,
    executedAt: new Date().toISOString(),
    elapsedMs,
    config,
    marketSummary,
    benchmarkAssumptions,
    strategies,
    marketToxicitySeries,
  };
}
