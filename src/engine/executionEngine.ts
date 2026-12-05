/**
 * Automated Trading Agent Coordinator (Modules 05, 06, 07, 08, 09 — Phases 4, 5 & 6).
 *
 * Orchestrates:
 *  - InventoryManager (single-source-of-truth double-entry cash, fees, realized/unrealized/net P&L)
 *  - RiskManagementEngine (9 Phase 6 risk controls, pre-trade validation, quote gating, halt state machine)
 *  - SimulatedOrderExecutionEngine (full order lifecycle, partial/complete fills, cancels, replaces)
 *  - AdverseSelectionDetector (6 microstructure & markout signals, configurable toxicity score & explanation)
 *  - RiskProtectionEngine (spread widening, size throttling, risky-side suppression, quote cancellation, circuit breaker)
 *  - MarketMakingStrategyEngine & Parallel Fixed-Spread Baseline
 */

import {
  AdverseSelectionDetector,
  DEFAULT_ADVERSE_SELECTION_CONFIG,
  RiskProtectionEngine,
} from './adverseSelection.ts';
import { DEFAULT_STARTING_CASH, InventoryManager } from './inventoryManager.ts';
import { SimulatedOrderExecutionEngine } from './orderExecutionEngine.ts';
import { RiskManagementEngine } from './riskManager.ts';
import {
  MarketMakingStrategyEngine,
  STRATEGY_MODE_PRESET_LIST,
  computeFixedSpreadBaselineQuote,
} from './strategyEngine.ts';
import type {
  AdverseSelectionConfig,
  AdverseSelectionSnapshot,
  AgentPerformanceSnapshot,
  ComparisonHistoryPoint,
  EquityPoint,
  ExecutedTrade,
  ExecutionRiskState,
  InventoryPoint,
  MarketAnalysisPoint,
  MarketTrade,
  OrderBookSnapshot,
  OrderSide,
  ProtectionDirective,
  QuoteDecision,
  RiskControlsConfig,
  RiskLevel,
  SimulatedOrder,
  StrategyMode,
  StrategyParameters,
  TradingAgentState,
  TradingHaltState,
} from './types.ts';

const MAX_AGENT_TRADES = 150;
const MAX_SERIES_POINTS = 180;

interface BaselineRestingQuote {
  bidPrice: number | null;
  bidSize: number;
  askPrice: number | null;
  askSize: number;
  updatedAt: string;
}

export class TradingAgentCoordinator {
  readonly name = 'TradingAgentCoordinator';

  private readonly strategy: MarketMakingStrategyEngine;
  private readonly agentInventory: InventoryManager;
  private readonly baselineInventory: InventoryManager;
  private readonly executionEngine: SimulatedOrderExecutionEngine;
  private readonly adverseDetector: AdverseSelectionDetector;
  private readonly riskProtection: RiskProtectionEngine;
  private readonly riskManager: RiskManagementEngine;

  private symbol = 'YUBI-BOND-10Y';
  private tickSize = 0.01;
  private quotingEnabled = true;
  private step = 0;
  private timestamp = '09:30:00.000';
  private lastMarkPrice = 100;
  private riskStatus: RiskLevel = 'NOMINAL';
  private riskStatusReason = 'Within inventory, exposure, and adverse-selection guardrails';

  private baselineResting: BaselineRestingQuote = {
    bidPrice: null,
    bidSize: 0,
    askPrice: null,
    askSize: 0,
    updatedAt: '09:30:00.000',
  };

  private latestDecision: QuoteDecision;
  private latestAdverseSnapshot: AdverseSelectionSnapshot;
  private latestDirective: ProtectionDirective;

  private recentTrades: ExecutedTrade[] = [];
  private inventorySeries: InventoryPoint[] = [];
  private equitySeries: EquityPoint[] = [];
  private comparisonSeries: ComparisonHistoryPoint[] = [];

  private agentSpreadSumBps = 0;
  private agentSpreadSamples = 0;
  private baselineSpreadSumBps = 0;
  private baselineSpreadSamples = 0;
  private baselineRefreshes = 0;
  private baselineLastBid: number | null = null;
  private baselineLastAsk: number | null = null;
  private baselineQuoteStatus: AgentPerformanceSnapshot['quoteStatus'] = 'PAUSED_STANDBY';

  constructor(
    initialParams: Partial<StrategyParameters> = {},
    initialRiskConfig: Partial<AdverseSelectionConfig> = {},
    initialRiskControls: Partial<RiskControlsConfig> = {}
  ) {
    this.strategy = new MarketMakingStrategyEngine(initialParams);
    this.agentInventory = new InventoryManager(DEFAULT_STARTING_CASH);
    this.baselineInventory = new InventoryManager(DEFAULT_STARTING_CASH);
    this.executionEngine = new SimulatedOrderExecutionEngine();
    this.adverseDetector = new AdverseSelectionDetector(initialRiskConfig);
    this.riskProtection = new RiskProtectionEngine(initialRiskConfig);
    this.riskManager = new RiskManagementEngine(initialRiskControls);
    this.syncBreakerWithRiskControls();
    this.latestDecision = this.createEmptyDecision();
    this.latestAdverseSnapshot = this.createEmptyAdverseSnapshot();
    this.latestDirective = this.createEmptyDirective();
  }

