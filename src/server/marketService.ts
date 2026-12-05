/**
 * Managed server-side coordinator wrapping:
 *  - SyntheticMarketSimulator (Phase 2)
 *  - MarketAnalysisEngine & FairPriceEstimator (Phase 3)
 *  - TradingAgentCoordinator (Strategy, Inventory, Execution & Baseline — Phase 4)
 */

import { TradingAgentCoordinator } from '../engine/executionEngine.ts';
import {
  DEFAULT_MARKET_ANALYSIS_CONFIG,
  MarketAnalysisEngine,
} from '../engine/marketAnalysis.ts';
import { SyntheticMarketSimulator } from '../engine/marketSimulator.ts';
import type {
  AdverseSelectionConfig,
  ExecutionRiskState,
  MarketAnalysisConfig,
  MarketAnalysisState,
  MarketScenarioId,
  MarketSimulatorConfig,
  MarketSimulatorState,
  RiskControlsConfig,
  StrategyMode,
  StrategyParameters,
  TradingAgentState,
} from '../engine/types.ts';

export class MarketSimulatorService {
  private readonly simulator: SyntheticMarketSimulator;
  private readonly analysis: MarketAnalysisEngine;
  private readonly agent: TradingAgentCoordinator;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    initialConfig: Partial<MarketSimulatorConfig> = {},
    analysisConfig: Partial<MarketAnalysisConfig> = {},
    strategyParams: Partial<StrategyParameters> = {}
  ) {
    this.simulator = new SyntheticMarketSimulator(initialConfig);
    this.analysis = new MarketAnalysisEngine(analysisConfig);
    this.agent = new TradingAgentCoordinator(strategyParams);
    this.syncInitialEngines();
  }

  getState(): MarketSimulatorState {
    return this.simulator.getState();
  }

  getAnalysisState(): MarketAnalysisState {
    return this.analysis.getState();
  }

  getAnalysisConfig(): MarketAnalysisConfig {
    return this.analysis.getConfig();
  }

  getStrategyState(): TradingAgentState {
    const sim = this.simulator.getState();
    return this.agent.getState(sim.orderBook.midPrice);
  }

  getRiskState(): ExecutionRiskState {
    return this.agent.getExecutionRiskState();
  }

  updateRiskConfig(config: AdverseSelectionConfig): ExecutionRiskState {
    this.agent.updateRiskConfig(config);
    this.reevaluateQuotesOnCurrentTick();
    return this.agent.getExecutionRiskState();
  }

  resetRiskConfig(): ExecutionRiskState {
    this.agent.resetRiskConfig();
    this.reevaluateQuotesOnCurrentTick();
    return this.agent.getExecutionRiskState();
  }

  resetCircuitBreaker(): ExecutionRiskState {
    this.agent.resetCircuitBreaker();
    this.reevaluateQuotesOnCurrentTick();
    return this.agent.getExecutionRiskState();
  }

  cancelAllActiveOrders(): { cancelledCount: number; state: ExecutionRiskState } {
    const cancelledCount = this.agent.cancelAllActiveOrders();
    return {
      cancelledCount,
      state: this.agent.getExecutionRiskState(),
    };
  }

  updateRiskControls(controls: RiskControlsConfig): ExecutionRiskState {
    this.agent.updateRiskControls(controls);
    this.reevaluateQuotesOnCurrentTick();
    return this.agent.getExecutionRiskState();
  }

  resetRiskControls(): ExecutionRiskState {
    this.agent.resetRiskControls();
    this.reevaluateQuotesOnCurrentTick();
    return this.agent.getExecutionRiskState();
  }

  pauseTrading(reason?: string): ExecutionRiskState {
    this.agent.pauseTrading(reason);
    this.reevaluateQuotesOnCurrentTick();
    return this.agent.getExecutionRiskState();
  }

  resumeTrading(): ExecutionRiskState {
    this.agent.resumeTrading();
    this.reevaluateQuotesOnCurrentTick();
    return this.agent.getExecutionRiskState();
  }

  updateAnalysisConfig(config: MarketAnalysisConfig): MarketAnalysisState {
    const nextAnalysis = this.analysis.updateConfig(config);
    this.reevaluateQuotesOnCurrentTick();
    return nextAnalysis;
  }

  resetAnalysisConfig(): MarketAnalysisState {
    const nextAnalysis = this.analysis.updateConfig({ ...DEFAULT_MARKET_ANALYSIS_CONFIG });
    this.reevaluateQuotesOnCurrentTick();
    return nextAnalysis;
  }

  setStrategyMode(mode: StrategyMode): TradingAgentState {
    this.agent.setMode(mode);
    return this.reevaluateQuotesOnCurrentTick();
  }

  updateStrategyParameters(params: StrategyParameters): TradingAgentState {
    this.agent.updateParameters(params);
    return this.reevaluateQuotesOnCurrentTick();
  }

  setQuotingEnabled(enabled: boolean): TradingAgentState {
    this.agent.setQuotingEnabled(enabled);
    return this.reevaluateQuotesOnCurrentTick();
  }

  resetAgentOnly(): TradingAgentState {
    const sim = this.simulator.getState();
    const analysis = this.analysis.getState();
    this.agent.reset(sim.config.symbol, sim.config.tickSize);
    return this.agent.onMarketTick({
      step: sim.step,
      orderBook: sim.orderBook,
      analysis: analysis.latest,
      stepTrades: [],
      tickSize: sim.config.tickSize,
    });
  }

  start(overrides?: Partial<MarketSimulatorConfig>): MarketSimulatorState {
    if (overrides && Object.keys(overrides).length > 0) {
      if (overrides.scenario) {
        this.simulator.setScenario(overrides.scenario);
      }
      if (overrides.speedMs !== undefined) {
        this.simulator.setSpeedMs(overrides.speedMs);
      }
      if (
        overrides.seed !== undefined ||
        overrides.symbol !== undefined ||
        overrides.tickSize !== undefined ||
        overrides.initialPrice !== undefined
      ) {
        this.clearTimer();
        this.simulator.reset(overrides);
        this.syncInitialEngines();
      }
    }

    this.simulator.start();
    this.scheduleTimer();
    return this.simulator.getState();
  }

  pause(): MarketSimulatorState {
    this.clearTimer();
    this.simulator.pause();
    return this.simulator.getState();
  }

  resume(): MarketSimulatorState {
    const resumed = this.simulator.resume();
    if (resumed) {
      this.scheduleTimer();
    }
    return this.simulator.getState();
  }

  reset(overrides?: Partial<MarketSimulatorConfig>): MarketSimulatorState {
    this.clearTimer();
    const state = this.simulator.reset(overrides);
    this.syncInitialEngines();
    return state;
  }

  step(count = 1): MarketSimulatorState {
    for (let i = 0; i < count; i++) {
      this.executeSingleTick();
    }
    return this.simulator.getState();
  }

  updateConfig(patch: {
    scenario?: MarketScenarioId;
    speedMs?: number;
  }): MarketSimulatorState {
    if (patch.scenario !== undefined) {
      this.simulator.setScenario(patch.scenario);
    }
    if (patch.speedMs !== undefined) {
      this.simulator.setSpeedMs(patch.speedMs);
      if (this.simulator.getRunState() === 'RUNNING') {
        this.scheduleTimer();
      }
    }
    return this.simulator.getState();
  }

  dispose(): void {
    this.clearTimer();
  }

  private syncInitialEngines(): void {
    const state = this.simulator.getState();
    this.analysis.reset(state.config.symbol);
    const initialPoint = this.analysis.ingest(state.orderBook, [], state.step);

    this.agent.reset(state.config.symbol, state.config.tickSize);
    this.agent.onMarketTick({
      step: state.step,
      orderBook: state.orderBook,
      analysis: initialPoint,
      stepTrades: [],
      tickSize: state.config.tickSize,
    });
  }

  private reevaluateQuotesOnCurrentTick(): TradingAgentState {
    const sim = this.simulator.getState();
    const analysis = this.analysis.getState();
    return this.agent.onMarketTick({
      step: sim.step,
      orderBook: sim.orderBook,
      analysis: analysis.latest,
      stepTrades: [],
      tickSize: sim.config.tickSize,
    });
  }

  private executeSingleTick(): void {
    const state = this.simulator.step();
    const stepTrades = state.recentTrades.filter((t) => t.step === state.step);
    const analysisPoint = this.analysis.ingest(state.orderBook, stepTrades, state.step);
    this.agent.onMarketTick({
      step: state.step,
      orderBook: state.orderBook,
      analysis: analysisPoint,
      stepTrades,
      tickSize: state.config.tickSize,
    });
  }

  private scheduleTimer(): void {
    this.clearTimer();
    const intervalMs = this.simulator.getSpeedMs();
    this.timer = setInterval(() => {
      if (this.simulator.getRunState() === 'RUNNING') {
        this.executeSingleTick();
      } else {
        this.clearTimer();
      }
    }, intervalMs);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
