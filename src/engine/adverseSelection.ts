/**
 * Adverse Selection Detector & Risk Protection Engine (Modules 08 & 09 — Phase 5, Parts B & C).
 *
 * PART B — Adverse Selection Detector:
 *   Evaluates 6 normalized microstructure & execution signals:
 *     1. Short-term price movements (rolling momentum + 1-step shock)
 *     2. Order-flow imbalance (normalized OFI)
 *     3. Market volatility (short-horizon realized volatility)
 *     4. Microprice movement (microprice-mid divergence + step shift)
 *     5. Recent trade direction (rolling signed aggressive flow imbalance)
 *     6. Post-fill markout (realized adverse mid-price move after recent fills)
 *   Produces a configurable weighted toxicity risk score in [0, 1], classifies into
 *   NORMAL | ELEVATED | HIGH | CRITICAL, identifies the threatened side, and generates
 *   a clear human-readable explanation citing the driving signals.
 *
 * PART C — Protective Actions & Configurable Circuit Breaker:
 *   - Widens spreads & reduces quote sizes smoothly as toxicity rises
 *   - Avoids quoting on the vulnerable side & cancels exposed quotes in HIGH/CRITICAL risk
 *   - Trips configurable circuit breaker on sustained critical toxicity or drawdown breach,
 *     pausing quoting with automatic cooldown recovery or manual operator reset
 *   - Emits live structured RiskAlerts and ProtectiveActionEvents
 */

import type {
  AdverseSelectionConfig,
  AdverseSelectionSignalContribution,
  AdverseSelectionSnapshot,
  CircuitBreakerState,
  MarketAnalysisPoint,
  MarketTrade,
  OrderFillEvent,
  ProtectionDirective,
  ProtectiveActionEvent,
  ProtectiveActionType,
  RiskAlert,
  ThreatDirection,
  ToxicityHistoryPoint,
  ToxicityRiskRegime,
} from './types.ts';

export const DEFAULT_ADVERSE_SELECTION_CONFIG: AdverseSelectionConfig = {
  priceMoveWeight: 0.18,
  ofiWeight: 0.22,
  volatilityWeight: 0.16,
  micropriceWeight: 0.14,
  tradeDirectionWeight: 0.15,
  markoutWeight: 0.15,
  elevatedThreshold: 0.35,
  highThreshold: 0.56,
  criticalThreshold: 0.76,
  markoutHorizonSteps: 3,
  circuitBreakerEnabled: true,
  circuitBreakerToxicityThreshold: 0.78,
  circuitBreakerConsecutiveTicks: 2,
  circuitBreakerMaxDrawdown: 500,
  circuitBreakerCooldownSteps: 8,
  autoResumeAfterCooldown: true,
};