  getParameters(): StrategyParameters {
    return this.strategy.getParameters();
  }

  getRiskConfig(): AdverseSelectionConfig {
    return this.adverseDetector.getConfig();
  }

  getRiskControls(): RiskControlsConfig {
    return this.riskManager.getConfig();
  }

  isQuotingEnabled(): boolean {
    return this.quotingEnabled && !this.riskManager.isHalted();
  }

  setQuotingEnabled(enabled: boolean): void {
    this.quotingEnabled = enabled;
    if (!enabled) {
      this.executionEngine.cancelActiveBySide('ALL', this.timestamp, 'Quoting paused by operator');
    }
  }

  setMode(mode: StrategyMode): StrategyParameters {
    return this.strategy.setMode(mode);
  }

  updateParameters(next: StrategyParameters): StrategyParameters {
    return this.strategy.updateParameters(next);
  }

  updateRiskConfig(next: AdverseSelectionConfig): AdverseSelectionConfig {
    const updated = this.adverseDetector.updateConfig(next);
    this.riskProtection.updateConfig(updated);
    // Keep circuitBreakerEnabled and drawdown limit aligned with Phase 6 RiskControlsConfig
    const rc = this.riskManager.getConfig();
    this.riskManager.updateConfig({
      ...rc,
      circuitBreakerEnabled: updated.circuitBreakerEnabled,
      maxDrawdownLimit:
        updated.circuitBreakerMaxDrawdown > 0
          ? updated.circuitBreakerMaxDrawdown
          : rc.maxDrawdownLimit,
    });
    return updated;
  }

  resetRiskConfig(): AdverseSelectionConfig {
    return this.updateRiskConfig({ ...DEFAULT_ADVERSE_SELECTION_CONFIG });
  }

  updateRiskControls(next: RiskControlsConfig): RiskControlsConfig {
    const updated = this.riskManager.updateConfig(next);
    this.syncBreakerWithRiskControls();
    return updated;
  }

  resetRiskControls(): RiskControlsConfig {
    const reset = this.riskManager.resetConfig();
    this.syncBreakerWithRiskControls();
    return reset;
  }

  pauseTrading(reason = 'Manual trading pause engaged via Risk Controls'): TradingHaltState {
    const halt = this.riskManager.pauseTrading(this.step, this.timestamp, reason);
    this.executionEngine.cancelActiveBySide('ALL', this.timestamp, reason);
    this.riskStatus = 'HALTED';
    this.riskStatusReason = halt.reason ?? reason;
    return halt;
  }

  resumeTrading(): TradingHaltState {
    if (this.riskProtection.getCircuitBreakerState().tripped) {
      this.riskProtection.resetCircuitBreaker(this.step, this.timestamp);
    }
    const halt = this.riskManager.resumeTrading(this.step, this.timestamp);
    this.riskStatus = 'NOMINAL';
    this.riskStatusReason = 'Trading resumed under active Phase 6 risk guardrails';
    return halt;
  }

  resetCircuitBreaker(): void {
    this.riskProtection.resetCircuitBreaker(this.step, this.timestamp);
    if (this.riskManager.getHaltState().reasonCode === 'CIRCUIT_BREAKER') {
      this.riskManager.resumeTrading(this.step, this.timestamp);
    }
  }

  cancelAllActiveOrders(reason = 'Cancelled via Risk Management terminal'): number {
    const cancelled = this.executionEngine.cancelActiveBySide('ALL', this.timestamp, reason);
    this.riskProtection.recordManualCancelAll(this.step, this.timestamp, cancelled.length);
    return cancelled.length;
  }

  /**
   * Explicit pre-trade order submission entry point governed by Phase 6 RiskManagementEngine.
   * Strictly rejects orders after any trading halt, with invalid price/quantity,
   * or exceeding maxOrderQuantity / maxInventoryLimit / maxNotionalExposure.
   */
  submitOrder(params: {
    side: OrderSide;
    price: number;
    quantity: number;
  }): { accepted: boolean; order: SimulatedOrder | null; reason: string | null } {
    const check = this.riskManager.validateOrderPlacement({
      side: params.side,
      price: params.price,
      quantity: params.quantity,
      position: this.agentInventory.getPosition(),
      markPrice: this.lastMarkPrice,
    });
    if (!check.allowed) {
      return { accepted: false, order: null, reason: check.reason };
    }

    const order = this.executionEngine.placeOrder({
      side: params.side,
      price: params.price,
      quantity: params.quantity,
      timestamp: this.timestamp,
      step: this.step,
      symbol: this.symbol,
      isHalted: this.riskManager.isHalted(),
      maxOrderQuantity: this.riskManager.getConfig().maxOrderQuantity,
    });

    return { accepted: true, order, reason: null };
  }

