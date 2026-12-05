/**
 * Shared TypeScript types for the YubiMM Reproducible Quantitative Benchmarking Framework.
 * Browser-safe (zero Node.js built-in imports) so both backend/CLI and React UI share one contract.
 */

import type { BacktestStrategyId, MarketScenarioId, StrategyMode } from './types.ts';

export interface BenchmarkEnvironmentInfo {
  dataClassification: 'SIMULATED_SYNTHETIC_NOT_LIVE_MARKET';
  disclaimer: string;
  hardware: {
    cpuModel: string;
    cpuCores: number;
    architecture: string;
    totalMemoryGb: number;
  };
  operatingEnvironment: {
    platform: string;
    release: string;
    hostname?: string;
  };
  softwareVersions: {
    node: string;
    v8: string;
    appVersion: string;
    typescript: string;
    vite: string;
  };
  simulationParameters: {
    symbol: string;
    initialPrice: number;
    tickSize: number;
    depthLevels: number;
    strategyMode: StrategyMode;
    baseHalfSpreadBps: number;
    maxInventoryLimit: number;
    initialCapital: number;
    startingInventory: number;
    scenarioEvents: number;
  };
  costAssumptions: {
    makerFeeBps: number;
    slippageBps: number;
    matchingModel: string;
  };
  seeds: {
    scenarioSeeds: Record<MarketScenarioId, number>;
    scalingSeed: number;
  };
}

export interface LatencyPercentilesUs {
  avgUs: number;
  p50Us: number;
  p95Us: number;
  p99Us: number;
  maxUs: number;
  sampleCount: number;
  sampleStride: number;
}

export interface BenchmarkStrategyScenarioRow {
  scenario: MarketScenarioId;
  scenarioLabel: string;
  seed: number;
  events: number;
  strategyId: BacktestStrategyId;
  strategyName: string;
  shortName: string;
  color: string;

  // Required financial & microstructure metrics
  grossPnl: number;
  netPnl: number;
  realizedPnl: number;
  unrealizedPnl: number;
  totalFees: number;
  totalSlippageCost: number;
  spreadCaptureDollars: number;
  spreadCaptureBps: number;
  fillRatePct: number;
  volumeFillRatePct: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  averageInventory: number;
  averageAbsInventory: number;
  maxInventory: number;
  finalInventory: number;
  postFillMarkoutBps: number | null;
  adverseMarkoutPct: number | null;
  informedFillPct: number;
  avgQuotedSpreadBps: number;

  // Execution & activity
  numberOfTrades: number;
  totalOrdersCreated: number;
  totalTradedVolume: number;
  haltedSteps: number;

  // Measured runtime performance
  elapsedMs: number;
  eventsPerSec: number;
  latency: LatencyPercentilesUs;

  // Accounting integrity
  isInternallyConsistent: boolean;
  accountingDiscrepancy: number;
}

export interface ScenarioMarketMeta {
  scenario: MarketScenarioId;
  scenarioLabel: string;
  seed: number;
  events: number;
  tapeGenerationMs: number;
  startPrice: number;
  endPrice: number;
  priceChangePct: number;
  totalMarketTrades: number;
  informedFlowPct: number;
  avgMarketSpreadBps: number;
  avgVolatilityBps: number;
  peakToxicityScore: number;
}

export type PipelineStageKey =
  | 'marketSimulation'
  | 'marketAnalysis'
  | 'adverseSelection'
  | 'riskEvaluation'
  | 'strategyQuoting'
  | 'orderExecution'
  | 'accountingMtm';

export interface PipelineStageTiming {
  stage: PipelineStageKey;
  label: string;
  totalMs: number;
  avgUsPerEvent: number;
  sharePct: number;
}

export interface WorkloadScalingPoint {
  events: number;
  scenario: MarketScenarioId;
  seed: number;
  elapsedMs: number;
  eventsPerSec: number;
  latency: LatencyPercentilesUs;
  memory: {
    rssBeforeMb: number;
    rssAfterMb: number;
    heapBeforeMb: number;
    heapAfterMb: number;
    heapDeltaMb: number;
  };
  stageBreakdown: PipelineStageTiming[];
  tradingMetrics: {
    grossPnl: number;
    netPnl: number;
    totalFees: number;
    spreadCaptureDollars: number;
    spreadCaptureBps: number;
    fillRatePct: number;
    maxDrawdown: number;
    averageInventory: number;
    averageAbsInventory: number;
    maxInventory: number;
    postFillMarkoutBps: number | null;
    totalFills: number;
    totalOrdersCreated: number;
    haltedSteps: number;
    accountingConsistent: boolean;
  };
}

export interface StrategyScaleComparison {
  events: number;
  scenario: MarketScenarioId;
  seed: number;
  tapeGenerationMs: number;
  strategies: BenchmarkStrategyScenarioRow[];
}

export interface BottleneckStageDelta {
  stage: PipelineStageKey;
  label: string;
  baseAvgUs: number;
  scaledAvgUs: number;
  latencyRatio: number;
  scaledSharePct: number;
}

export interface TenXScalingStep {
  fromEvents: number;
  toEvents: number;
  eventMultiplier: number;
  wallTimeRatio: number;
  throughputChangePct: number;
  p50Ratio: number;
  p99Ratio: number;
  maxLatencyRatio: number;
  p99ToP50RatioAtScale: number;
  heapDeltaMbAtScale: number;
  rssGrowthMb: number;
  topBottleneckStages: BottleneckStageDelta[];
  findings: string[];
}

export interface BottleneckAnalysisReport {
  primaryBottleneckStage: PipelineStageKey;
  primaryBottleneckLabel: string;
  primaryBottleneckSharePct: number;
  tenXTransitions: TenXScalingStep[];
  summaryFindings: string[];
}

export interface QuantitativeBenchmarkReport {
  reportId: string;
  reproducibilityHash: string;
  executedAt: string;
  totalElapsedMs: number;
  isSimulated: true;
  simulationLabel: string;
  environment: BenchmarkEnvironmentInfo;
  scenarioSummaries: ScenarioMarketMeta[];
  strategyMatrix: BenchmarkStrategyScenarioRow[];
  multiScaleStrategyRuns: StrategyScaleComparison[];
  workloadScaling: WorkloadScalingPoint[];
  bottleneckAnalysis: BottleneckAnalysisReport;
}

export interface BenchmarkRunOptions {
  scenarioEvents?: number;
  scenarios?: MarketScenarioId[];
  workloads?: number[];
  multiScaleStrategyEvents?: number[];
  strategyMode?: StrategyMode;
  baseHalfSpreadBps?: number;
  maxInventoryLimit?: number;
  initialCapital?: number;
  makerFeeBps?: number;
  slippageBps?: number;
  tickSize?: number;
  initialPrice?: number;
  scalingScenario?: MarketScenarioId;
  scalingSeed?: number;
  scenarioSeeds?: Partial<Record<MarketScenarioId, number>>;
}
