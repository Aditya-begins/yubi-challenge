/**
 * Core domain types for YubiMM — Adversarial Market-Making Agent.
 * Strictly decoupled from React and UI concerns so all 11 engine modules
 * can run deterministically in Node.js, tests, and future tournament adapters.
 */

export type OrderSide = 'BUY' | 'SELL';

export type OrderStatus = 'OPEN' | 'PARTIAL' | 'FILLED' | 'CANCELLED' | 'REJECTED';

export type RiskLevel = 'NOMINAL' | 'ELEVATED' | 'CRITICAL' | 'HALTED';

export type AgentOperationalState =
  | 'STANDBY'
  | 'QUOTING'
  | 'WIDENED_DEFENSIVE'
  | 'INVENTORY_SKEW'
  | 'RISK_HALTED';

export type AlertSeverity = 'info' | 'warning' | 'critical';

export type NavSectionId =
  | 'overview'
  | 'live-simulator'
  | 'market-data'
  | 'order-book'
  | 'trading-strategy'
  | 'risk-management'
  | 'backtesting'
  | 'performance-analytics'
  | 'trade-history'
  | 'settings';

export interface PriceLevel {
  price: number;
  size: number;
  orderCount: number;
}

export interface OrderBookSnapshot {
  symbol: string;
  timestamp: string;
  sequence: number;
  bids: PriceLevel[];
  asks: PriceLevel[];
  midPrice: number;
  spread: number;
  spreadBps: number;
  imbalance: number; // [-1, 1]
}

export interface MarketPricePoint {
  step: number;
  timestamp: string;
  midPrice: number;
  fairPrice: number;
  bestBid: number;
  bestAsk: number;
}

export interface InventoryPoint {
  step: number;
  timestamp: string;
  position: number;
  limit: number;
}

export interface EquityPoint {
  step: number;
  timestamp: string;
  realizedPnl: number;
  unrealizedPnl: number;
  netPnl: number;
}

export interface ExecutedTrade {
  id: string;
  timestamp: string;
  symbol: string;
  side: OrderSide;
  price: number;
  quantity: number;
  notional: number;
  fee: number;
  realizedPnl: number;
  counterpartyFlow: 'UNINFORMED' | 'INFORMED' | 'NOISE';
  isPlaceholder: boolean;
}

export interface ActiveQuote {
  id: string;
  symbol: string;
  side: OrderSide;
  price: number;
  size: number;
  offsetBps: number;
  status: Extract<OrderStatus, 'OPEN' | 'PARTIAL'>;
  updatedAt: string;
  isPlaceholder: boolean;
}

export interface RiskAlert {
  id: string;
  timestamp: string;
  severity: AlertSeverity;
  category: 'ADVERSE_SELECTION' | 'INVENTORY' | 'DRAWDOWN' | 'SPREAD' | 'SYSTEM';
  title: string;
  message: string;
  acknowledged: boolean;
  isPlaceholder: boolean;
}

export interface AgentStatusSummary {
  state: AgentOperationalState;
  modeLabel: string;
  quotingEnabled: boolean;
  activeStrategy: string;
  inventoryUtilizationPct: number;
  toxicityScore: number; // 0 to 1
  adverseSelectionShield: 'STANDBY' | 'ACTIVE' | 'TRIGGERED';
  lastHeartbeat: string;
  isPlaceholder: boolean;
}

export interface OverviewMetrics {
  symbol: string;
  currentMarketPrice: number;
  bestBid: number;
  bestAsk: number;
  bidAskSpread: number;
  bidAskSpreadBps: number;
  currentInventory: number;
  maxInventoryLimit: number;
  realizedPnl: number;
  unrealizedPnl: number;
  totalNetPnl: number;
  executedTradesCount: number;
  riskStatus: RiskLevel;
  riskStatusReason: string;
}

export interface SimulationSettings {
  symbol: string;
  seed: number;
  tickSize: number;
  lotSize: number;
  baseSpreadBps: number;
  maxInventory: number;
  maxDrawdownPct: number;
  toxicityThreshold: number;
}

