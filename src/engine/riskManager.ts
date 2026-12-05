/**
 * Institutional Risk Management Engine (Module 09 — Phase 6).
 *
 * Enforces all 9 configurable hard risk controls and pre-trade / runtime invariants:
 *  1. Maximum inventory limit (|position| <= maxInventoryLimit)
 *  2. Maximum order quantity (1 <= qty <= maxOrderQuantity)
 *  3. Maximum notional exposure (|position| * markPrice <= maxNotionalExposure)
 *  4. Maximum daily simulated loss (-netPnl < maxDailyLoss)
 *  5. Maximum drawdown limit (currentDrawdown < maxDrawdownLimit)
 *  6. Maximum permitted spread (quotedSpreadBps <= maxPermittedSpreadBps)
 *  7. Maximum volatility threshold (volatilityBps < maxVolatilityThresholdBps)
 *  8. Circuit breaker integration (enabled/disabled & trip state)
 *  9. Manual trading pause and resume controls
 *
 * Strict Invariants Guaranteed:
 *  - No new orders may be placed after a trading halt (strictly rejected and counted).
 *  - No invalid, NaN, Infinite, or non-positive order prices.
 *  - No negative, zero, non-integer, or oversized order quantities.
 *  - No quote placed on a side that would violate maxInventoryLimit or maxNotionalExposure.
 */

import type {
  AlertSeverity,
  FinancialAccountingSnapshot,
  OrderSide,
  RiskAlert,
  RiskControlsConfig,
  RiskUtilizationMetrics,
  TradingHaltReasonCode,
  TradingHaltState,
} from './types.ts';

export const DEFAULT_RISK_CONTROLS_CONFIG: RiskControlsConfig = {
  maxInventoryLimit: 400,
  maxOrderQuantity: 100,
  maxNotionalExposure: 45000,
  maxDailyLoss: 600,
  maxDrawdownLimit: 500,
  maxPermittedSpreadBps: 60,
  maxVolatilityThresholdBps: 40,
  makerFeeBps: 0.5,
  circuitBreakerEnabled: true,
};

export interface OrderValidationResult {
  allowed: boolean;
  reason: string | null;
}

export interface QuoteGateInput {
  bidPrice: number | null;
  askPrice: number | null;
  bidSize: number;
  askSize: number;
  position: number;
  markPrice: number;
  tickSize: number;
  maxLongStrategyLimit: number;
  maxShortStrategyLimit: number;
}

export interface QuoteGateOutput {
  bidPrice: number | null;
  askPrice: number | null;
  bidSize: number;
  askSize: number;
  bidBlockedReason: string | null;
  askBlockedReason: string | null;
  spreadClamped: boolean;
  resultingSpreadBps: number | null;
}

const MAX_RISK_ALERTS = 60;

export class RiskManagementEngine {
  readonly name = 'RiskManagementEngine';

  private config: RiskControlsConfig;
  private manuallyPaused = false;
  private manualPauseReason: string | null = null;
  private halted = false;
  private reasonCode: TradingHaltReasonCode = 'NONE';
  private reason: string | null = null;
  private haltedAtStep: number | null = null;
  private rejectedOrdersCount = 0;
  private lastRejectionReason: string | null = null;

  private alertSeq = 0;
  private alerts: RiskAlert[] = [];
  private lastAlertReasonCode: TradingHaltReasonCode = 'NONE';
  private lastUtilizationWarningStep = -100;

  private latestUtilization: RiskUtilizationMetrics = {
    inventoryUtilizationPct: 0,
    notionalExposureUtilizationPct: 0,
    drawdownUtilizationPct: 0,
    dailyLossUtilizationPct: 0,
    volatilityUtilizationPct: 0,
    spreadUtilizationPct: 0,
    currentDailyLoss: 0,
    currentVolatilityBps: 0,
    currentQuotedSpreadBps: 0,
  };

  constructor(initialConfig: Partial<RiskControlsConfig> = {}) {
    this.config = {
      ...DEFAULT_RISK_CONTROLS_CONFIG,
      ...initialConfig,
    };
  }

  getConfig(): RiskControlsConfig {
    return { ...this.config };
  }

  updateConfig(next: RiskControlsConfig): RiskControlsConfig {
    this.config = { ...next };
    return this.getConfig();
  }