const MAX_PROTECTIVE_LOG = 120;
const MAX_ALERTS = 60;
const MAX_TOXICITY_HISTORY = 180;
const TRADE_DIRECTION_WINDOW = 20;

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export class AdverseSelectionDetector {
  readonly name = 'AdverseSelectionDetector';

  private config: AdverseSelectionConfig;
  private prevMicroPrice: number | null = null;
  private prevMidPrice: number | null = null;
  private recentMarketTrades: MarketTrade[] = [];

  constructor(initialConfig: Partial<AdverseSelectionConfig> = {}) {
    this.config = { ...DEFAULT_ADVERSE_SELECTION_CONFIG, ...initialConfig };
  }

  getConfig(): AdverseSelectionConfig {
    return { ...this.config };
  }

  updateConfig(next: AdverseSelectionConfig): AdverseSelectionConfig {
    this.config = { ...next };
    return this.getConfig();
  }

  reset(): void {
    this.prevMicroPrice = null;
    this.prevMidPrice = null;
    this.recentMarketTrades = [];
  }

  evaluate(params: {
    step: number;
    timestamp: string;
    analysis: MarketAnalysisPoint;
    stepTrades: MarketTrade[];
    recentFills: OrderFillEvent[];
  }): AdverseSelectionSnapshot {
    const { step, timestamp, analysis, stepTrades, recentFills } = params;

    if (Array.isArray(stepTrades)) {
      for (const trade of stepTrades) {
        if (
          trade &&
          (trade.side === 'BUY' || trade.side === 'SELL') &&
          Number.isFinite(trade.price) &&
          trade.price > 0 &&
          Number.isFinite(trade.quantity) &&
          trade.quantity > 0
        ) {
          this.recentMarketTrades.push(trade);
        }
      }
    }
    if (this.recentMarketTrades.length > TRADE_DIRECTION_WINDOW) {
      this.recentMarketTrades = this.recentMarketTrades.slice(-TRADE_DIRECTION_WINDOW);
    }

    const hasValidMid = Number.isFinite(analysis.midPrice) && analysis.midPrice > 0;
    const mid = hasValidMid ? analysis.midPrice : (this.prevMidPrice ?? 0);
    const safeSpread = Number.isFinite(analysis.spread) && analysis.spread >= 0 ? analysis.spread : 0;
    const halfSpread = mid > 0 ? Math.max(safeSpread * 0.5, mid * 0.0001) : 1;
    const safeMomentumBps = Number.isFinite(analysis.priceMomentumBps) ? analysis.priceMomentumBps : 0;
    const safeNormOfi = Number.isFinite(analysis.normalizedOfi) ? analysis.normalizedOfi : 0;
    const safeVolBps =
      Number.isFinite(analysis.shortTermVolatilityBps) && analysis.shortTermVolatilityBps >= 0
        ? analysis.shortTermVolatilityBps
        : 0;
    const hasValidMicro = Number.isFinite(analysis.microPrice) && analysis.microPrice > 0;
    const safeMicro = hasValidMicro ? analysis.microPrice : mid;

    // 1. Short-term price movements (1-step return + rolling momentum in bps)
    const stepReturnBps =
      hasValidMid && this.prevMidPrice && this.prevMidPrice > 0
        ? ((mid - this.prevMidPrice) / this.prevMidPrice) * 10000
        : 0;
    const priceMoveMagnitudeBps = Math.max(
      Math.abs(safeMomentumBps),
      Math.abs(stepReturnBps) * 1.4
    );
    const priceMoveScore = clamp(priceMoveMagnitudeBps / 22, 0, 1);
    const priceDir: 'BUY_PRESSURE' | 'SELL_PRESSURE' | 'NEUTRAL' =
      safeMomentumBps > 3 || stepReturnBps > 2.5
        ? 'BUY_PRESSURE'
        : safeMomentumBps < -3 || stepReturnBps < -2.5
          ? 'SELL_PRESSURE'
          : 'NEUTRAL';

    // 2. Order-flow imbalance
    const ofiScore = clamp(Math.abs(safeNormOfi), 0, 1);
    const ofiDir: 'BUY_PRESSURE' | 'SELL_PRESSURE' | 'NEUTRAL' =
      safeNormOfi > 0.25
        ? 'BUY_PRESSURE'
        : safeNormOfi < -0.25
          ? 'SELL_PRESSURE'
          : 'NEUTRAL';

    // 3. Market volatility (bps per step; normal ~5.5 bps, high vol ~20+ bps)
    const volScore = clamp(Math.max(0, safeVolBps - 3) / 18, 0, 1);

    // 4. Microprice movement (deviation from mid + step-to-step microprice jump)
    const microShiftBps =
      hasValidMicro && this.prevMicroPrice && this.prevMicroPrice > 0
        ? ((safeMicro - this.prevMicroPrice) / this.prevMicroPrice) * 10000
        : 0;
    const microDivHalfSpreads = mid > 0 ? Math.abs(safeMicro - mid) / halfSpread : 0;
    const microScore = clamp(
      0.5 * clamp(microDivHalfSpreads / 0.85, 0, 1) +
        0.5 * clamp(Math.abs(microShiftBps) / 14, 0, 1),
      0,
      1
    );
    const microDir: 'BUY_PRESSURE' | 'SELL_PRESSURE' | 'NEUTRAL' =
      safeMicro - mid > halfSpread * 0.2 || microShiftBps > 2
        ? 'BUY_PRESSURE'
        : safeMicro - mid < -halfSpread * 0.2 || microShiftBps < -2
          ? 'SELL_PRESSURE'
          : 'NEUTRAL';

    // 5. Recent trade direction skew (volume-weighted signed market flow)
    let buyVol = 0;
    let sellVol = 0;
    let informedVol = 0;
    for (const t of this.recentMarketTrades) {
      if (t.side === 'BUY') buyVol += t.quantity;
      else sellVol += t.quantity;
      if (t.flowType === 'INFORMED') informedVol += t.quantity;
    }
    const totalDirVol = buyVol + sellVol;
    const signedDirRatio = totalDirVol > 0 ? (buyVol - sellVol) / totalDirVol : 0;
    const informedRatio = totalDirVol > 0 ? informedVol / totalDirVol : 0;
    const tradeDirScore = clamp(
      0.65 * Math.abs(signedDirRatio) + 0.35 * informedRatio,
      0,
      1
    );
    const tradeDir: 'BUY_PRESSURE' | 'SELL_PRESSURE' | 'NEUTRAL' =
      signedDirRatio > 0.25
        ? 'BUY_PRESSURE'
        : signedDirRatio < -0.25
          ? 'SELL_PRESSURE'
          : 'NEUTRAL';

    // 6. Post-fill markout (adverse markout on recently evaluated agent fills)
    const evaluatedFills = recentFills
      .filter((f) => f.markoutBps !== null && Number.isFinite(f.markoutBps))
      .slice(0, 12);
    let avgMarkoutBps = 0;
    let adverseFillCount = 0;
    let adverseBuyCount = 0;
    let adverseSellCount = 0;
    if (evaluatedFills.length > 0) {
      let sum = 0;
      for (const f of evaluatedFills) {
        const mk = f.markoutBps ?? 0;
        sum += mk;
        if (mk < -0.5) {
          adverseFillCount += 1;
          if (f.side === 'BUY') adverseBuyCount += 1;
          else adverseSellCount += 1;
        }
      }
      avgMarkoutBps = sum / evaluatedFills.length;
    }
    const adverseFillPct =
      evaluatedFills.length > 0 ? (adverseFillCount / evaluatedFills.length) * 100 : 0;
    // Negative average markout scales smoothly to [0, 1] (at -12 bps -> 1.0)
    const markoutScore =
      evaluatedFills.length > 0 ? clamp(Math.max(0, -avgMarkoutBps) / 12, 0, 1) : 0;
    const markoutDir: 'BUY_PRESSURE' | 'SELL_PRESSURE' | 'NEUTRAL' =
      adverseSellCount > adverseBuyCount
        ? 'BUY_PRESSURE' // buyers lifting our asks then price keeps rising
        : adverseBuyCount > adverseSellCount
          ? 'SELL_PRESSURE' // sellers hitting our bids then price keeps dropping
          : 'NEUTRAL';

    if (hasValidMid) {
      this.prevMidPrice = mid;
    }
    if (hasValidMicro) {
      this.prevMicroPrice = safeMicro;
    }

    // Normalize weights cleanly so arbitrary user configs sum to 1.0
    const rawWeights = [
      this.config.priceMoveWeight,
      this.config.ofiWeight,
      this.config.volatilityWeight,
      this.config.micropriceWeight,
      this.config.tradeDirectionWeight,
      this.config.markoutWeight,
    ];
    const weightSum = rawWeights.reduce((a, b) => a + b, 0) || 1;
    const nw = rawWeights.map((w) => w / weightSum);

    const signals: AdverseSelectionSignalContribution[] = [
      {
        key: 'PRICE_MOVE',
        label: 'Short-Term Price Movement',
        rawValue: `${safeMomentumBps >= 0 ? '+' : ''}${safeMomentumBps.toFixed(1)} bps (Δ ${stepReturnBps >= 0 ? '+' : ''}${stepReturnBps.toFixed(1)})`,
        normalizedScore: Number(priceMoveScore.toFixed(3)),
        weight: Number(nw[0].toFixed(3)),
        contribution: Number((priceMoveScore * nw[0]).toFixed(4)),
        direction: priceDir,
        summary:
          priceMoveScore >= 0.5
            ? `Rapid directional price excursion (${priceMoveMagnitudeBps.toFixed(1)} bps)`
            : 'Contained short-horizon price drift',
      },
      {
        key: 'OFI',
        label: 'Order-Flow Imbalance',
        rawValue: `${safeNormOfi >= 0 ? '+' : ''}${(safeNormOfi * 100).toFixed(0)}%`,
        normalizedScore: Number(ofiScore.toFixed(3)),
        weight: Number(nw[1].toFixed(3)),
        contribution: Number((ofiScore * nw[1]).toFixed(4)),
        direction: ofiDir,
        summary:
          ofiScore >= 0.55
            ? `One-sided ${ofiDir === 'BUY_PRESSURE' ? 'buy' : 'sell'} queue depletion`
            : 'Balanced order-flow queue pressure',
      },
      {
        key: 'VOLATILITY',
        label: 'Market Volatility',
        rawValue: `${safeVolBps.toFixed(1)} bps/step`,
        normalizedScore: Number(volScore.toFixed(3)),
        weight: Number(nw[2].toFixed(3)),
        contribution: Number((volScore * nw[2]).toFixed(4)),
        direction: 'NEUTRAL',
        summary:
          volScore >= 0.5
            ? `Elevated realized volatility (${safeVolBps.toFixed(1)} bps)`
            : 'Stable realized volatility',
      },
      {
        key: 'MICROPRICE',
        label: 'Microprice Movement',
        rawValue: `${microShiftBps >= 0 ? '+' : ''}${microShiftBps.toFixed(1)} bps (${microDivHalfSpreads.toFixed(2)}× hs)`,
        normalizedScore: Number(microScore.toFixed(3)),
        weight: Number(nw[3].toFixed(3)),
        contribution: Number((microScore * nw[3]).toFixed(4)),
        direction: microDir,
        summary:
          microScore >= 0.5
            ? 'Microprice shifting rapidly across touch'
            : 'Microprice anchored near mid-price',
      },
      {
        key: 'TRADE_DIRECTION',
        label: 'Recent Trade Direction',
        rawValue: `${signedDirRatio >= 0 ? '+' : ''}${(signedDirRatio * 100).toFixed(0)}% net (${(informedRatio * 100).toFixed(0)}% inf)`,
        normalizedScore: Number(tradeDirScore.toFixed(3)),
        weight: Number(nw[4].toFixed(3)),
        contribution: Number((tradeDirScore * nw[4]).toFixed(4)),
        direction: tradeDir,
        summary:
          tradeDirScore >= 0.5
            ? `Persistent aggressive ${tradeDir === 'BUY_PRESSURE' ? 'buying' : 'selling'} tape`
            : 'Two-sided balanced tape',
      },
      {
        key: 'POST_FILL_MARKOUT',
        label: 'Post-Fill Markout',
        rawValue:
          evaluatedFills.length > 0
            ? `${avgMarkoutBps >= 0 ? '+' : ''}${avgMarkoutBps.toFixed(2)} bps (n=${evaluatedFills.length})`
            : 'Awaiting fills',
        normalizedScore: Number(markoutScore.toFixed(3)),
        weight: Number(nw[5].toFixed(3)),
        contribution: Number((markoutScore * nw[5]).toFixed(4)),
        direction: markoutDir,
        summary:
          markoutScore >= 0.4
            ? `Adverse post-fill markout (${avgMarkoutBps.toFixed(1)} bps)`
            : evaluatedFills.length > 0
              ? 'Healthy post-fill markout'
              : 'No markout sample yet',
      },
    ];

    const toxicityScore = Number(
      clamp(
        signals.reduce((acc, s) => acc + s.contribution, 0),
        0,
        1
      ).toFixed(4)
    );

    const regime: ToxicityRiskRegime =
      toxicityScore >= this.config.criticalThreshold
        ? 'CRITICAL'
        : toxicityScore >= this.config.highThreshold
          ? 'HIGH'
          : toxicityScore >= this.config.elevatedThreshold
            ? 'ELEVATED'
            : 'NORMAL';

    // Determine which side of our resting quotes is threatened:
    //  - SELL_PRESSURE (aggressive sellers dumping) -> threatens our resting BUY (bid) quote -> BUY_SIDE_TOXIC
    //  - BUY_PRESSURE (aggressive buyers sweeping)  -> threatens our resting SELL (ask) quote -> SELL_SIDE_TOXIC
    let buyPressureWeight = 0;
    let sellPressureWeight = 0;
    for (const s of signals) {
      if (s.direction === 'BUY_PRESSURE') buyPressureWeight += s.contribution;
      if (s.direction === 'SELL_PRESSURE') sellPressureWeight += s.contribution;
    }

    let dominantThreatSide: ThreatDirection = 'NONE';
    if (regime !== 'NORMAL') {
      if (sellPressureWeight > buyPressureWeight * 1.25 && sellPressureWeight >= 0.14) {
        dominantThreatSide = 'BUY_SIDE_TOXIC';
      } else if (buyPressureWeight > sellPressureWeight * 1.25 && buyPressureWeight >= 0.14) {
        dominantThreatSide = 'SELL_SIDE_TOXIC';
      } else if (regime === 'HIGH' || regime === 'CRITICAL') {
        dominantThreatSide = 'TWO_SIDED_TOXIC';
      }
    }

    // Build clear, auditable explanation naming the leading drivers
    const sortedDrivers = [...signals].sort((a, b) => b.contribution - a.contribution);
    const topDrivers = sortedDrivers.filter((s) => s.normalizedScore >= 0.25).slice(0, 3);
    const explanation =
      regime === 'NORMAL'
        ? `Normal microstructure conditions (score ${toxicityScore.toFixed(2)}). All 6 monitored adverse-selection signals remain within baseline thresholds.`
        : `${regime} adverse-selection risk (score ${toxicityScore.toFixed(2)}) driven primarily by ${
            topDrivers.length > 0
              ? topDrivers.map((d) => `${d.label} (${d.rawValue})`).join(', ')
              : sortedDrivers[0].label
          }.${
            dominantThreatSide === 'BUY_SIDE_TOXIC'
              ? ' Aggressive sell flow threatens resting bids.'
              : dominantThreatSide === 'SELL_SIDE_TOXIC'
                ? ' Aggressive buy flow threatens resting asks.'
                : dominantThreatSide === 'TWO_SIDED_TOXIC'
                  ? ' Broad volatility and two-sided adverse risk.'
                  : ''
          }`;

    return {
      step,
      timestamp,
      toxicityScore,
      regime,
      dominantThreatSide,
      signals,
      explanation,
      recentPostFillMarkoutBps: Number(avgMarkoutBps.toFixed(2)),
      adverseMarkoutFillPct: Number(adverseFillPct.toFixed(1)),
    };
  }
}