  reset(symbol?: string, tickSize?: number): void {
    if (symbol) this.symbol = symbol;
    if (tickSize && tickSize > 0) this.tickSize = tickSize;

    this.step = 0;
    this.timestamp = '09:30:00.000';
    this.lastMarkPrice = 100;
    this.riskStatus = 'NOMINAL';
    this.riskStatusReason = 'Within inventory, exposure, and adverse-selection guardrails';
    this.strategy.reset();
    this.agentInventory.reset(DEFAULT_STARTING_CASH);
    this.baselineInventory.reset(DEFAULT_STARTING_CASH);
    this.executionEngine.reset(this.symbol, DEFAULT_STARTING_CASH);
    this.adverseDetector.reset();
    this.riskProtection.reset();
    this.riskManager.reset();

    this.baselineResting = {
      bidPrice: null,
      bidSize: 0,
      askPrice: null,
      askSize: 0,
      updatedAt: this.timestamp,
    };

    this.recentTrades = [];
    this.inventorySeries = [];
    this.equitySeries = [];
    this.comparisonSeries = [];
    this.agentSpreadSumBps = 0;
    this.agentSpreadSamples = 0;
    this.baselineSpreadSumBps = 0;
    this.baselineSpreadSamples = 0;
    this.baselineRefreshes = 0;
    this.baselineLastBid = null;
    this.baselineLastAsk = null;
    this.baselineQuoteStatus = 'PAUSED_STANDBY';
    this.latestDecision = this.createEmptyDecision();
    this.latestAdverseSnapshot = this.createEmptyAdverseSnapshot();
    this.latestDirective = this.createEmptyDirective();
  }