export interface DashboardSnapshot {
  isPlaceholder: boolean;
  phaseLabel: string;
  dataNotice: string;
  generatedAt: string;
  settings: SimulationSettings;
  metrics: OverviewMetrics;
  agentStatus: AgentStatusSummary;
  orderBook: OrderBookSnapshot;
  priceSeries: MarketPricePoint[];
  inventorySeries: InventoryPoint[];
  equitySeries: EquityPoint[];
  recentTrades: ExecutedTrade[];
  activeQuotes: ActiveQuote[];
  riskAlerts: RiskAlert[];
}

export interface EngineModuleDescriptor {
  id: number;
  name: string;
  phaseTarget: string;
  status: 'ACTIVE' | 'SCAFFOLDED' | 'PLANNED';
  responsibility: string;
  keyOutputs: string[];
}

export type MarketScenarioId =
  | 'NORMAL'
  | 'BULLISH'
  | 'BEARISH'
  | 'HIGH_VOLATILITY'
  | 'TOXIC_FLOW';

export type SimulatorRunState = 'IDLE' | 'RUNNING' | 'PAUSED';

export type MarketFlowType = 'UNINFORMED' | 'INFORMED' | 'NOISE';

export interface MarketScenarioDefinition {
  id: MarketScenarioId;
  name: string;
  shortLabel: string;
  description: string;
  driftPerStep: number;
  volatilityPerStep: number;
  jumpProbability: number;
  jumpMagnitude: number;
  buyOrderProbability: number;
  orderArrivalRate: number;
  meanOrderSize: number;
  baseDepthPerLevel: number;
  baseHalfSpreadTicks: number;
  toxicBurstProbability: number;
  toxicSweepMultiplier: number;
}

export interface MarketTrade {
  id: string;
  step: number;
  timestamp: string;
  symbol: string;
  side: OrderSide;
  price: number;
  quantity: number;
  notional: number;
  flowType: MarketFlowType;
  midPriceBefore: number;
  midPriceAfter: number;
}

export interface MarketPriceHistoryPoint {
  step: number;
  timestamp: string;
  referencePrice: number;
  midPrice: number;
  bestBid: number;
  bestAsk: number;
  spreadBps: number;
  volume: number;
}

export interface SimulatorStats {
  totalMarketOrders: number;
  totalTrades: number;
  totalVolume: number;
  buyVolume: number;
  sellVolume: number;
  informedTradeCount: number;
  highPrice: number;
  lowPrice: number;
  initialPrice: number;
  priceChangePct: number;
}

export interface MarketSimulatorConfig {
  symbol: string;
  seed: number;
  scenario: MarketScenarioId;
  speedMs: number;
  initialPrice: number;
  tickSize: number;
  depthLevels: number;
}

export interface MarketSimulatorState {
  runState: SimulatorRunState;
  step: number;
  timestamp: string;
  config: MarketSimulatorConfig;
  referencePrice: number;
  orderBook: OrderBookSnapshot;
  priceHistory: MarketPriceHistoryPoint[];
  recentTrades: MarketTrade[];
  stats: SimulatorStats;
  activeToxicBurst: boolean;
  scenarios: MarketScenarioDefinition[];
}

export interface MarketAnalysisConfig {
  depthLevels: number;
  volatilityWindow: number;
  momentumWindow: number;
  ofiWindow: number;
  volumeWindow: number;
  midPriceWeight: number;
  microPriceWeight: number;
  imbalanceAlpha: number;
  momentumBeta: number;
  ofiGamma: number;
  maxFairAdjustmentHalfSpreads: number;
}

export interface FairPriceAttribution {
  normalizedMidWeight: number;
  normalizedMicroWeight: number;
  baseAnchor: number;
  halfSpread: number;
  normalizedImbalance: number;
  normalizedMomentum: number;
  normalizedOfi: number;
  imbalanceAdjustment: number;
  momentumAdjustment: number;
  ofiAdjustment: number;
  unclampedAdjustment: number;
  totalAdjustment: number;
  wasClamped: boolean;
  fairPrice: number;
  deviationFromMid: number;
  deviationFromMidBps: number;
}