export class RiskProtectionEngine {
  readonly name = 'RiskProtectionEngine';

  private config: AdverseSelectionConfig;
  private circuitBreaker: CircuitBreakerState = {
    tripped: false,
    reason: null,
    trippedAtStep: null,
    cooldownRemainingSteps: 0,
    consecutiveHighToxicityTicks: 0,
    tripCount: 0,
  };

  private lastRegime: ToxicityRiskRegime = 'NORMAL';
  private actionSeq = 0;
  private alertSeq = 0;
  private protectiveActions: ProtectiveActionEvent[] = [];
  private alerts: RiskAlert[] = [];
  private toxicityHistory: ToxicityHistoryPoint[] = [];

  constructor(initialConfig: Partial<AdverseSelectionConfig> = {}) {
    this.config = { ...DEFAULT_ADVERSE_SELECTION_CONFIG, ...initialConfig };
  }

  updateConfig(next: AdverseSelectionConfig): void {
    this.config = { ...next };
  }

  reset(): void {
    this.circuitBreaker = {
      tripped: false,
      reason: null,
      trippedAtStep: null,
      cooldownRemainingSteps: 0,
      consecutiveHighToxicityTicks: 0,
      tripCount: 0,
    };
    this.lastRegime = 'NORMAL';
    this.actionSeq = 0;
    this.alertSeq = 0;
    this.protectiveActions = [];
    this.alerts = [];
    this.toxicityHistory = [];
  }