  /**
   * Processes one deterministic market tick end-to-end:
   *  1. Matches incoming market trades against resting ACTIVE / PARTIALLY_FILLED orders
   *     via SimulatedOrderExecutionEngine (with maker fees & inventory/notional hard caps).
   *  2. Updates post-fill markouts & double-entry mark-to-market accounting.
   *  3. Runs AdverseSelectionDetector (6 signals) & RiskProtectionEngine.
   *  4. Evaluates Phase 6 RiskManagementEngine (daily loss, drawdown, volatility, circuit breaker, manual pause).
   *  5. Cancels active orders immediately on halt or vulnerable-quote directive.
   *  6. Evaluates MarketMakingStrategyEngine and gates quotes through RiskManagementEngine
   *     (maxInventoryLimit, maxNotionalExposure, maxOrderQuantity, maxPermittedSpreadBps).
   *  7. Synchronizes simulated order lifecycle (strictly blocking new orders if halted).
   *  8. Evaluates parallel Fixed-Spread Baseline & updates rolling series.
   */
  onMarketTick(params: {
    step: number;
    orderBook: OrderBookSnapshot;
    analysis: MarketAnalysisPoint;
    stepTrades: MarketTrade[];
    tickSize?: number;
  }): TradingAgentState {
    const { step, orderBook, analysis, stepTrades } = params;
    if (params.tickSize && params.tickSize > 0) {
      this.tickSize = params.tickSize;
    }
    if (typeof orderBook?.symbol === 'string' && orderBook.symbol.trim().length > 0) {
      this.symbol = orderBook.symbol;
    }
    this.step = Number.isFinite(step) ? step : this.step;
    if (typeof orderBook?.timestamp === 'string' && orderBook.timestamp.trim().length > 0) {
      this.timestamp = orderBook.timestamp;
    }

    const stratParams = this.strategy.getParameters();
    const riskControls = this.riskManager.getConfig();

    const topBid = orderBook?.bids?.[0]?.price;
    const topAsk = orderBook?.asks?.[0]?.price;
    const hasValidBook =
      Array.isArray(orderBook?.bids) &&
      Array.isArray(orderBook?.asks) &&
      orderBook.bids.length > 0 &&
      orderBook.asks.length > 0 &&
      Number.isFinite(topBid) &&
      Number.isFinite(topAsk) &&
      topBid > 0 &&
      topAsk > 0 &&
      topBid < topAsk;

    const rawMark =
      hasValidBook && Number.isFinite(analysis.midPrice) && analysis.midPrice > 0
        ? analysis.midPrice
        : hasValidBook && Number.isFinite(orderBook.midPrice) && orderBook.midPrice > 0
          ? orderBook.midPrice
          : this.lastMarkPrice;
    const markPrice = Number.isFinite(rawMark) && rawMark > 0 ? rawMark : this.lastMarkPrice;
    if (hasValidBook && Number.isFinite(markPrice) && markPrice > 0) {
      this.lastMarkPrice = markPrice;
    }

    const cleanTrades = Array.isArray(stepTrades)
      ? stepTrades.filter(
          (t) =>
            t &&
            (t.side === 'BUY' || t.side === 'SELL') &&
            Number.isFinite(t.price) &&
            t.price > 0 &&
            Number.isFinite(t.quantity) &&
            Math.floor(t.quantity) > 0
        )
      : [];

    const hardLongLimit = Math.min(stratParams.maxLongInventory, riskControls.maxInventoryLimit);
    const hardShortLimit = Math.min(stratParams.maxShortInventory, riskControls.maxInventoryLimit);

    // 1. Deterministic execution matching against resting orders from prior ticks
    //    Strictly blocked when already halted or when incoming order book is empty/invalid.
    const alreadyHalted = this.riskManager.isHalted() || this.latestDirective.pauseQuoting;
    if (!hasValidBook) {
      this.executionEngine.cancelActiveBySide(
        'ALL',
        this.timestamp,
        'Empty, crossed, or invalid order book — resting quotes cancelled'
      );
    }

    if (step > 0 && cleanTrades.length > 0 && !alreadyHalted && hasValidBook) {
      const matchResult = this.executionEngine.matchMarketTrades({
        trades: cleanTrades,
        inventory: this.agentInventory,
        maxLongInventory: hardLongLimit,
        maxShortInventory: hardShortLimit,
        currentStep: step,
        currentMidPrice: markPrice,
        makerFeeBps: riskControls.makerFeeBps,
        maxNotionalExposure: riskControls.maxNotionalExposure,
        isHalted: alreadyHalted,
      });

      for (const fill of matchResult.fills) {
        const ledgerTrade: ExecutedTrade = {
          id: fill.fillId,
          timestamp: fill.timestamp,
          symbol: fill.symbol,
          side: fill.side,
          price: fill.price,
          quantity: fill.quantity,
          notional: fill.notional,
          fee: fill.fee ?? 0,
          realizedPnl: fill.realizedPnl,
          counterpartyFlow: fill.flowType,
          isPlaceholder: false,
        };
        this.recentTrades.unshift(ledgerTrade);
        if (this.recentTrades.length > MAX_AGENT_TRADES) {
          this.recentTrades.pop();
        }
      }

      // Parallel baseline matching on exact same market trades (with identical fee convention)
      this.matchBaselineTrades(
        cleanTrades,
        hardLongLimit,
        hardShortLimit,
        riskControls.makerFeeBps
      );
    }

    // 2. Update post-fill markouts on prior fills before evaluating adverse selection
    const riskCfg = this.adverseDetector.getConfig();
    this.executionEngine.updatePostFillMarkouts(step, markPrice, riskCfg.markoutHorizonSteps);

    // 3. Double-entry mark-to-market snapshot
    const preMtm = this.agentInventory.markToMarket(markPrice);
    const accounting = this.agentInventory.getAccountingSnapshot(markPrice);
    const inv = this.agentInventory.getPosition();
    const maxLimit = Math.max(Math.min(Math.max(stratParams.maxLongInventory, stratParams.maxShortInventory), riskControls.maxInventoryLimit), 1);

    // 4. Evaluate 6-signal Adverse Selection Detector & Risk Protection Engine
    const adverseSnapshot = this.adverseDetector.evaluate({
      step,
      timestamp: this.timestamp,
      analysis,
      stepTrades,
      recentFills: this.executionEngine.getRecentFills(),
    });
    this.latestAdverseSnapshot = adverseSnapshot;

    const directive = this.riskProtection.evaluate({
      snapshot: adverseSnapshot,
      currentDrawdown: preMtm.drawdown,
      inventory: inv,
      maxInventoryLimit: maxLimit,
    });
    this.latestDirective = directive;

    // 5. Evaluate Phase 6 Risk Management Engine (all 9 risk controls & halt state machine)
    const cbState = this.riskProtection.getCircuitBreakerState();
    const riskEval = this.riskManager.evaluateTickState({
      step,
      timestamp: this.timestamp,
      accounting,
      volatilityBps: analysis.shortTermVolatilityBps,
      quotedSpreadBps: this.latestDecision.quotedSpreadBps ?? analysis.spreadBps,
      circuitBreakerTripped: cbState.tripped,
      circuitBreakerReason: cbState.reason,
    });
    const isHalted = riskEval.haltState.halted || directive.pauseQuoting;

    // 6. Immediately cancel active orders on halt or vulnerable-quote directive
    if (isHalted) {
      this.executionEngine.cancelActiveBySide(
        'ALL',
        this.timestamp,
        riskEval.haltState.reason ?? 'Trading halt — all active quotes cancelled'
      );
    } else {
      if (directive.cancelVulnerableBid) {
        this.executionEngine.cancelActiveBySide(
          'BUY',
          this.timestamp,
          'Adverse selection shield: cancelled vulnerable BID quote'
        );
      }
      if (directive.cancelVulnerableAsk) {
        this.executionEngine.cancelActiveBySide(
          'SELL',
          this.timestamp,
          'Adverse selection shield: cancelled vulnerable ASK quote'
        );
      }
    }

    // 7. Map unified risk status (halt / exposure / drawdown / adverse selection / inventory)
    const util = riskEval.utilization;
    const peakRiskUtil = Math.max(
      util.inventoryUtilizationPct,
      util.notionalExposureUtilizationPct,
      util.drawdownUtilizationPct,
      util.dailyLossUtilizationPct
    );

    if (isHalted) {
      this.riskStatus = 'HALTED';
      this.riskStatusReason =
        riskEval.haltState.reason ?? cbState.reason ?? 'Trading halt active';
    } else if (adverseSnapshot.regime === 'CRITICAL' || peakRiskUtil >= 90) {
      this.riskStatus = 'CRITICAL';
      this.riskStatusReason =
        adverseSnapshot.regime === 'CRITICAL'
          ? `Critical toxicity (${adverseSnapshot.toxicityScore.toFixed(2)}) — defensive shield active`
          : `Risk limit utilization at ${peakRiskUtil.toFixed(0)}% of hard ceiling`;
    } else if (
      adverseSnapshot.regime === 'HIGH' ||
      adverseSnapshot.regime === 'ELEVATED' ||
      peakRiskUtil >= 65
    ) {
      this.riskStatus = 'ELEVATED';
      this.riskStatusReason =
        adverseSnapshot.regime !== 'NORMAL'
          ? `${adverseSnapshot.regime} adverse-selection risk (${adverseSnapshot.toxicityScore.toFixed(2)})`
          : `Risk limit utilization elevated (${peakRiskUtil.toFixed(0)}%)`;
    } else {
      this.riskStatus = 'NOMINAL';
      this.riskStatusReason = 'Within inventory, exposure, loss, and adverse-selection guardrails';
    }

    // 8. Evaluate adaptive strategy decision
    const rawDecision = this.strategy.evaluate({
      step,
      timestamp: this.timestamp,
      analysis,
      orderBook,
      inventory: inv,
      tickSize: this.tickSize,
      riskStatus: this.riskStatus,
      quotingEnabled: this.quotingEnabled && !isHalted,
      toxicityScore: adverseSnapshot.toxicityScore,
      protection: directive,
    });

    // 9. Hard Phase 6 quote gating (inventory, notional exposure, maxOrderQuantity, maxPermittedSpreadBps, halt)
    const gated = this.riskManager.gateQuoteProposal({
      bidPrice: rawDecision.bidPrice,
      askPrice: rawDecision.askPrice,
      bidSize: rawDecision.bidSize,
      askSize: rawDecision.askSize,
      position: inv,
      markPrice,
      tickSize: this.tickSize,
      maxLongStrategyLimit: stratParams.maxLongInventory,
      maxShortStrategyLimit: stratParams.maxShortInventory,
    });

    const bidPrice = gated.bidPrice;
    const askPrice = gated.askPrice;
    const bidSize = gated.bidSize;
    const askSize = gated.askSize;
    const quotedSpread =
      bidPrice !== null && askPrice !== null
        ? Number((askPrice - bidPrice).toFixed(6))
        : null;
    const quotedSpreadBps = gated.resultingSpreadBps;

    const quoteStatus: QuoteDecision['quoteStatus'] = isHalted
      ? 'RISK_HALTED'
      : !this.quotingEnabled
        ? 'PAUSED_STANDBY'
        : bidPrice === null && askPrice === null
          ? 'RISK_HALTED'
          : bidPrice === null
            ? 'ONE_SIDED_MAX_LONG'
            : askPrice === null
              ? 'ONE_SIDED_MAX_SHORT'
              : 'ACTIVE_TWO_SIDED';

    const decision: QuoteDecision = {
      ...rawDecision,
      bidPrice,
      askPrice,
      bidSize,
      askSize,
      bidEnabled: bidPrice !== null && bidSize > 0,
      askEnabled: askPrice !== null && askSize > 0,
      quotedSpread,
      quotedSpreadBps,
      quoteStatus,
      refreshReason: isHalted
        ? riskEval.haltState.reason ?? 'Trading halted'
        : gated.spreadClamped
          ? `${rawDecision.refreshReason} (spread clamped to ${riskControls.maxPermittedSpreadBps} bps cap)`
          : rawDecision.refreshReason,
    };
    this.latestDecision = decision;

    // Refresh utilization with final gated spread
    this.riskManager.evaluateTickState({
      step,
      timestamp: this.timestamp,
      accounting,
      volatilityBps: analysis.shortTermVolatilityBps,
      quotedSpreadBps: quotedSpreadBps ?? 0,
      circuitBreakerTripped: cbState.tripped,
      circuitBreakerReason: cbState.reason,
    });

    // 10. Synchronize simulated order lifecycle for BUY and SELL sides with hard pre-trade validation
    const activeOrders = this.executionEngine.getActiveOrders();
    const hasActiveBid = activeOrders.some((o) => o.side === 'BUY');
    const hasActiveAsk = activeOrders.some((o) => o.side === 'SELL');

    const mustSyncBid =
      decision.refreshed ||
      isHalted ||
      directive.suppressBid ||
      gated.spreadClamped ||
      gated.bidBlockedReason !== null ||
      (decision.bidPrice !== null && !hasActiveBid) ||
      (decision.bidPrice === null && hasActiveBid);
    const mustSyncAsk =
      decision.refreshed ||
      isHalted ||
      directive.suppressAsk ||
      gated.spreadClamped ||
      gated.askBlockedReason !== null ||
      (decision.askPrice !== null && !hasActiveAsk) ||
      (decision.askPrice === null && hasActiveAsk);

    const preTradeValidator = (orderReq: { side: OrderSide; price: number; quantity: number }) =>
      this.riskManager.validateOrderPlacement({
        ...orderReq,
        position: inv,
        markPrice,
      });

    if (mustSyncBid) {
      this.executionEngine.syncSideQuote({
        side: 'BUY',
        price: decision.bidPrice,
        quantity: decision.bidSize,
        timestamp: this.timestamp,
        step,
        reason: isHalted
          ? riskEval.haltState.reason ?? 'Trading halt'
          : gated.bidBlockedReason ??
            (directive.suppressBid ? 'Risky BID side suppressed' : decision.refreshReason),
        isHalted,
        maxOrderQuantity: riskControls.maxOrderQuantity,
        validateOrder: preTradeValidator,
      });
    }
    if (mustSyncAsk) {
      this.executionEngine.syncSideQuote({
        side: 'SELL',
        price: decision.askPrice,
        quantity: decision.askSize,
        timestamp: this.timestamp,
        step,
        reason: isHalted
          ? riskEval.haltState.reason ?? 'Trading halt'
          : gated.askBlockedReason ??
            (directive.suppressAsk ? 'Risky ASK side suppressed' : decision.refreshReason),
        isHalted,
        maxOrderQuantity: riskControls.maxOrderQuantity,
        validateOrder: preTradeValidator,
      });
    }

    if (decision.quotedSpreadBps !== null) {
      this.agentSpreadSumBps += decision.quotedSpreadBps;
      this.agentSpreadSamples += 1;
    }

    // 11. Evaluate Fixed-Spread Baseline quote on exact same tick
    const baselineQuote = computeFixedSpreadBaselineQuote({
      midPrice: hasValidBook ? analysis.midPrice : 0,
      tickSize: this.tickSize,
      fixedHalfSpreadBps: stratParams.fixedBaselineHalfSpreadBps,
      quoteSize: Math.min(stratParams.fixedBaselineQuoteSize, riskControls.maxOrderQuantity),
      inventory: this.baselineInventory.getPosition(),
      maxLongInventory: hardLongLimit,
      maxShortInventory: hardShortLimit,
      quotingEnabled: this.quotingEnabled && hasValidBook,
    });

    if (
      baselineQuote.bidPrice !== this.baselineLastBid ||
      baselineQuote.askPrice !== this.baselineLastAsk
    ) {
      this.baselineRefreshes += 1;
      this.baselineLastBid = baselineQuote.bidPrice;
      this.baselineLastAsk = baselineQuote.askPrice;
    }
    this.baselineQuoteStatus = baselineQuote.quoteStatus;
    this.baselineResting = {
      bidPrice: baselineQuote.bidPrice,
      bidSize: baselineQuote.bidSize,
      askPrice: baselineQuote.askPrice,
      askSize: baselineQuote.askSize,
      updatedAt: this.timestamp,
    };

    if (baselineQuote.spreadBps !== null) {
      this.baselineSpreadSumBps += baselineQuote.spreadBps;
      this.baselineSpreadSamples += 1;
    }

    // 12. Final mark-to-market & rolling series
    const agentMtm = this.agentInventory.markToMarket(markPrice);
    const baselineMtm = this.baselineInventory.markToMarket(markPrice);

    const shortTime = this.timestamp.slice(0, 8);
    const invPoint: InventoryPoint = {
      step,
      timestamp: shortTime,
      position: this.agentInventory.getPosition(),
      limit: maxLimit,
    };
    if (
      this.inventorySeries.length > 0 &&
      this.inventorySeries[this.inventorySeries.length - 1].step === step
    ) {
      this.inventorySeries[this.inventorySeries.length - 1] = invPoint;
    } else {
      this.inventorySeries.push(invPoint);
      if (this.inventorySeries.length > MAX_SERIES_POINTS) {
        this.inventorySeries.shift();
      }
    }

    const eqPoint: EquityPoint = {
      step,
      timestamp: shortTime,
      realizedPnl: agentMtm.realizedPnl,
      unrealizedPnl: agentMtm.unrealizedPnl,
      netPnl: agentMtm.netPnl,
    };
    if (
      this.equitySeries.length > 0 &&
      this.equitySeries[this.equitySeries.length - 1].step === step
    ) {
      this.equitySeries[this.equitySeries.length - 1] = eqPoint;
    } else {
      this.equitySeries.push(eqPoint);
      if (this.equitySeries.length > MAX_SERIES_POINTS) {
        this.equitySeries.shift();
      }
    }

    const cmpPoint: ComparisonHistoryPoint = {
      step,
      timestamp: shortTime,
      agentNetPnl: agentMtm.netPnl,
      baselineNetPnl: baselineMtm.netPnl,
      agentInventory: this.agentInventory.getPosition(),
      baselineInventory: this.baselineInventory.getPosition(),
    };
    if (
      this.comparisonSeries.length > 0 &&
      this.comparisonSeries[this.comparisonSeries.length - 1].step === step
    ) {
      this.comparisonSeries[this.comparisonSeries.length - 1] = cmpPoint;
    } else {
      this.comparisonSeries.push(cmpPoint);
      if (this.comparisonSeries.length > MAX_SERIES_POINTS) {
        this.comparisonSeries.shift();
      }
    }

    return this.getState(markPrice);
  }