export interface MarketAnalysisPoint {
  step: number;
  timestamp: string;
  midPrice: number;
  microPrice: number;
  fairPrice: number;
  bestBid: number;
  bestAsk: number;
  spread: number;
  spreadBps: number;
  orderBookImbalance: number; // [-1, 1]
  shortTermVolatility: number; // decimal return std dev
  shortTermVolatilityBps: number; // bps
  priceMomentum: number; // decimal return over momentumWindow
  priceMomentumBps: number; // bps
  normalizedMomentum: number; // [-1, 1]
  orderFlowImbalance: number; // raw signed units over ofiWindow
  normalizedOfi: number; // [-1, 1]
  recentVolume: number; // total traded qty over volumeWindow
  recentBuyVolume: number;
  recentSellVolume: number;
  attribution: FairPriceAttribution;
}

export interface MarketAnalysisState {
  symbol: string;
  step: number;
  timestamp: string;
  config: MarketAnalysisConfig;
  latest: MarketAnalysisPoint;
  history: MarketAnalysisPoint[];
}

export type StrategyMode = 'CONSERVATIVE' | 'BALANCED' | 'AGGRESSIVE';

export type QuoteStatusLabel =
  | 'ACTIVE_TWO_SIDED'
  | 'ONE_SIDED_MAX_LONG'
  | 'ONE_SIDED_MAX_SHORT'
  | 'PAUSED_STANDBY'
  | 'RISK_HALTED';

export interface StrategyParameters {
  mode: StrategyMode;
  baseHalfSpreadBps: number;
  minHalfSpreadBps: number;
  maxHalfSpreadBps: number;
  inventorySkewBpsPerUnit: number;
  volatilitySpreadMultiplier: number;
  toxicitySpreadBps: number;
  baseQuoteSize: number;
  maxLongInventory: number;
  maxShortInventory: number;
  quoteRefreshThresholdTicks: number;
  fixedBaselineHalfSpreadBps: number;
  fixedBaselineQuoteSize: number;
}

export interface StrategyModePreset {
  mode: StrategyMode;
  name: string;
  description: string;
  parameters: StrategyParameters;
}

export interface QuoteDecision {
  step: number;
  timestamp: string;
  fairPrice: number;
  reservationPrice: number;
  inventorySkewPerUnit: number;
  inventorySkewOffset: number;
  baseHalfSpread: number;
  volatilityAdjustment: number;
  toxicityScore: number;
  toxicityAdjustment: number;
  halfSpread: number;
  halfSpreadBps: number;
  bidPrice: number | null;
  askPrice: number | null;
  quotedSpread: number | null;
  quotedSpreadBps: number | null;
  bidSize: number;
  askSize: number;
  bidEnabled: boolean;
  askEnabled: boolean;
  quoteStatus: QuoteStatusLabel;
  refreshed: boolean;
  refreshReason: string;
  sizingFactors: {
    bidInventoryFactor: number;
    askInventoryFactor: number;
    volatilityFactor: number;
    riskFactor: number;
    liquidityCapBid: number;
    liquidityCapAsk: number;
  };
}

export interface AgentPerformanceSnapshot {
  name: string;
  position: number;
  averageEntryPrice: number;
  realizedPnl: number;
  unrealizedPnl: number;
  totalNetPnl: number;
  maxDrawdown: number;
  peakAbsInventory: number;
  executedTradesCount: number;
  totalFilledVolume: number;
  informedFillCount: number;
  informedFillPct: number;
  avgQuotedSpreadBps: number;
  quoteRefreshes: number;
  quoteRefreshSkips: number;
  currentBid: number | null;
  currentAsk: number | null;
  bidSize: number;
  askSize: number;
  quoteStatus: QuoteStatusLabel;
}

export interface ComparisonHistoryPoint {
  step: number;
  timestamp: string;
  agentNetPnl: number;
  baselineNetPnl: number;
  agentInventory: number;
  baselineInventory: number;
}