  resetConfig(): RiskControlsConfig {
    this.config = { ...DEFAULT_RISK_CONTROLS_CONFIG };
    return this.getConfig();
  }

  reset(): void {
    this.manuallyPaused = false;
    this.manualPauseReason = null;
    this.halted = false;
    this.reasonCode = 'NONE';
    this.reason = null;
    this.haltedAtStep = null;
    this.rejectedOrdersCount = 0;
    this.lastRejectionReason = null;
    this.alertSeq = 0;
    this.alerts = [];
    this.lastAlertReasonCode = 'NONE';
    this.lastUtilizationWarningStep = -100;
    this.latestUtilization = {
      inventoryUtilizationPct: 0,
      notionalExposureUtilizationPct: 0,
      drawdownUtilizationPct: 0,
      dailyLossUtilizationPct: 0,
      volatilityUtilizationPct: 0,
      spreadUtilizationPct: 0,
      currentDailyLoss: 0,
      currentVolatilityBps: 0,
      currentQuotedSpreadBps: 0,
    };
  }

  isHalted(): boolean {
    return this.halted || this.manuallyPaused;
  }

  getHaltState(): TradingHaltState {
    return {
      halted: this.isHalted(),
      manuallyPaused: this.manuallyPaused,
      reasonCode: this.reasonCode,
      reason: this.reason,
      haltedAtStep: this.haltedAtStep,
      rejectedOrdersCount: this.rejectedOrdersCount,
      lastRejectionReason: this.lastRejectionReason,
    };
  }

  getUtilization(): RiskUtilizationMetrics {
    return { ...this.latestUtilization };
  }

  getAlerts(): RiskAlert[] {
    return this.alerts.map((a) => ({ ...a }));
  }

  /**
   * Manually pauses trading. Immediately sets halt state so all resting orders
   * are cancelled and any subsequent order submission is strictly rejected.
   */
  pauseTrading(step: number, timestamp: string, reason = 'Manual trading pause engaged by operator'): TradingHaltState {
    this.manuallyPaused = true;
    this.manualPauseReason = reason;
    this.halted = true;
    this.reasonCode = 'MANUAL_PAUSE';
    this.reason = reason;
    this.haltedAtStep = step;

    this.pushAlert(
      timestamp,
      'warning',
      'SYSTEM',
      'Trading Paused Manually',
      `${reason}. All resting orders cancelled; new order placement blocked until resumed.`
    );
    this.lastAlertReasonCode = 'MANUAL_PAUSE';
    return this.getHaltState();
  }

  /**
   * Resumes manual trading pause. If a hard loss/drawdown/volatility/circuit-breaker halt
   * is still breached on the next tick, evaluateTickState will re-engage the appropriate halt.
   */
  resumeTrading(step: number, timestamp: string): TradingHaltState {
    const wasHalted = this.isHalted();
    this.manuallyPaused = false;
    this.manualPauseReason = null;
    this.halted = false;
    this.reasonCode = 'NONE';
    this.reason = null;
    this.haltedAtStep = null;
    this.lastAlertReasonCode = 'NONE';

    if (wasHalted) {
      this.pushAlert(
        timestamp,
        'info',
        'SYSTEM',
        'Trading Resumed',
        `Trading halt cleared at step ${step}. Quoting re-enabled under active Phase 6 risk limits.`
      );
    }
    return this.getHaltState();
  }