  getExecutionRiskState(): ExecutionRiskState {
    const accounting = this.agentInventory.getAccountingSnapshot(this.lastMarkPrice);
    const mergedAlerts = [
      ...this.riskManager.getAlerts(),
      ...this.riskProtection.getAlerts(),
    ].slice(0, 60);

    return {
      symbol: this.symbol,
      step: this.step,
      timestamp: this.timestamp,
      config: this.adverseDetector.getConfig(),
      riskControls: this.riskManager.getConfig(),
      tradingHalt: this.riskManager.getHaltState(),
      accounting,
      utilization: this.riskManager.getUtilization(),
      adverseSelection: {
        ...this.latestAdverseSnapshot,
        signals: this.latestAdverseSnapshot.signals.map((s) => ({ ...s })),
      },
      directive: {
        ...this.latestDirective,
        activeMeasures: [...this.latestDirective.activeMeasures],
      },
      circuitBreaker: this.riskProtection.getCircuitBreakerState(),
      executionSummary: {
        ...this.executionEngine.getSummary(),
        startingCash: accounting.startingCash,
        cashBalance: Number(accounting.cashBalance.toFixed(2)),
      },
      activeOrders: this.executionEngine.getActiveOrders(),
      cancelledOrders: this.executionEngine.getCancelledOrders(),
      orderHistory: this.executionEngine.getOrderHistory(),
      recentFills: this.executionEngine.getRecentFills(),
      protectiveActions: this.riskProtection.getProtectiveActions(),
      alerts: mergedAlerts,
      toxicityHistory: this.riskProtection.getToxicityHistory(),
    };
  }

