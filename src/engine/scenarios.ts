/**
 * Quantitative regime definitions for the 5 synthetic market scenarios.
 * All parameters are deterministic model coefficients — no hardcoded price paths.
 */

import type { MarketScenarioDefinition, MarketScenarioId } from './types.ts';

export const MARKET_SCENARIOS: Record<MarketScenarioId, MarketScenarioDefinition> = {
  NORMAL: {
    id: 'NORMAL',
    name: 'Normal Market',
    shortLabel: 'Normal',
    description:
      'Balanced buying and selling pressure with mean-reverting microstructure noise and deep two-sided liquidity.',
    driftPerStep: 0.0,
    volatilityPerStep: 0.00055,
    jumpProbability: 0.015,
    jumpMagnitude: 0.0015,
    buyOrderProbability: 0.5,
    orderArrivalRate: 1.5,
    meanOrderSize: 35,
    baseDepthPerLevel: 180,
    baseHalfSpreadTicks: 2,
    toxicBurstProbability: 0.02,
    toxicSweepMultiplier: 1.2,
  },
  BULLISH: {
    id: 'BULLISH',
    name: 'Bullish Market',
    shortLabel: 'Bullish',
    description:
      'Persistent upward reference-price drift with stronger buyer market-order arrival and heavier bid-side replenishment.',
    driftPerStep: 0.00045,
    volatilityPerStep: 0.00065,
    jumpProbability: 0.03,
    jumpMagnitude: 0.0022,
    buyOrderProbability: 0.66,
    orderArrivalRate: 1.9,
    meanOrderSize: 45,
    baseDepthPerLevel: 170,
    baseHalfSpreadTicks: 2,
    toxicBurstProbability: 0.04,
    toxicSweepMultiplier: 1.4,
  },
  BEARISH: {
    id: 'BEARISH',
    name: 'Bearish Market',
    shortLabel: 'Bearish',
    description:
      'Sustained downward price pressure with elevated sell market-order intensity and heavier ask-side supply.',
    driftPerStep: -0.00045,
    volatilityPerStep: 0.0007,
    jumpProbability: 0.035,
    jumpMagnitude: 0.0024,
    buyOrderProbability: 0.34,
    orderArrivalRate: 2.0,
    meanOrderSize: 48,
    baseDepthPerLevel: 165,
    baseHalfSpreadTicks: 3,
    toxicBurstProbability: 0.05,
    toxicSweepMultiplier: 1.5,
  },
  HIGH_VOLATILITY: {
    id: 'HIGH_VOLATILITY',
    name: 'High Volatility Market',
    shortLabel: 'High Vol',
    description:
      'Large frequent price swings, wide spreads, thinner top-of-book depth, and rapid liquidity turnover.',
    driftPerStep: 0.0,
    volatilityPerStep: 0.0021,
    jumpProbability: 0.14,
    jumpMagnitude: 0.0055,
    buyOrderProbability: 0.5,
    orderArrivalRate: 2.8,
    meanOrderSize: 65,
    baseDepthPerLevel: 115,
    baseHalfSpreadTicks: 5,
    toxicBurstProbability: 0.08,
    toxicSweepMultiplier: 1.8,
  },
  TOXIC_FLOW: {
    id: 'TOXIC_FLOW',
    name: 'Toxic Order Flow',
    shortLabel: 'Toxic Flow',
    description:
      'Aggressive directional sweeps by informed traders that deplete book depth immediately prior to adverse reference-price jumps.',
    driftPerStep: 0.0,
    volatilityPerStep: 0.0011,
    jumpProbability: 0.1,
    jumpMagnitude: 0.0042,
    buyOrderProbability: 0.5,
    orderArrivalRate: 2.6,
    meanOrderSize: 75,
    baseDepthPerLevel: 130,
    baseHalfSpreadTicks: 3,
    toxicBurstProbability: 0.34,
    toxicSweepMultiplier: 2.8,
  },
};

export const MARKET_SCENARIO_LIST: MarketScenarioDefinition[] = [
  MARKET_SCENARIOS.NORMAL,
  MARKET_SCENARIOS.BULLISH,
  MARKET_SCENARIOS.BEARISH,
  MARKET_SCENARIOS.HIGH_VOLATILITY,
  MARKET_SCENARIOS.TOXIC_FLOW,
];

export function isMarketScenarioId(val: unknown): val is MarketScenarioId {
  return typeof val === 'string' && val in MARKET_SCENARIOS;
}