  /**
   * Evaluates tick-level risk limits (daily loss, drawdown, volatility, circuit breaker, manual pause)
   * and updates live utilization metrics and structured alerts.
   */
  evaluateTickState(params: {
    step: number;
    timestamp: string;
    accounting: FinancialAccountingSnapshot;
    volatilityBps: number;
    quotedSpreadBps: number;
    circuitBreakerTripped: boolean;
    circuitBreakerReason: string | null;
  }): { haltState: TradingHaltState; utilization: RiskUtilizationMetrics } {
    const {
      step,
      timestamp,
      accounting,
      volatilityBps,
      quotedSpreadBps,
      circuitBreakerTripped,
      circuitBreakerReason,
    } = params;

    const safeVolatilityBps =
      Number.isFinite(volatilityBps) && volatilityBps >= 0 ? volatilityBps : 0;
    const safeQuotedSpreadBps =
      Number.isFinite(quotedSpreadBps) && quotedSpreadBps >= 0 ? quotedSpreadBps : 0;

    const currentDailyLoss = Math.max(0, -(Number.isFinite(accounting.netPnl) ? accounting.netPnl : 0));
    const safeCurrentDrawdown =
      Number.isFinite(accounting.currentDrawdown) && accounting.currentDrawdown >= 0
        ? accounting.currentDrawdown
        : 0;
    const invUtilPct =
      this.config.maxInventoryLimit > 0
        ? (Math.abs(accounting.currentInventory) / this.config.maxInventoryLimit) * 100
        : 0;
    const notionalUtilPct =
      this.config.maxNotionalExposure > 0
        ? (accounting.inventoryExposureNotional / this.config.maxNotionalExposure) * 100
        : 0;
    const drawdownUtilPct =
      this.config.maxDrawdownLimit > 0
        ? (safeCurrentDrawdown / this.config.maxDrawdownLimit) * 100
        : 0;
    const dailyLossUtilPct =
      this.config.maxDailyLoss > 0
        ? (currentDailyLoss / this.config.maxDailyLoss) * 100
        : 0;
    const volatilityUtilPct =
      this.config.maxVolatilityThresholdBps > 0
        ? (safeVolatilityBps / this.config.maxVolatilityThresholdBps) * 100
        : 0;
    const spreadUtilPct =
      this.config.maxPermittedSpreadBps > 0
        ? (safeQuotedSpreadBps / this.config.maxPermittedSpreadBps) * 100
        : 0;

    this.latestUtilization = {
      inventoryUtilizationPct: Number(invUtilPct.toFixed(1)),
      notionalExposureUtilizationPct: Number(notionalUtilPct.toFixed(1)),
      drawdownUtilizationPct: Number(drawdownUtilPct.toFixed(1)),
      dailyLossUtilizationPct: Number(dailyLossUtilPct.toFixed(1)),
      volatilityUtilizationPct: Number(volatilityUtilPct.toFixed(1)),
      spreadUtilizationPct: Number(spreadUtilPct.toFixed(1)),
      currentDailyLoss: Number(currentDailyLoss.toFixed(2)),
      currentVolatilityBps: Number(safeVolatilityBps.toFixed(2)),
      currentQuotedSpreadBps: Number(safeQuotedSpreadBps.toFixed(2)),
    };

    // Determine active halt reason in strict priority order
    let nextCode: TradingHaltReasonCode = 'NONE';
    let nextReason: string | null = null;

    if (this.manuallyPaused) {
      nextCode = 'MANUAL_PAUSE';
      nextReason = this.manualPauseReason ?? 'Manual trading pause active';
    } else if (currentDailyLoss >= this.config.maxDailyLoss) {
      nextCode = 'DAILY_LOSS_LIMIT';
      nextReason = `Daily simulated loss ($${currentDailyLoss.toFixed(2)}) reached limit ($${this.config.maxDailyLoss.toFixed(2)})`;
    } else if (safeCurrentDrawdown >= this.config.maxDrawdownLimit) {
      nextCode = 'MAX_DRAWDOWN_LIMIT';
      nextReason = `Drawdown ($${safeCurrentDrawdown.toFixed(2)}) reached limit ($${this.config.maxDrawdownLimit.toFixed(2)})`;
    } else if (
      this.config.circuitBreakerEnabled &&
      circuitBreakerTripped
    ) {
      nextCode = 'CIRCUIT_BREAKER';
      nextReason = circuitBreakerReason ?? 'Adverse-selection circuit breaker tripped';
    } else if (safeVolatilityBps >= this.config.maxVolatilityThresholdBps) {
      nextCode = 'VOLATILITY_THRESHOLD';
      nextReason = `Short-term volatility (${safeVolatilityBps.toFixed(2)} bps) exceeded threshold (${this.config.maxVolatilityThresholdBps.toFixed(2)} bps)`;
    }

    if (nextCode !== 'NONE') {
      if (!this.halted || this.reasonCode !== nextCode) {
        this.haltedAtStep = this.haltedAtStep ?? step;
        if (nextCode !== this.lastAlertReasonCode && nextCode !== 'MANUAL_PAUSE') {
          const category =
            nextCode === 'DAILY_LOSS_LIMIT' || nextCode === 'MAX_DRAWDOWN_LIMIT'
              ? 'DRAWDOWN'
              : nextCode === 'CIRCUIT_BREAKER'
                ? 'ADVERSE_SELECTION'
                : 'SPREAD';
          this.pushAlert(
            timestamp,
            'critical',
            category,
            `Trading Halt: ${nextCode.replace(/_/g, ' ')}`,
            `${nextReason}. All active quotes cancelled and new order placement blocked.`
          );
          this.lastAlertReasonCode = nextCode;
        }
      }
      this.halted = true;
      this.reasonCode = nextCode;
      this.reason = nextReason;
    } else if (
      this.halted &&
      (this.reasonCode === 'DAILY_LOSS_LIMIT' || this.reasonCode === 'MAX_DRAWDOWN_LIMIT')
    ) {
      // Hard kill-switch latch: loss & drawdown halts remain engaged until explicit
      // operator resumeTrading() or session reset(), preventing MTM bounce flicker.
    } else {
      // Auto-recover transient volatility or circuit-breaker halts once condition clears.
      if (this.halted && this.reasonCode === 'VOLATILITY_THRESHOLD') {
        this.pushAlert(
          timestamp,
          'info',
          'SYSTEM',
          'Volatility Halt Cleared',
          `Volatility normalized to ${safeVolatilityBps.toFixed(2)} bps (< ${this.config.maxVolatilityThresholdBps.toFixed(2)} bps). Quoting resumed.`
        );
      }
      this.halted = false;
      this.reasonCode = 'NONE';
      this.reason = null;
      this.haltedAtStep = null;
      this.lastAlertReasonCode = 'NONE';
    }

    // Emit proactive utilization warning (throttled every 12 steps) when approaching hard caps
    if (!this.halted && step - this.lastUtilizationWarningStep >= 12) {
      if (notionalUtilPct >= 85) {
        this.pushAlert(
          timestamp,
          'warning',
          'INVENTORY',
          'Notional Exposure Approaching Limit',
          `Gross notional exposure $${accounting.inventoryExposureNotional.toFixed(2)} is at ${notionalUtilPct.toFixed(1)}% of $${this.config.maxNotionalExposure.toFixed(0)} cap.`
        );
        this.lastUtilizationWarningStep = step;
      } else if (dailyLossUtilPct >= 75 || drawdownUtilPct >= 75) {
        this.pushAlert(
          timestamp,
          'warning',
          'DRAWDOWN',
          'Loss / Drawdown Budget Warning',
          `Daily loss ${dailyLossUtilPct.toFixed(1)}% of limit ($${currentDailyLoss.toFixed(2)}/$${this.config.maxDailyLoss}), drawdown ${drawdownUtilPct.toFixed(1)}% ($${accounting.currentDrawdown.toFixed(2)}/$${this.config.maxDrawdownLimit}).`
        );
        this.lastUtilizationWarningStep = step;
      }
    }

    return {
      haltState: this.getHaltState(),
      utilization: this.getUtilization(),
    };
  }