  getState(markPrice?: number): TradingAgentState {
    const safeMark =
      markPrice && markPrice > 0
        ? markPrice
        : this.lastMarkPrice > 0
          ? this.lastMarkPrice
          : 100;

    const params = this.strategy.getParameters();
    const refreshStats = this.strategy.getRefreshStats();

    const activeOrders = this.executionEngine.getActiveOrders();
    const activeBid = activeOrders.find((o) => o.side === 'BUY') ?? null;
    const activeAsk = activeOrders.find((o) => o.side === 'SELL') ?? null;

    const agentSnapshot = this.buildPerformanceSnapshot({
      name: `YubiMM Adaptive (${params.mode})`,
      inv: this.agentInventory,
      markPrice: safeMark,
      avgSpreadBps:
        this.agentSpreadSamples > 0 ? this.agentSpreadSumBps / this.agentSpreadSamples : 0,
      refreshes: refreshStats.quoteRefreshes,
      skips: refreshStats.quoteRefreshSkips,
      bidPrice: activeBid?.price ?? null,
      bidSize: activeBid?.remainingQuantity ?? 0,
      askPrice: activeAsk?.price ?? null,
      askSize: activeAsk?.remainingQuantity ?? 0,
      quoteStatus: this.latestDecision.quoteStatus,
    });

    const baselineSnapshot = this.buildPerformanceSnapshot({
      name: `Fixed-Spread Baseline (±${params.fixedBaselineHalfSpreadBps} bps)`,
      inv: this.baselineInventory,
      markPrice: safeMark,
      avgSpreadBps:
        this.baselineSpreadSamples > 0 ? this.baselineSpreadSumBps / this.baselineSpreadSamples : 0,
      refreshes: this.baselineRefreshes,
      skips: 0,
      bidPrice: this.baselineResting.bidPrice,
      bidSize: this.baselineResting.bidSize,
      askPrice: this.baselineResting.askPrice,
      askSize: this.baselineResting.askSize,
      quoteStatus: this.baselineQuoteStatus,
    });

    return {
      symbol: this.symbol,
      step: this.step,
      timestamp: this.timestamp,
      quotingEnabled:
        this.quotingEnabled &&
        !this.latestDirective.pauseQuoting &&
        !this.riskManager.isHalted(),
      riskStatus: this.riskStatus,
      riskStatusReason: this.riskStatusReason,
      config: params,
      presets: STRATEGY_MODE_PRESET_LIST,
      latestDecision: {
        ...this.latestDecision,
        sizingFactors: { ...this.latestDecision.sizingFactors },
      },
      agent: agentSnapshot,
      baseline: baselineSnapshot,
      activeQuotes: this.executionEngine.getActiveQuotesForDisplay(safeMark),
      recentTrades: this.recentTrades.map((t) => ({ ...t })),
      inventorySeries: this.inventorySeries.map((p) => ({ ...p })),
      equitySeries: this.equitySeries.map((p) => ({ ...p })),
      comparisonSeries: this.comparisonSeries.map((p) => ({ ...p })),
    };
  }

