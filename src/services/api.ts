import type {
  AdverseSelectionConfig,
  BacktestConfig,
  BacktestRunResult,
  DashboardSnapshot,
  EngineModuleDescriptor,
  ExecutionRiskState,
  MarketAnalysisConfig,
  MarketAnalysisState,
  MarketScenarioId,
  MarketSimulatorState,
  RiskControlsConfig,
  SimulationSettings,
  StrategyMode,
  StrategyParameters,
  TradingAgentState,
} from '../engine/types.ts';
import type { BacktestStrategyDescriptor } from '../engine/backtestEngine.ts';
import type { QuantitativeBenchmarkReport } from '../engine/benchmarkTypes.ts';

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'details' in data && Array.isArray(data.details)
        ? data.details.join(' ')
        : data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
          ? data.error
          : `Request failed with status ${response.status}`;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchDashboardSnapshot(): Promise<DashboardSnapshot> {
  const res = await fetch('/api/dashboard/snapshot');
  return parseJsonResponse<DashboardSnapshot>(res);
}

export async function fetchEngineModules(): Promise<{
  isPlaceholder: boolean;
  modules: EngineModuleDescriptor[];
}> {
  const res = await fetch('/api/architecture/modules');
  return parseJsonResponse<{ isPlaceholder: boolean; modules: EngineModuleDescriptor[] }>(res);
}

export async function updateSimulationSettings(
  settings: SimulationSettings
): Promise<{ settings: SimulationSettings; message: string }> {
  const res = await fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  return parseJsonResponse<{ settings: SimulationSettings; message: string }>(res);
}

export async function resetSimulationSettings(): Promise<{
  settings: SimulationSettings;
  message: string;
}> {
  const res = await fetch('/api/settings/reset', {
    method: 'POST',
  });
  return parseJsonResponse<{ settings: SimulationSettings; message: string }>(res);
}

// ---- Phase 2 Market Simulator API Client ----

export async function fetchMarketState(): Promise<MarketSimulatorState> {
  const res = await fetch('/api/market/state');
  return parseJsonResponse<MarketSimulatorState>(res);
}

export async function startMarketSimulator(payload?: {
  scenario?: MarketScenarioId;
  seed?: number;
  speedMs?: number;
}): Promise<MarketSimulatorState> {
  const res = await fetch('/api/market/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  });
  return parseJsonResponse<MarketSimulatorState>(res);
}

export async function pauseMarketSimulator(): Promise<MarketSimulatorState> {
  const res = await fetch('/api/market/pause', { method: 'POST' });
  return parseJsonResponse<MarketSimulatorState>(res);
}

export async function resumeMarketSimulator(): Promise<MarketSimulatorState> {
  const res = await fetch('/api/market/resume', { method: 'POST' });
  return parseJsonResponse<MarketSimulatorState>(res);
}

export async function resetMarketSimulator(payload?: {
  scenario?: MarketScenarioId;
  seed?: number;
  speedMs?: number;
}): Promise<MarketSimulatorState> {
  const res = await fetch('/api/market/reset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  });
  return parseJsonResponse<MarketSimulatorState>(res);
}

export async function stepMarketSimulator(count = 1): Promise<MarketSimulatorState> {
  const res = await fetch('/api/market/step', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ count }),
  });
  return parseJsonResponse<MarketSimulatorState>(res);
}

