/**
 * Modular Fair Price Estimator (Phase 3).
 *
 * Mathematical Formulation:
 * 1. Normalized Anchor Price:
 *      w_mid_hat   = w_mid / (w_mid + w_micro)
 *      w_micro_hat = w_micro / (w_mid + w_micro)
 *      P_anchor    = w_mid_hat * P_mid + w_micro_hat * P_micro
 *    (Falls back to 0.5 / 0.5 if w_mid + w_micro <= 0.)
 *
 * 2. Dimensionless Normalized Microstructure Signals (all in [-1, 1]):
 *      - OBI_norm  = (Q_bid - Q_ask) / (Q_bid + Q_ask)
 *      - Mom_norm  = tanh(momentum / max(sigma_short * sqrt(W_mom), spread / P_mid, 1e-4))
 *      - OFI_norm  = sum(ofi) / (sum(|ofi|) + scale)
 *
 * 3. Spread-Scaled Fair Price Adjustment:
 *      halfSpread  = max((P_ask - P_bid) / 2, 0)
 *      rawSignal   = alpha * OBI_norm + beta * Mom_norm + gamma * OFI_norm
 *      clampedSig  = clamp(rawSignal, -C_max, +C_max)
 *      P_fair      = P_anchor + clampedSig * halfSpread
 *
 * All parameters come explicitly from MarketAnalysisConfig — zero hidden magic constants.
 */

import type { FairPriceAttribution, MarketAnalysisConfig } from './types.ts';

export interface FairPriceInputs {
  midPrice: number;
  microPrice: number;
  bestBid: number;
  bestAsk: number;
  normalizedImbalance: number;
  normalizedMomentum: number;
  normalizedOfi: number;
}

function safeFinite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(min, Math.min(max, value));
}

export class FairPriceEstimator {
  readonly name = 'FairPriceEstimator';
  private config: MarketAnalysisConfig;

  constructor(config: MarketAnalysisConfig) {
    this.config = { ...config };
  }

  updateConfig(config: MarketAnalysisConfig): void {
    this.config = { ...config };
  }

  getConfig(): MarketAnalysisConfig {
    return { ...this.config };
  }

  estimate(inputs: FairPriceInputs): FairPriceAttribution {
    const mid = Math.max(0, safeFinite(inputs.midPrice, 0));
    const micro = Math.max(0, safeFinite(inputs.microPrice, mid));
    const bid = Math.max(0, safeFinite(inputs.bestBid, mid));
    const ask = Math.max(0, safeFinite(inputs.bestAsk, mid));

    // Normalize anchor weights explicitly
    const rawMidW = Math.max(0, safeFinite(this.config.midPriceWeight, 0));
    const rawMicroW = Math.max(0, safeFinite(this.config.microPriceWeight, 0));
    const weightSum = rawMidW + rawMicroW;

    const normalizedMidWeight = weightSum > 0 ? rawMidW / weightSum : 0.5;
    const normalizedMicroWeight = weightSum > 0 ? rawMicroW / weightSum : 0.5;

    const baseAnchor = normalizedMidWeight * mid + normalizedMicroWeight * micro;
    const halfSpread = ask > bid ? (ask - bid) / 2 : 0;

    // Ensure every dimensionless signal lies strictly in [-1, 1]
    const obi = clamp(inputs.normalizedImbalance, -1, 1);
    const mom = clamp(inputs.normalizedMomentum, -1, 1);
    const ofi = clamp(inputs.normalizedOfi, -1, 1);

    const alpha = Math.max(0, safeFinite(this.config.imbalanceAlpha, 0));
    const beta = Math.max(0, safeFinite(this.config.momentumBeta, 0));
    const gamma = Math.max(0, safeFinite(this.config.ofiGamma, 0));
    const maxHalfSpreads = Math.max(
      0,
      safeFinite(this.config.maxFairAdjustmentHalfSpreads, 2.0)
    );

    const imbalanceAdjustment = alpha * obi * halfSpread;
    const momentumAdjustment = beta * mom * halfSpread;
    const ofiAdjustment = gamma * ofi * halfSpread;

    const unclampedAdjustment = imbalanceAdjustment + momentumAdjustment + ofiAdjustment;
    const maxDollarAdjustment = maxHalfSpreads * halfSpread;
    const totalAdjustment =
      halfSpread > 0
        ? clamp(unclampedAdjustment, -maxDollarAdjustment, maxDollarAdjustment)
        : 0;
    const wasClamped =
      halfSpread > 0 && Math.abs(unclampedAdjustment) > maxDollarAdjustment + 1e-12;

    const fairPrice = Math.max(0, baseAnchor + totalAdjustment);
    const deviationFromMid = fairPrice - mid;
    const deviationFromMidBps = mid > 0 ? (deviationFromMid / mid) * 10000 : 0;

    return {
      normalizedMidWeight: Number(normalizedMidWeight.toFixed(4)),
      normalizedMicroWeight: Number(normalizedMicroWeight.toFixed(4)),
      baseAnchor: Number(baseAnchor.toFixed(6)),
      halfSpread: Number(halfSpread.toFixed(6)),
      normalizedImbalance: Number(obi.toFixed(4)),
      normalizedMomentum: Number(mom.toFixed(4)),
      normalizedOfi: Number(ofi.toFixed(4)),
      imbalanceAdjustment: Number(imbalanceAdjustment.toFixed(6)),
      momentumAdjustment: Number(momentumAdjustment.toFixed(6)),
      ofiAdjustment: Number(ofiAdjustment.toFixed(6)),
      unclampedAdjustment: Number(unclampedAdjustment.toFixed(6)),
      totalAdjustment: Number(totalAdjustment.toFixed(6)),
      wasClamped,
      fairPrice: Number(fairPrice.toFixed(6)),
      deviationFromMid: Number(deviationFromMid.toFixed(6)),
      deviationFromMidBps: Number(deviationFromMidBps.toFixed(2)),
    };
  }
}