export interface TradingAgentState {
  symbol: string;
  step: number;
  timestamp: string;
  quotingEnabled: boolean;
  riskStatus: RiskLevel;
  riskStatusReason: string;
  config: StrategyParameters;
  presets: StrategyModePreset[];
  latestDecision: QuoteDecision;
  agent: AgentPerformanceSnapshot;
  baseline: AgentPerformanceSnapshot;
  activeQuotes: ActiveQuote[];
  recentTrades: ExecutedTrade[];
  inventorySeries: InventoryPoint[];
  equitySeries: EquityPoint[];
  comparisonSeries: ComparisonHistoryPoint[];
}

// ---- Phase 5: Simulated Order Execution & Adverse Selection Protection ----

export type SimulatedOrderStatus =
  | 'NEW'
  | 'ACTIVE'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELLED'
  | 'REPLACED';

export interface SimulatedOrder {
  orderId: string;
  symbol: string;
  side: OrderSide;
  price: number;
  quantity: number;
  filledQuantity: number;
  remainingQuantity: number;
  status: SimulatedOrderStatus;
  createdAt: string;
  createdStep: number;
  updatedAt: string;
  replacedByOrderId: string | null;
  cancelReason: string | null;
  averageFillPrice: number;
}

export interface OrderFillEvent {
  fillId: string;
  orderId: string;
  marketTradeId: string;
  step: number;
  timestamp: string;
  symbol: string;
  side: OrderSide;
  price: number;
  quantity: number;
  notional: number;
  fee?: number;
  realizedPnl: number;
  cashDelta: number;
  flowType: MarketFlowType;
  markoutMidAtFill: number;
  markoutBps: number | null;
}

export interface ExecutionSummary {
  totalOrdersCreated: number;
  activeOrderCount: number;
  partialFillCount: number;
  completeFillCount: number;
  cancelledOrderCount: number;
  replacedOrderCount: number;
  totalFills: number;
  totalFilledQuantity: number;
  averageExecutionPrice: number;
  averageBuyPrice: number;
  averageSellPrice: number;
  startingCash: number;
  cashBalance: number;
  matchingModelAssumptions: string[];
}

export type ToxicityRiskRegime = 'NORMAL' | 'ELEVATED' | 'HIGH' | 'CRITICAL';

export type ThreatDirection =
  | 'BUY_SIDE_TOXIC'
  | 'SELL_SIDE_TOXIC'
  | 'TWO_SIDED_TOXIC'
  | 'NONE';

export interface AdverseSelectionConfig {
  priceMoveWeight: number;
  ofiWeight: number;
  volatilityWeight: number;
  micropriceWeight: number;
  tradeDirectionWeight: number;
  markoutWeight: number;
  elevatedThreshold: number;
  highThreshold: number;
  criticalThreshold: number;
  markoutHorizonSteps: number;
  circuitBreakerEnabled: boolean;
  circuitBreakerToxicityThreshold: number;
  circuitBreakerConsecutiveTicks: number;
  circuitBreakerMaxDrawdown: number;
  circuitBreakerCooldownSteps: number;
  autoResumeAfterCooldown: boolean;
}

export interface AdverseSelectionSignalContribution {
  key:
    | 'PRICE_MOVE'
    | 'OFI'
    | 'VOLATILITY'
    | 'MICROPRICE'
    | 'TRADE_DIRECTION'
    | 'POST_FILL_MARKOUT';
  label: string;
  rawValue: string;
  normalizedScore: number; // [0, 1]
  weight: number;
  contribution: number;
  direction: 'BUY_PRESSURE' | 'SELL_PRESSURE' | 'NEUTRAL';
  summary: string;
}

export interface AdverseSelectionSnapshot {
  step: number;
  timestamp: string;
  toxicityScore: number; // [0, 1]
  regime: ToxicityRiskRegime;
  dominantThreatSide: ThreatDirection;
  signals: AdverseSelectionSignalContribution[];
  explanation: string;
  recentPostFillMarkoutBps: number;
  adverseMarkoutFillPct: number;
}