  /**
   * Computes remaining integer unit capacity on a given side obeying BOTH
   * maxInventoryLimit (and strategy limit) AND maxNotionalExposure.
   */
  getRemainingSideCapacity(params: {
    side: OrderSide;
    position: number;
    referencePrice: number;
    maxLongStrategyLimit?: number;
    maxShortStrategyLimit?: number;
  }): number {
    const { side, position, referencePrice } = params;
    const hardLong = Math.min(
      this.config.maxInventoryLimit,
      params.maxLongStrategyLimit ?? this.config.maxInventoryLimit
    );
    const hardShort = Math.min(
      this.config.maxInventoryLimit,
      params.maxShortStrategyLimit ?? this.config.maxInventoryLimit
    );

    const invCap =
      side === 'BUY'
        ? Math.max(0, hardLong - position)
        : Math.max(0, hardShort + position);

    if (!Number.isFinite(referencePrice) || referencePrice <= 0) {
      return 0;
    }

    // Notional exposure cap applies to resulting |position + signedQty| * referencePrice <= maxNotionalExposure
    const maxUnitsByNotional = Math.floor(
      (this.config.maxNotionalExposure + 1e-9) / referencePrice
    );
    const notionalCap =
      side === 'BUY'
        ? Math.max(0, maxUnitsByNotional - position)
        : Math.max(0, maxUnitsByNotional + position);

    return Math.max(0, Math.min(invCap, notionalCap));
  }