  private syncBreakerWithRiskControls(): void {
    const rc = this.riskManager.getConfig();
    const cur = this.adverseDetector.getConfig();
    const nextAdverse: AdverseSelectionConfig = {
      ...cur,
      circuitBreakerEnabled: rc.circuitBreakerEnabled,
      circuitBreakerMaxDrawdown: rc.maxDrawdownLimit,
    };
    this.adverseDetector.updateConfig(nextAdverse);
    this.riskProtection.updateConfig(nextAdverse);
  }

  private matchBaselineTrades(
    stepTrades: MarketTrade[],
    maxLong: number,
    maxShort: number,
    makerFeeBps: number
  ): void {
    const resting = this.baselineResting;
    for (const trade of stepTrades) {
      if (
        !trade ||
        (trade.side !== 'BUY' && trade.side !== 'SELL') ||
        !Number.isFinite(trade.price) ||
        trade.price <= 0 ||
        !Number.isFinite(trade.quantity)
      ) {
        continue;
      }
      const tradeQty = Math.floor(trade.quantity);
      if (tradeQty <= 0) continue;

      if (
        trade.side === 'SELL' &&
        resting.bidPrice !== null &&
        resting.bidSize > 0 &&
        trade.price <= resting.bidPrice + 1e-12
      ) {
        const remLong = Math.max(0, maxLong - this.baselineInventory.getPosition());
        const fillQty = Math.min(resting.bidSize, tradeQty, remLong);
        if (fillQty > 0) {
          const execPrice = resting.bidPrice;
          const fee =
            makerFeeBps > 0 ? Number((execPrice * fillQty * makerFeeBps * 1e-4).toFixed(6)) : 0;
          this.baselineInventory.applyFill(
            'BUY',
            execPrice,
            fillQty,
            fee,
            trade.flowType === 'INFORMED'
          );
          resting.bidSize -= fillQty;
          if (resting.bidSize <= 0) {
            resting.bidSize = 0;
            resting.bidPrice = null;
          }
        }
      }

      if (
        trade.side === 'BUY' &&
        resting.askPrice !== null &&
        resting.askSize > 0 &&
        trade.price >= resting.askPrice - 1e-12
      ) {
        const remShort = Math.max(0, maxShort + this.baselineInventory.getPosition());
        const fillQty = Math.min(resting.askSize, tradeQty, remShort);
        if (fillQty > 0) {
          const execPrice = resting.askPrice;
          const fee =
            makerFeeBps > 0 ? Number((execPrice * fillQty * makerFeeBps * 1e-4).toFixed(6)) : 0;
          this.baselineInventory.applyFill(
            'SELL',
            execPrice,
            fillQty,
            fee,
            trade.flowType === 'INFORMED'
          );
          resting.askSize -= fillQty;
          if (resting.askSize <= 0) {
            resting.askSize = 0;
            resting.askPrice = null;
          }
        }
      }
    }
  }