  resetCircuitBreaker(step: number, timestamp: string): void {
    if (!this.circuitBreaker.tripped) return;
    this.circuitBreaker.tripped = false;
    this.circuitBreaker.reason = null;
    this.circuitBreaker.trippedAtStep = null;
    this.circuitBreaker.cooldownRemainingSteps = 0;
    this.circuitBreaker.consecutiveHighToxicityTicks = 0;

    this.logAction({
      step,
      timestamp,
      type: 'CIRCUIT_BREAKER_RESUME',
      regime: this.lastRegime,
      toxicityScore: 0,
      description: 'Circuit breaker manually reset by operator; quoting resumed.',
    });
    this.emitAlert({
      timestamp,
      severity: 'info',
      category: 'SYSTEM',
      title: 'Circuit Breaker Reset',
      message: 'Operator cleared the circuit breaker halt and re-enabled automated quoting.',
    });
  }

  recordManualCancelAll(step: number, timestamp: string, cancelledCount: number): void {
    this.logAction({
      step,
      timestamp,
      type: 'MANUAL_CANCEL_ALL',
      regime: this.lastRegime,
      toxicityScore: 0,
      description: `Operator cancelled ${cancelledCount} active resting order(s).`,
    });
    this.emitAlert({
      timestamp,
      severity: 'warning',
      category: 'SYSTEM',
      title: 'Manual Cancel-All Executed',
      message: `Cancelled ${cancelledCount} active order(s) via Risk Management terminal.`,
    });
  }