export type ProtectiveActionType =
  | 'WIDEN_SPREAD'
  | 'REDUCE_SIZE'
  | 'SUPPRESS_RISKY_SIDE'
  | 'CANCEL_VULNERABLE_QUOTES'
  | 'CIRCUIT_BREAKER_PAUSE'
  | 'CIRCUIT_BREAKER_RESUME'
  | 'MANUAL_CANCEL_ALL';

export interface ProtectiveActionEvent {
  id: string;
  step: number;
  timestamp: string;
  type: ProtectiveActionType;
  regime: ToxicityRiskRegime;
  toxicityScore: number;
  description: string;
}

export interface ProtectionDirective {
  spreadMultiplier: number;
  extraSpreadBps: number;
  sizeMultiplier: number;
  suppressBid: boolean;
  suppressAsk: boolean;
  cancelVulnerableBid: boolean;
  cancelVulnerableAsk: boolean;
  pauseQuoting: boolean;
  activeMeasures: string[];
}

export interface CircuitBreakerState {
  tripped: boolean;
  reason: string | null;
  trippedAtStep: number | null;
  cooldownRemainingSteps: number;
  consecutiveHighToxicityTicks: number;
  tripCount: number;
}

export interface ToxicityHistoryPoint {
  step: number;
  timestamp: string;
  toxicityScore: number;
  regime: ToxicityRiskRegime;
  markoutBps: number;
  spreadMultiplier: number;
  sizeMultiplier: number;
}

export interface ExecutionRiskState {
  symbol: string;
  step: number;
  timestamp: string;
  config: AdverseSelectionConfig;
  riskControls: RiskControlsConfig;
  tradingHalt: TradingHaltState;
  accounting: FinancialAccountingSnapshot;
  utilization: RiskUtilizationMetrics;
  adverseSelection: AdverseSelectionSnapshot;
  directive: ProtectionDirective;
  circuitBreaker: CircuitBreakerState;
  executionSummary: ExecutionSummary;
  activeOrders: SimulatedOrder[];
  cancelledOrders: SimulatedOrder[];
  orderHistory: SimulatedOrder[];
  recentFills: OrderFillEvent[];
  protectiveActions: ProtectiveActionEvent[];
  alerts: RiskAlert[];
  toxicityHistory: ToxicityHistoryPoint[];
}

// ---- Phase 6: Inventory, Risk Management & Financial Accounting ----

export type TradingHaltReasonCode =
  | 'NONE'
  | 'MANUAL_PAUSE'
  | 'DAILY_LOSS_LIMIT'
  | 'MAX_DRAWDOWN_LIMIT'
  | 'VOLATILITY_THRESHOLD'
  | 'CIRCUIT_BREAKER';

export interface RiskControlsConfig {
  maxInventoryLimit: number;
  maxOrderQuantity: number;
  maxNotionalExposure: number;
  maxDailyLoss: number;
  maxDrawdownLimit: number;
  maxPermittedSpreadBps: number;
  maxVolatilityThresholdBps: number;
  makerFeeBps: number;
  circuitBreakerEnabled: boolean;
}

export interface TradingHaltState {
  halted: boolean;
  manuallyPaused: boolean;
  reasonCode: TradingHaltReasonCode;
  reason: string | null;
  haltedAtStep: number | null;
  rejectedOrdersCount: number;
  lastRejectionReason: string | null;
}

export interface FinancialAccountingSnapshot {
  startingCash: number;
  cashBalance: number;
  currentInventory: number;
  averageEntryPrice: number;
  markPrice: number;
  positionMarketValue: number;
  totalEquity: number;
  totalPurchasedQuantity: number;
  totalSoldQuantity: number;
  realizedPnl: number;
  unrealizedPnl: number;
  grossPnl: number;
  transactionFees: number;
  netPnl: number;
  inventoryExposureNotional: number;
  signedExposureNotional: number;
  peakNetPnl: number;
  currentDrawdown: number;
  maxDrawdown: number;
  accountingDiscrepancy: number;
  isInternallyConsistent: boolean;
  conventions: string[];
}

