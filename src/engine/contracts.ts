/**
 * Architectural interfaces for the 11 core quantitative engine modules.
 * These contracts establish strict separation between the trading engine,
 * the Express API layer, the React UI, and any future Yubi tournament adapter.
 */

import type {
  ActiveQuote,
  ExecutedTrade,
  OrderBookSnapshot,
  RiskAlert,
  RiskLevel,
  SimulationSettings,
} from './types.ts';

export interface SeededRandomGenerator {
  readonly seed: number;
  next(): number;
  nextGaussian(mean?: number, stdDev?: number): number;
  reset(seed?: number): void;
}

export interface MarketTick {
  step: number;
  timestamp: string;
  midPrice: number;
  volatility: number;
  regime: 'CALM' | 'TRENDING' | 'TOXIC_BURST';
}

export interface IMarketDataEngine {
  readonly name: string;
  reset(seed: number): void;
  nextTick(): MarketTick;
}

export interface IOrderBookEngine {
  readonly name: string;
  getSnapshot(): OrderBookSnapshot;
}

export interface MarketMicrostructureMetrics {
  imbalance: number;
  microPrice: number;
  realizedVolatility: number;
  orderFlowImbalance: number;
}

export interface IMarketAnalysisEngine {
  readonly name: string;
  analyze(book: OrderBookSnapshot): MarketMicrostructureMetrics;
}

export interface IFairPriceEstimator {
  readonly name: string;
  estimate(book: OrderBookSnapshot, metrics: MarketMicrostructureMetrics): number;
}

export interface QuoteProposal {
  bidPrice: number;
  bidSize: number;
  askPrice: number;
  askSize: number;
  reservationPrice: number;
  halfSpreadBps: number;
}

export interface IMarketMakingStrategyEngine {
  readonly name: string;
  computeQuotes(params: {
    fairPrice: number;
    inventory: number;
    toxicityScore: number;
    volatility: number;
    settings: SimulationSettings;
  }): QuoteProposal;
}

export interface IInventoryManager {
  readonly name: string;
  getPosition(): number;
  getAverageEntryPrice(): number;
  getRealizedPnl(): number;
  getUnrealizedPnl(markPrice: number): number;
}

export interface IOrderExecutionEngine {
  readonly name: string;
  getActiveQuotes(): ActiveQuote[];
  getRecentTrades(): ExecutedTrade[];
}

export interface AdverseSelectionAssessment {
  toxicityScore: number;
  vpinEstimate: number;
  adverseFillRatio: number;
  defensiveSpreadMultiplier: number;
}

export interface IAdverseSelectionDetector {
  readonly name: string;
  evaluate(recentTrades: ExecutedTrade[], book: OrderBookSnapshot): AdverseSelectionAssessment;
}

export interface RiskEvaluation {
  level: RiskLevel;
  quotingAllowed: boolean;
  alerts: RiskAlert[];
}

export interface IRiskManagementEngine {
  readonly name: string;
  evaluate(params: {
    inventory: number;
    netPnl: number;
    drawdownPct: number;
    toxicityScore: number;
    settings: SimulationSettings;
  }): RiskEvaluation;
}

export interface BacktestSummary {
  seed: number;
  totalSteps: number;
  netPnl: number;
  sharpeRatio: number;
  maxDrawdownPct: number;
  fillCount: number;
}

export interface IBacktestingEngine {
  readonly name: string;
  run(settings: SimulationSettings, steps: number): BacktestSummary;
}

export interface IPerformanceAnalyticsEngine {
  readonly name: string;
  computeSharpe(returns: number[]): number;
  computeMaxDrawdown(equityCurve: number[]): number;
}