  evaluate(params: {
    snapshot: AdverseSelectionSnapshot;
    currentDrawdown: number;
    inventory: number;
    maxInventoryLimit: number;
  }): ProtectionDirective {
    const { snapshot, currentDrawdown, inventory, maxInventoryLimit } = params;
    const { step, toxicityScore, regime, dominantThreatSide } = snapshot;
    const timestamp =
      typeof snapshot.timestamp === 'string' && snapshot.timestamp.length > 0
        ? snapshot.timestamp
        : '09:30:00.000';

    // 1. Update Circuit Breaker state machine
    if (this.config.circuitBreakerEnabled) {
      if (toxicityScore >= this.config.circuitBreakerToxicityThreshold) {
        this.circuitBreaker.consecutiveHighToxicityTicks += 1;
      } else {
        this.circuitBreaker.consecutiveHighToxicityTicks = 0;
      }

      if (!this.circuitBreaker.tripped) {
        const toxicityTrip =
          this.circuitBreaker.consecutiveHighToxicityTicks >=
          this.config.circuitBreakerConsecutiveTicks;
        const drawdownTrip =
          this.config.circuitBreakerMaxDrawdown > 0 &&
          currentDrawdown >= this.config.circuitBreakerMaxDrawdown;

        if (toxicityTrip || drawdownTrip) {
          this.circuitBreaker.tripped = true;
          this.circuitBreaker.trippedAtStep = step;
          this.circuitBreaker.cooldownRemainingSteps = this.config.circuitBreakerCooldownSteps;
          this.circuitBreaker.tripCount += 1;
          this.circuitBreaker.reason = drawdownTrip
            ? `Drawdown limit breached ($${currentDrawdown.toFixed(2)} >= $${this.config.circuitBreakerMaxDrawdown.toFixed(2)})`
            : `Sustained critical toxicity (${toxicityScore.toFixed(2)} for ${this.circuitBreaker.consecutiveHighToxicityTicks} ticks)`;

          this.logAction({
            step,
            timestamp,
            type: 'CIRCUIT_BREAKER_PAUSE',
            regime,
            toxicityScore,
            description: `Circuit breaker tripped: ${this.circuitBreaker.reason}. Cancelling all quotes for ${this.config.circuitBreakerCooldownSteps} steps.`,
          });
          this.emitAlert({
            timestamp,
            severity: 'critical',
            category: drawdownTrip ? 'DRAWDOWN' : 'ADVERSE_SELECTION',
            title: 'Circuit Breaker Activated — Quoting Paused',
            message: `${this.circuitBreaker.reason}. All active quotes cancelled.`,
          });
        }
      } else {
        // Count down cooldown ticks
        if (this.circuitBreaker.cooldownRemainingSteps > 0) {
          this.circuitBreaker.cooldownRemainingSteps -= 1;
        }
        const safeToResume =
          this.config.autoResumeAfterCooldown &&
          this.circuitBreaker.cooldownRemainingSteps === 0 &&
          toxicityScore < this.config.highThreshold &&
          (this.config.circuitBreakerMaxDrawdown <= 0 ||
            currentDrawdown < this.config.circuitBreakerMaxDrawdown * 0.95);

        if (safeToResume) {
          this.circuitBreaker.tripped = false;
          this.circuitBreaker.reason = null;
          this.circuitBreaker.trippedAtStep = null;
          this.circuitBreaker.consecutiveHighToxicityTicks = 0;

          this.logAction({
            step,
            timestamp,
            type: 'CIRCUIT_BREAKER_RESUME',
            regime,
            toxicityScore,
            description: `Cooldown complete and toxicity normalized (${toxicityScore.toFixed(2)}). Resuming two-sided quoting.`,
          });
          this.emitAlert({
            timestamp,
            severity: 'info',
            category: 'SYSTEM',
            title: 'Circuit Breaker Cooldown Cleared',
            message: `Toxicity subsided to ${toxicityScore.toFixed(2)}; automated quoting resumed.`,
          });
        }
      }
    } else if (this.circuitBreaker.tripped) {
      this.circuitBreaker.tripped = false;
      this.circuitBreaker.reason = null;
      this.circuitBreaker.cooldownRemainingSteps = 0;
    }

    // 2. Construct Protective Directive based on regime + circuit breaker
    let spreadMultiplier = 1.0;
    let extraSpreadBps = 0;
    let sizeMultiplier = 1.0;
    let suppressBid = false;
    let suppressAsk = false;
    let cancelVulnerableBid = false;
    let cancelVulnerableAsk = false;
    const pauseQuoting = this.circuitBreaker.tripped;
    const activeMeasures: string[] = [];

    if (pauseQuoting) {
      spreadMultiplier = 2.5;
      sizeMultiplier = 0;
      suppressBid = true;
      suppressAsk = true;
      cancelVulnerableBid = true;
      cancelVulnerableAsk = true;
      activeMeasures.push(
        `Circuit Breaker Halt (${this.circuitBreaker.cooldownRemainingSteps} steps cooldown)`
      );
    } else if (regime === 'CRITICAL') {
      spreadMultiplier = 2.1;
      extraSpreadBps = 4.0;
      sizeMultiplier = 0.25;
      if (dominantThreatSide === 'BUY_SIDE_TOXIC') {
        suppressBid = true;
        cancelVulnerableBid = true;
        activeMeasures.push('Suppressing & cancelling vulnerable BID quotes');
      } else if (dominantThreatSide === 'SELL_SIDE_TOXIC') {
        suppressAsk = true;
        cancelVulnerableAsk = true;
        activeMeasures.push('Suppressing & cancelling vulnerable ASK quotes');
      } else {
        cancelVulnerableBid = true;
        cancelVulnerableAsk = true;
        activeMeasures.push('Cancelling vulnerable quotes on both sides');
      }
      activeMeasures.push('Spread ×2.10 (+4.0 bps)', 'Quote Size ×0.25');
    } else if (regime === 'HIGH') {
      spreadMultiplier = 1.65;
      extraSpreadBps = 2.0;
      sizeMultiplier = 0.45;
      if (dominantThreatSide === 'BUY_SIDE_TOXIC') {
        suppressBid = true;
        cancelVulnerableBid = true;
        activeMeasures.push('Avoiding risky BID side (sell-flow surge)');
      } else if (dominantThreatSide === 'SELL_SIDE_TOXIC') {
        suppressAsk = true;
        cancelVulnerableAsk = true;
        activeMeasures.push('Avoiding risky ASK side (buy-flow surge)');
      }
      activeMeasures.push('Spread ×1.65 (+2.0 bps)', 'Quote Size ×0.45');
    } else if (regime === 'ELEVATED') {
      spreadMultiplier = 1.25;
      extraSpreadBps = 0.8;
      sizeMultiplier = 0.72;
      activeMeasures.push('Spread ×1.25 (+0.8 bps)', 'Quote Size ×0.72');
    } else {
      activeMeasures.push('Baseline two-sided quoting (no defensive overrides)');
    }

    // 3. Emit concise transition logs & real alerts (avoid tick-by-tick spam)
    if (regime !== this.lastRegime) {
      if (regime === 'ELEVATED') {
        this.logAction({
          step,
          timestamp,
          type: 'WIDEN_SPREAD',
          regime,
          toxicityScore,
          description: `Elevated risk (${toxicityScore.toFixed(2)}): widening spread ×1.25 and scaling quote size ×0.72.`,
        });
      } else if (regime === 'HIGH') {
        this.logAction({
          step,
          timestamp,
          type: suppressBid || suppressAsk ? 'SUPPRESS_RISKY_SIDE' : 'REDUCE_SIZE',
          regime,
          toxicityScore,
          description: `High risk (${toxicityScore.toFixed(2)}): widening spread ×1.65, size ×0.45${
            suppressBid ? ', cancelling & pausing BID side' : suppressAsk ? ', cancelling & pausing ASK side' : ''
          }.`,
        });
        this.emitAlert({
          timestamp,
          severity: 'warning',
          category: 'ADVERSE_SELECTION',
          title: 'High Adverse Selection Risk Detected',
          message: snapshot.explanation,
        });
      } else if (regime === 'CRITICAL') {
        this.logAction({
          step,
          timestamp,
          type: 'CANCEL_VULNERABLE_QUOTES',
          regime,
          toxicityScore,
          description: `Critical risk (${toxicityScore.toFixed(2)}): cancelling vulnerable resting quotes and cutting size to 25%.`,
        });
        this.emitAlert({
          timestamp,
          severity: 'critical',
          category: 'ADVERSE_SELECTION',
          title: 'Critical Toxicity Regime — Defensive Shield Engaged',
          message: snapshot.explanation,
        });
      }
      this.lastRegime = regime;
    }

    // Inventory limit alert if approaching hard cap
    const invUtil = maxInventoryLimit > 0 ? Math.abs(inventory) / maxInventoryLimit : 0;
    if (invUtil >= 0.95 && (this.alerts.length === 0 || this.alerts[0].category !== 'INVENTORY')) {
      this.emitAlert({
        timestamp,
        severity: 'warning',
        category: 'INVENTORY',
        title: 'Inventory Ceiling Reached',
        message: `Position ${inventory >= 0 ? '+' : ''}${inventory} units is at ${(invUtil * 100).toFixed(0)}% of ±${maxInventoryLimit} hard cap; accumulating side disabled.`,
      });
    }

    // 4. Record rolling toxicity history for dashboard charting (upsert by step)
    const historyPoint: ToxicityHistoryPoint = {
      step,
      timestamp: timestamp.slice(0, 8),
      toxicityScore,
      regime,
      markoutBps: snapshot.recentPostFillMarkoutBps,
      spreadMultiplier,
      sizeMultiplier,
    };
    if (
      this.toxicityHistory.length > 0 &&
      this.toxicityHistory[this.toxicityHistory.length - 1].step === step
    ) {
      this.toxicityHistory[this.toxicityHistory.length - 1] = historyPoint;
    } else {
      this.toxicityHistory.push(historyPoint);
      if (this.toxicityHistory.length > MAX_TOXICITY_HISTORY) {
        this.toxicityHistory.shift();
      }
    }

    return {
      spreadMultiplier,
      extraSpreadBps,
      sizeMultiplier,
      suppressBid,
      suppressAsk,
      cancelVulnerableBid,
      cancelVulnerableAsk,
      pauseQuoting,
      activeMeasures,
    };
  }