export interface RiskUtilizationMetrics {
  inventoryUtilizationPct: number;
  notionalExposureUtilizationPct: number;
  drawdownUtilizationPct: number;
  dailyLossUtilizationPct: number;
  volatilityUtilizationPct: number;
  spreadUtilizationPct: number;
  currentDailyLoss: number;
  currentVolatilityBps: number;
  currentQuotedSpreadBps: number;
}

// ---- Phase 7: Reproducible Multi-Strategy Backtesting & Performance Analytics ----

export type BacktestStrategyId =
  | 'FIXED_SPREAD_BASELINE'
  | 'INVENTORY_AWARE'
  | 'DYNAMIC_SPREAD'
  | 'ADVERSE_SELECTION_AWARE';

export interface BacktestConfig {
  symbol: string;
  initialCapital: number;
  startingInventory: number;
  durationSteps: number;
  seed: number;
  scenario: MarketScenarioId;
  selectedStrategy: BacktestStrategyId;
  strategyMode: StrategyMode;
  baseHalfSpreadBps: number;
  maxInventoryLimit: number;
  makerFeeBps: number;
  slippageBps: number;
  tickSize: number;
  initialPrice: number;
  maxDailyLoss?: number;
  maxDrawdownLimit?: number;
  maxVolatilityThresholdBps?: number;
}

export interface BacktestStrategyMetrics {
  totalNetPnl: number;
  realizedPnl: number;
  unrealizedPnl: number;
  grossSpreadCapture: number;
  avgSpreadCaptureBps: number;
  transactionCosts: number;
  totalFees: number;
  totalSlippageCost: number;
  numberOfTrades: number;
  totalTradedVolume: number;
  totalOrdersCreated: number;
  fillRatePct: number;
  volumeFillRatePct: number;
  averageInventory: number;
  averageAbsInventory: number;
  maxInventory: number;
  finalInventory: number;
  inventoryTurnover: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  closingTradeCount: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number | null;
  avgWin: number;
  avgLoss: number;
  profitFactor: number | null;
  averagePostFillMarkoutBps: number | null;
  adverseMarkoutPct: number | null;
  informedFillCount: number;
  informedFillPct: number;
  avgQuotedSpreadBps: number;
  haltedSteps: number;
  sharpePerStep: number | null;
  sortinoPerStep: number | null;
  calmarRatio: number | null;
  riskAdjustedNote: string;
  endingEquity: number;
  returnPct: number;
  accountingDiscrepancy: number;
  isInternallyConsistent: boolean;
}

export interface BacktestStrategySeriesPoint {
  step: number;
  timestamp: string;
  equity: number;
  netPnl: number;
  realizedPnl: number;
  unrealizedPnl: number;
  inventory: number;
  drawdown: number;
  quotedSpreadBps: number;
  stepTrades: number;
  cumulativeTrades: number;
  stepVolume: number;
  toxicityScore: number;
  adverseFillsCumulative: number;
}

export interface BacktestStrategyResult {
  strategyId: BacktestStrategyId;
  name: string;
  shortName: string;
  description: string;
  color: string;
  metrics: BacktestStrategyMetrics;
  series: BacktestStrategySeriesPoint[];
}

export interface BacktestMarketSummary {
  symbol: string;
  scenario: MarketScenarioId;
  seed: number;
  durationSteps: number;
  startPrice: number;
  endPrice: number;
  priceChangePct: number;
  highPrice: number;
  lowPrice: number;
  totalMarketTrades: number;
  totalMarketVolume: number;
  informedMarketTrades: number;
  informedFlowPct: number;
  avgMarketSpreadBps: number;
  avgVolatilityBps: number;
  peakToxicityScore: number;
}

export interface BacktestRunResult {
  runId: string;
  reproducibilityHash: string;
  executedAt: string;
  elapsedMs: number;
  config: BacktestConfig;
  marketSummary: BacktestMarketSummary;
  benchmarkAssumptions: string[];
  strategies: BacktestStrategyResult[];
  marketToxicitySeries: Array<{
    step: number;
    timestamp: string;
    midPrice: number;
    toxicityScore: number;
    volatilityBps: number;
    marketSpreadBps: number;
    informedStepTrades: number;
    totalStepTrades: number;
  }>;
}