  /**
   * Pre-trade order validation gate. Rejects any invalid price, invalid quantity,
   * post-halt order, or order that would breach maxOrderQuantity, maxInventoryLimit,
   * or maxNotionalExposure. Tracks rejection telemetry.
   */
  validateOrderPlacement(params: {
    side: OrderSide;
    price: number;
    quantity: number;
    position: number;
    markPrice: number;
  }): OrderValidationResult {
    const reject = (reason: string): OrderValidationResult => {
      this.rejectedOrdersCount += 1;
      this.lastRejectionReason = reason;
      return { allowed: false, reason };
    };

    if (this.isHalted()) {
      return reject(`Trading halted (${this.reasonCode}): ${this.reason ?? 'no new orders permitted'}`);
    }

    if (!Number.isFinite(params.price) || params.price <= 0) {
      return reject(`Invalid order price (${String(params.price)}): must be finite and positive.`);
    }

    if (!Number.isInteger(params.quantity) || params.quantity <= 0) {
      return reject(`Invalid order quantity (${String(params.quantity)}): must be a positive integer.`);
    }

    if (params.quantity > this.config.maxOrderQuantity) {
      return reject(
        `Order quantity (${params.quantity}) exceeds maxOrderQuantity (${this.config.maxOrderQuantity}).`
      );
    }

    const signedDelta = params.side === 'BUY' ? params.quantity : -params.quantity;
    const projectedPosition = params.position + signedDelta;
    // Allow strictly risk-reducing orders ONLY if they do not flip across zero into a breach
    const isStrictlyReducing =
      params.position !== 0 &&
      Math.abs(projectedPosition) < Math.abs(params.position) &&
      (projectedPosition === 0 || Math.sign(projectedPosition) === Math.sign(params.position));

    if (!isStrictlyReducing && Math.abs(projectedPosition) > this.config.maxInventoryLimit) {
      return reject(
        `${params.side} order of ${params.quantity} would push inventory to ${projectedPosition}, exceeding ±${this.config.maxInventoryLimit} limit.`
      );
    }

    const refPrice =
      Number.isFinite(params.markPrice) && params.markPrice > 0 ? params.markPrice : params.price;
    const projectedNotional = Math.abs(projectedPosition) * refPrice;
    if (!isStrictlyReducing && projectedNotional > this.config.maxNotionalExposure + 1e-6) {
      return reject(
        `${params.side} order would raise notional exposure to $${projectedNotional.toFixed(2)}, exceeding $${this.config.maxNotionalExposure.toFixed(2)} limit.`
      );
    }

    return { allowed: true, reason: null };
  }