export async function updateMarketConfig(payload: {
  scenario?: MarketScenarioId;
  speedMs?: number;
}): Promise<MarketSimulatorState> {
  const res = await fetch('/api/market/config', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<MarketSimulatorState>(res);
}

// ---- Phase 3 Market Analysis & Fair Price API Client ----

export async function fetchAnalysisState(): Promise<MarketAnalysisState> {
  const res = await fetch('/api/analysis/state');
  return parseJsonResponse<MarketAnalysisState>(res);
}

export async function updateAnalysisConfig(
  config: MarketAnalysisConfig
): Promise<{ config: MarketAnalysisConfig; state: MarketAnalysisState; message: string }> {
  const res = await fetch('/api/analysis/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  return parseJsonResponse<{
    config: MarketAnalysisConfig;
    state: MarketAnalysisState;
    message: string;
  }>(res);
}

export async function resetAnalysisConfig(): Promise<{
  config: MarketAnalysisConfig;
  state: MarketAnalysisState;
  message: string;
}> {
  const res = await fetch('/api/analysis/config/reset', { method: 'POST' });
  return parseJsonResponse<{
    config: MarketAnalysisConfig;
    state: MarketAnalysisState;
    message: string;
  }>(res);
}

// ---- Phase 4 Adaptive Strategy & Agent API Client ----

export async function fetchStrategyState(): Promise<TradingAgentState> {
  const res = await fetch('/api/strategy/state');
  return parseJsonResponse<TradingAgentState>(res);
}

export async function setStrategyMode(mode: StrategyMode): Promise<TradingAgentState> {
  const res = await fetch('/api/strategy/mode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  return parseJsonResponse<TradingAgentState>(res);
}

export async function updateStrategyConfig(
  params: StrategyParameters
): Promise<{ state: TradingAgentState; message: string }> {
  const res = await fetch('/api/strategy/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonResponse<{ state: TradingAgentState; message: string }>(res);
}

export async function toggleAgentQuoting(enabled: boolean): Promise<TradingAgentState> {
  const res = await fetch('/api/strategy/toggle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  return parseJsonResponse<TradingAgentState>(res);
}

export async function resetTradingAgent(): Promise<TradingAgentState> {
  const res = await fetch('/api/strategy/reset', { method: 'POST' });
  return parseJsonResponse<TradingAgentState>(res);
}

// ---- Phase 5 Simulated Order Execution & Adverse Selection Risk API Client ----

export async function fetchRiskState(): Promise<ExecutionRiskState> {
  const res = await fetch('/api/risk/state');
  return parseJsonResponse<ExecutionRiskState>(res);
}

export async function updateRiskConfig(
  config: AdverseSelectionConfig
): Promise<{ state: ExecutionRiskState; message: string }> {
  const res = await fetch('/api/risk/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  return parseJsonResponse<{ state: ExecutionRiskState; message: string }>(res);
}

export async function resetRiskConfig(): Promise<{ state: ExecutionRiskState; message: string }> {
  const res = await fetch('/api/risk/config/reset', { method: 'POST' });
  return parseJsonResponse<{ state: ExecutionRiskState; message: string }>(res);
}

export async function resetCircuitBreaker(): Promise<{
  state: ExecutionRiskState;
  message: string;
}> {
  const res = await fetch('/api/risk/circuit-breaker/reset', { method: 'POST' });
  return parseJsonResponse<{ state: ExecutionRiskState; message: string }>(res);
}

export async function cancelAllActiveOrders(): Promise<{
  cancelledCount: number;
  state: ExecutionRiskState;
  message: string;
}> {
  const res = await fetch('/api/risk/cancel-all', { method: 'POST' });
  return parseJsonResponse<{
    cancelledCount: number;
    state: ExecutionRiskState;
    message: string;
  }>(res);
}

// ---- Phase 6 Risk Controls & Trading Pause/Resume API Client ----

export async function updateRiskControls(
  controls: RiskControlsConfig
): Promise<{ state: ExecutionRiskState; message: string }> {
  const res = await fetch('/api/risk/controls', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(controls),
  });
  return parseJsonResponse<{ state: ExecutionRiskState; message: string }>(res);
}

export async function resetRiskControls(): Promise<{
  state: ExecutionRiskState;
  message: string;
}> {
  const res = await fetch('/api/risk/controls/reset', { method: 'POST' });
  return parseJsonResponse<{ state: ExecutionRiskState; message: string }>(res);
}

export async function pauseAgentTrading(
  reason?: string
): Promise<{ state: ExecutionRiskState; message: string }> {
  const res = await fetch('/api/risk/trading/pause', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(reason ? { reason } : {}),
  });
  return parseJsonResponse<{ state: ExecutionRiskState; message: string }>(res);
}

export async function resumeAgentTrading(): Promise<{
  state: ExecutionRiskState;
  message: string;
}> {
  const res = await fetch('/api/risk/trading/resume', { method: 'POST' });
  return parseJsonResponse<{ state: ExecutionRiskState; message: string }>(res);
}

// ---- Phase 7 Deterministic Multi-Strategy Backtesting API Client ----

export interface LatestBacktestResponse {
  hasRun: boolean;
  defaults: BacktestConfig;
  strategies: BacktestStrategyDescriptor[];
  result: BacktestRunResult | null;
}

export async function fetchLatestBacktest(): Promise<LatestBacktestResponse> {
  const res = await fetch('/api/backtest/latest');
  return parseJsonResponse<LatestBacktestResponse>(res);
}

export async function runBacktest(config: BacktestConfig): Promise<BacktestRunResult> {
  const res = await fetch('/api/backtest/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  return parseJsonResponse<BacktestRunResult>(res);
}

export async function replaySampleBacktest(payload: {
  scenario?: MarketScenarioId;
  initialCapital?: number;
  maxInventoryLimit?: number;
  baseHalfSpreadBps?: number;
  makerFeeBps?: number;
  slippageBps?: number;
}): Promise<BacktestRunResult> {
  const res = await fetch('/api/backtest/replay-sample', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<BacktestRunResult>(res);
}

// ---- Quantitative Benchmarking Framework API Client (Simulated) ----

export interface LatestBenchmarkResponse {
  hasReport: boolean;
  report: QuantitativeBenchmarkReport | null;
}

export async function fetchLatestBenchmarkReport(): Promise<LatestBenchmarkResponse> {
  const res = await fetch('/api/benchmarks/latest');
  return parseJsonResponse<LatestBenchmarkResponse>(res);
}

export async function runBenchmarkSuite(payload: {
  scenarioEvents?: number;
  include100k?: boolean;
  makerFeeBps?: number;
  slippageBps?: number;
  maxInventoryLimit?: number;
}): Promise<QuantitativeBenchmarkReport> {
  const res = await fetch('/api/benchmarks/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<QuantitativeBenchmarkReport>(res);
}