  private buildPerformanceSnapshot(args: {
    name: string;
    inv: InventoryManager;
    markPrice: number;
    avgSpreadBps: number;
    refreshes: number;
    skips: number;
    bidPrice: number | null;
    bidSize: number;
    askPrice: number | null;
    askSize: number;
    quoteStatus: AgentPerformanceSnapshot['quoteStatus'];
  }): AgentPerformanceSnapshot {
    const tradeCount = args.inv.getTradeCount();
    const informedCount = args.inv.getInformedFillCount();
    return {
      name: args.name,
      position: args.inv.getPosition(),
      averageEntryPrice: Number(args.inv.getAverageEntryPrice().toFixed(4)),
      realizedPnl: args.inv.getRealizedPnl(),
      unrealizedPnl: args.inv.getUnrealizedPnl(args.markPrice),
      totalNetPnl: args.inv.getTotalNetPnl(args.markPrice),
      maxDrawdown: args.inv.getMaxDrawdown(),
      peakAbsInventory: args.inv.getPeakAbsInventory(),
      executedTradesCount: tradeCount,
      totalFilledVolume: args.inv.getTotalFilledVolume(),
      informedFillCount: informedCount,
      informedFillPct: tradeCount > 0 ? Number(((informedCount / tradeCount) * 100).toFixed(1)) : 0,
      avgQuotedSpreadBps: Number(args.avgSpreadBps.toFixed(2)),
      quoteRefreshes: args.refreshes,
      quoteRefreshSkips: args.skips,
      currentBid: args.bidPrice,
      currentAsk: args.askPrice,
      bidSize: args.bidSize,
      askSize: args.askSize,
      quoteStatus: args.quoteStatus,
    };
  }

  private createEmptyDecision(): QuoteDecision {
    return {
      step: 0,
      timestamp: '09:30:00.000',
      fairPrice: 0,
      reservationPrice: 0,
      inventorySkewPerUnit: 0,
      inventorySkewOffset: 0,
      baseHalfSpread: 0,
      volatilityAdjustment: 0,
      toxicityScore: 0,
      toxicityAdjustment: 0,
      halfSpread: 0,
      halfSpreadBps: 0,
      bidPrice: null,
      askPrice: null,
      quotedSpread: null,
      quotedSpreadBps: null,
      bidSize: 0,
      askSize: 0,
      bidEnabled: false,
      askEnabled: false,
      quoteStatus: 'PAUSED_STANDBY',
      refreshed: false,
      refreshReason: 'Awaiting first market tick',
      sizingFactors: {
        bidInventoryFactor: 1,
        askInventoryFactor: 1,
        volatilityFactor: 1,
        riskFactor: 1,
        liquidityCapBid: 0,
        liquidityCapAsk: 0,
      },
    };
  }

  private createEmptyAdverseSnapshot(): AdverseSelectionSnapshot {
    return {
      step: 0,
      timestamp: '09:30:00.000',
      toxicityScore: 0,
      regime: 'NORMAL',
      dominantThreatSide: 'NONE',
      signals: [],
      explanation: 'Awaiting first market tick.',
      recentPostFillMarkoutBps: 0,
      adverseMarkoutFillPct: 0,
    };
  }

  private createEmptyDirective(): ProtectionDirective {
    return {
      spreadMultiplier: 1,
      extraSpreadBps: 0,
      sizeMultiplier: 1,
      suppressBid: false,
      suppressAsk: false,
      cancelVulnerableBid: false,
      cancelVulnerableAsk: false,
      pauseQuoting: false,
      activeMeasures: ['Baseline two-sided quoting'],
    };
  }
}