  /**
   * Gates a strategy quote proposal against all hard Phase 6 controls:
   *  - Halts both sides immediately if trading is halted
   *  - Suppresses any side that has zero remaining inventory or notional capacity
   *  - Caps bidSize and askSize to min(maxOrderQuantity, remainingSideCapacity)
   *  - Enforces maxPermittedSpreadBps when both sides are active (clamps around midpoint, preserving Bid < Ask)
   */
  gateQuoteProposal(input: QuoteGateInput): QuoteGateOutput {
    if (this.isHalted()) {
      return {
        bidPrice: null,
        askPrice: null,
        bidSize: 0,
        askSize: 0,
        bidBlockedReason: `Trading halted (${this.reasonCode})`,
        askBlockedReason: `Trading halted (${this.reasonCode})`,
        spreadClamped: false,
        resultingSpreadBps: null,
      };
    }

    let bidPrice =
      input.bidPrice !== null && Number.isFinite(input.bidPrice) && input.bidPrice > 0
        ? input.bidPrice
        : null;
    let askPrice =
      input.askPrice !== null && Number.isFinite(input.askPrice) && input.askPrice > 0
        ? input.askPrice
        : null;

    let bidBlockedReason: string | null = null;
    let askBlockedReason: string | null = null;

    const refPrice =
      Number.isFinite(input.markPrice) && input.markPrice > 0
        ? input.markPrice
        : bidPrice ?? askPrice ?? 100;

    // 1. Remaining capacity check (inventory + notional exposure) & maxOrderQuantity cap
    const bidCap = this.getRemainingSideCapacity({
      side: 'BUY',
      position: input.position,
      referencePrice: refPrice,
      maxLongStrategyLimit: input.maxLongStrategyLimit,
      maxShortStrategyLimit: input.maxShortStrategyLimit,
    });
    const askCap = this.getRemainingSideCapacity({
      side: 'SELL',
      position: input.position,
      referencePrice: refPrice,
      maxLongStrategyLimit: input.maxLongStrategyLimit,
      maxShortStrategyLimit: input.maxShortStrategyLimit,
    });

    let bidSize =
      bidPrice !== null && Number.isInteger(input.bidSize) && input.bidSize > 0
        ? Math.min(input.bidSize, this.config.maxOrderQuantity, bidCap)
        : 0;
    let askSize =
      askPrice !== null && Number.isInteger(input.askSize) && input.askSize > 0
        ? Math.min(input.askSize, this.config.maxOrderQuantity, askCap)
        : 0;

    if (bidPrice !== null && bidSize <= 0) {
      bidPrice = null;
      bidBlockedReason =
        bidCap <= 0
          ? 'BUY suppressed: inventory or notional exposure limit reached'
          : 'BUY suppressed: zero permitted size';
    }
    if (askPrice !== null && askSize <= 0) {
      askPrice = null;
      askBlockedReason =
        askCap <= 0
          ? 'SELL suppressed: inventory or notional exposure limit reached'
          : 'SELL suppressed: zero permitted size';
    }

    // 2. Enforce maxPermittedSpreadBps when both sides are quoted
    let spreadClamped = false;
    let resultingSpreadBps: number | null = null;
    const safeTick = Number.isFinite(input.tickSize) && input.tickSize > 0 ? input.tickSize : 0.01;

    if (bidPrice !== null && askPrice !== null) {
      if (bidPrice >= askPrice) {
        askPrice = Number((bidPrice + safeTick).toFixed(6));
      }
      const mid = (bidPrice + askPrice) / 2;
      const spreadBps = ((askPrice - bidPrice) / refPrice) * 10000;

      if (spreadBps > this.config.maxPermittedSpreadBps) {
        const maxSpreadAbs = Math.max(
          safeTick,
          (this.config.maxPermittedSpreadBps * 1e-4) * refPrice
        );
        const half = maxSpreadAbs / 2;
        const clampedBid = Math.max(
          safeTick,
          Math.floor((mid - half) / safeTick + 1e-9) * safeTick
        );
        let clampedAsk = Math.ceil((mid + half) / safeTick - 1e-9) * safeTick;
        // Keep within maxPermittedSpreadBps while strictly preserving Bid < Ask
        while (
          clampedAsk - clampedBid > maxSpreadAbs + 1e-9 &&
          clampedAsk - clampedBid > safeTick * 1.5
        ) {
          clampedAsk -= safeTick;
        }
        if (clampedAsk <= clampedBid) {
          clampedAsk = clampedBid + safeTick;
        }
        bidPrice = Number(clampedBid.toFixed(6));
        askPrice = Number(clampedAsk.toFixed(6));
        spreadClamped = true;
      }

      resultingSpreadBps = Number((((askPrice - bidPrice) / refPrice) * 10000).toFixed(2));
    }

    return {
      bidPrice,
      askPrice,
      bidSize,
      askSize,
      bidBlockedReason,
      askBlockedReason,
      spreadClamped,
      resultingSpreadBps,
    };
  }

  /**
   * Computes passive maker fee for an executed fill using makerFeeBps.
   */
  computeMakerFee(execPrice: number, quantity: number): number {
    if (!Number.isFinite(execPrice) || execPrice <= 0 || quantity <= 0 || this.config.makerFeeBps <= 0) {
      return 0;
    }
    return Number((execPrice * quantity * this.config.makerFeeBps * 1e-4).toFixed(6));
  }

  private pushAlert(
    timestamp: string,
    severity: AlertSeverity,
    category: RiskAlert['category'],
    title: string,
    message: string
  ): void {
    this.alertSeq += 1;
    this.alerts.unshift({
      id: `RISK-ALT-${String(this.alertSeq).padStart(4, '0')}`,
      timestamp: timestamp.slice(0, 8),
      severity,
      category,
      title,
      message,
      acknowledged: false,
      isPlaceholder: false,
    });
    if (this.alerts.length > MAX_RISK_ALERTS) {
      this.alerts.pop();
    }
  }
}