  getCircuitBreakerState(): CircuitBreakerState {
    return { ...this.circuitBreaker };
  }

  getProtectiveActions(): ProtectiveActionEvent[] {
    return this.protectiveActions.map((a) => ({ ...a }));
  }

  getAlerts(): RiskAlert[] {
    return this.alerts.map((a) => ({ ...a }));
  }

  getToxicityHistory(): ToxicityHistoryPoint[] {
    return this.toxicityHistory.map((p) => ({ ...p }));
  }

  private logAction(entry: {
    step: number;
    timestamp: string;
    type: ProtectiveActionType;
    regime: ToxicityRiskRegime;
    toxicityScore: number;
    description: string;
  }): void {
    this.actionSeq += 1;
    this.protectiveActions.unshift({
      id: `ACT-${String(this.actionSeq).padStart(4, '0')}`,
      step: entry.step,
      timestamp: entry.timestamp.slice(0, 8),
      type: entry.type,
      regime: entry.regime,
      toxicityScore: Number(entry.toxicityScore.toFixed(3)),
      description: entry.description,
    });
    if (this.protectiveActions.length > MAX_PROTECTIVE_LOG) {
      this.protectiveActions.pop();
    }
  }

  private emitAlert(entry: {
    timestamp: string;
    severity: RiskAlert['severity'];
    category: RiskAlert['category'];
    title: string;
    message: string;
  }): void {
    this.alertSeq += 1;
    this.alerts.unshift({
      id: `ALT-${String(this.alertSeq).padStart(4, '0')}`,
      timestamp: entry.timestamp.slice(0, 8),
      severity: entry.severity,
      category: entry.category,
      title: entry.title,
      message: entry.message,
      acknowledged: false,
      isPlaceholder: false,
    });
    if (this.alerts.length > MAX_ALERTS) {
      this.alerts.pop();
    }
  }
}
