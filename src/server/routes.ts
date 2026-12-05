import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {
  BACKTEST_STRATEGY_CATALOG,
  DEFAULT_BACKTEST_CONFIG,
  runBacktestOnSampleEvents,
  runDeterministicBacktest,
  type SampleMarketEventRecord,
} from '../engine/backtestEngine.ts';
import { runQuantitativeBenchmarkSuite } from '../engine/benchmarkEngine.ts';
import {
  buildBenchmarkMarkdownReport,
  buildStrategyComparisonCsv,
  buildWorkloadScalingCsv,
  generateDrawdownInventorySvg,
  generateNetPnlByScenarioSvg,
  generateSpreadCaptureMarkoutSvg,
  generateWorkloadScalingBottlenecksSvg,
} from '../engine/benchmarkExport.ts';
import type { QuantitativeBenchmarkReport } from '../engine/benchmarkTypes.ts';
import { DEFAULT_MARKET_ANALYSIS_CONFIG } from '../engine/marketAnalysis.ts';
import {
  DEFAULT_SIMULATION_SETTINGS,
  ENGINE_ARCHITECTURE_MODULES,
} from '../engine/placeholderData.ts';
import type { BacktestRunResult, MarketScenarioId, SimulationSettings } from '../engine/types.ts';
import { MarketSimulatorService } from './marketService.ts';
import {
  validateAdverseSelectionConfig,
  validateBacktestConfig,
  validateMarketAnalysisConfig,
  validateMarketControlPayload,
  validateRiskControlsConfig,
  validateSimulationSettings,
  validateStepPayload,
  validateStrategyMode,
  validateStrategyParameters,
} from './validation.ts';

export interface ApiRouterOptions {
  loadSampleDataOnStartup?: boolean;
  sampleDataPath?: string;
  sampleScenario?: MarketScenarioId;
  warmupSteps?: number;
}

export interface StartupSampleSummary {
  loaded: boolean;
  sourcePath: string | null;
  scenario: MarketScenarioId | null;
  eventCount: number;
  reproducibilityHash: string | null;
  error: string | null;
}

export interface ApiRouterBundle {
  router: express.Router;
  marketService: MarketSimulatorService;
  startupSample: StartupSampleSummary;
}

export function createApiRouterWithServices(options: ApiRouterOptions = {}): ApiRouterBundle {
  const router = express.Router();

  let latestBacktestResult: BacktestRunResult | null = null;
  let latestBenchmarkReport: QuantitativeBenchmarkReport | null = null;

  const startupSample: StartupSampleSummary = {
    loaded: false,
    sourcePath: null,
    scenario: null,
    eventCount: 0,
    reproducibilityHash: null,
    error: null,
  };

  const loadPersistedBenchmarkReport = (): QuantitativeBenchmarkReport | null => {
    if (latestBenchmarkReport) return latestBenchmarkReport;
    const reportPath = path.resolve(process.cwd(), 'benchmarks', 'benchmark_results.json');
    if (!fs.existsSync(reportPath)) return null;
    try {
      const parsed = JSON.parse(
        fs.readFileSync(reportPath, 'utf8')
      ) as QuantitativeBenchmarkReport;
      if (parsed && parsed.isSimulated === true && Array.isArray(parsed.strategyMatrix)) {
        latestBenchmarkReport = parsed;
        return parsed;
      }
    } catch {
      return null;
    }
    return null;
  };

  const envSeed = Number(process.env.SIM_DEFAULT_SEED);
  const envTick = Number(process.env.SIM_DEFAULT_TICK_SIZE);
  const marketService = new MarketSimulatorService({
    symbol: process.env.SIM_DEFAULT_SYMBOL || DEFAULT_SIMULATION_SETTINGS.symbol,
    seed: Number.isInteger(envSeed) && envSeed >= 1 ? envSeed : DEFAULT_SIMULATION_SETTINGS.seed,
    tickSize: Number.isFinite(envTick) && envTick > 0 ? envTick : DEFAULT_SIMULATION_SETTINGS.tickSize,
  });

  if (options.loadSampleDataOnStartup) {
    const sampleRelPath = options.sampleDataPath || process.env.SAMPLE_DATA_PATH || 'data/sample_market_data.json';
    const sampleAbsPath = path.resolve(process.cwd(), sampleRelPath);
    const requestedScenario: MarketScenarioId =
      options.sampleScenario ||
      (process.env.SAMPLE_SCENARIO === 'NORMAL' ||
      process.env.SAMPLE_SCENARIO === 'HIGH_VOLATILITY' ||
      process.env.SAMPLE_SCENARIO === 'TOXIC_FLOW'
        ? (process.env.SAMPLE_SCENARIO as MarketScenarioId)
        : 'TOXIC_FLOW');

    if (fs.existsSync(sampleAbsPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(sampleAbsPath, 'utf8')) as {
          provenance?: { symbol?: string; seed?: number; tickSize?: number };
          scenarios?: Record<string, { events?: SampleMarketEventRecord[] }>;
        };
        const bucket = raw.scenarios?.[requestedScenario];
        if (bucket && Array.isArray(bucket.events) && bucket.events.length >= 2) {
          const sampleSymbol = raw.provenance?.symbol ?? DEFAULT_BACKTEST_CONFIG.symbol;
          const sampleSeed = raw.provenance?.seed ?? DEFAULT_BACKTEST_CONFIG.seed;
          const sampleTick = raw.provenance?.tickSize ?? DEFAULT_BACKTEST_CONFIG.tickSize;

          marketService.reset({
            symbol: sampleSymbol,
            seed: sampleSeed,
            tickSize: sampleTick,
            scenario: requestedScenario,
          });
          const warmup = Math.max(0, Math.min(50, options.warmupSteps ?? 20));
          if (warmup > 0) {
            marketService.step(warmup);
          }

          latestBacktestResult = runBacktestOnSampleEvents({
            events: bucket.events,
            sourceLabel: `${sampleRelPath} (${requestedScenario})`,
            config: {
              ...DEFAULT_BACKTEST_CONFIG,
              symbol: sampleSymbol,
              seed: sampleSeed,
              tickSize: sampleTick,
              scenario: requestedScenario,
            },
          });

          startupSample.loaded = true;
          startupSample.sourcePath = sampleRelPath;
          startupSample.scenario = requestedScenario;
          startupSample.eventCount = bucket.events.length;
          startupSample.reproducibilityHash = latestBacktestResult.reproducibilityHash;
          console.info(
            `[YubiMM] Loaded sample synthetic market data from ${sampleRelPath} (${requestedScenario}, ${bucket.events.length} events, warmup=${warmup} ticks, hash=${latestBacktestResult.reproducibilityHash})`
          );
        } else {
          startupSample.error = `Scenario ${requestedScenario} missing in ${sampleRelPath}.`;
        }
      } catch (err) {
        startupSample.error = err instanceof Error ? err.message : 'Failed to parse sample market dataset.';
      }
    } else {
      startupSample.error = `Sample dataset not found at ${sampleRelPath}.`;
    }
  }

  /**
   * Reads the authoritative SimulationSettings directly from live simulator,
   * strategy, risk-control, and adverse-selection engines (single source of truth).
   */
  const readLiveSimulationSettings = (): SimulationSettings => {
    const sim = marketService.getState();
    const strat = marketService.getStrategyState();
    const risk = marketService.getRiskState();
    const startingCash = Math.max(1, risk.accounting.startingCash);
    const maxDrawdownPct = Number(
      Math.max(0.1, Math.min(50, (risk.riskControls.maxDrawdownLimit / startingCash) * 100)).toFixed(2)
    );
    return {
      symbol: sim.config.symbol,
      seed: sim.config.seed,
      tickSize: sim.config.tickSize,
      lotSize: strat.config.baseQuoteSize,
      baseSpreadBps: Number((strat.config.baseHalfSpreadBps * 2).toFixed(2)),
      maxInventory: risk.riskControls.maxInventoryLimit,
      maxDrawdownPct,
      toxicityThreshold: Number(risk.config.highThreshold.toFixed(2)),
    };
  };

  /**
   * Synchronizes all 8 SimulationSettings fields into the live backend engines:
   * simulator (symbol, seed, tickSize), strategy (lotSize, baseSpreadBps, maxInventory),
   * risk controls (maxInventory, maxOrderQuantity, maxDrawdownLimit), and
   * adverse-selection thresholds (toxicityThreshold, circuitBreakerMaxDrawdown).
   */
  const applySimulationSettingsToEngines = (next: SimulationSettings): SimulationSettings => {
    marketService.reset({
      symbol: next.symbol,
      seed: next.seed,
      tickSize: next.tickSize,
    });

    const strat = marketService.getStrategyState();
    const targetHalfSpread = Number(Math.max(0.25, next.baseSpreadBps / 2).toFixed(3));
    const minHalf = Math.min(strat.config.minHalfSpreadBps, targetHalfSpread);
    const maxHalf = Math.max(strat.config.maxHalfSpreadBps, targetHalfSpread);
    const boundedLot = Math.min(next.lotSize, next.maxInventory);

    marketService.updateStrategyParameters({
      ...strat.config,
      baseHalfSpreadBps: targetHalfSpread,
      minHalfSpreadBps: minHalf,
      maxHalfSpreadBps: maxHalf,
      baseQuoteSize: boundedLot,
      fixedBaselineHalfSpreadBps: targetHalfSpread,
      fixedBaselineQuoteSize: boundedLot,
      maxLongInventory: next.maxInventory,
      maxShortInventory: next.maxInventory,
    });

    const risk = marketService.getRiskState();
    const startingCash = Math.max(1, risk.accounting.startingCash);
    const drawdownDollars = Number(
      Math.max(1, Math.min(1000000, (startingCash * next.maxDrawdownPct) / 100)).toFixed(2)
    );
    const nextMaxOrderQty = Math.max(
      1,
      Math.min(next.maxInventory, Math.max(boundedLot, risk.riskControls.maxOrderQuantity))
    );

    marketService.updateRiskControls({
      ...risk.riskControls,
      maxInventoryLimit: next.maxInventory,
      maxOrderQuantity: nextMaxOrderQty,
      maxDrawdownLimit: drawdownDollars,
    });

    const highThr = Number(Math.max(0.1, Math.min(0.95, next.toxicityThreshold)).toFixed(2));
    const elevatedThr = Number(Math.max(0.05, Math.min(highThr - 0.05, highThr * 0.65)).toFixed(2));
    const criticalThr = Number(Math.min(0.99, Math.max(highThr + 0.05, highThr + 0.12)).toFixed(2));

    marketService.updateRiskConfig({
      ...risk.config,
      elevatedThreshold: elevatedThr,
      highThreshold: highThr,
      criticalThreshold: criticalThr,
      circuitBreakerToxicityThreshold: criticalThr,
      circuitBreakerMaxDrawdown: Math.min(100000, drawdownDollars),
    });

    return readLiveSimulationSettings();
  };

  router.get('/health', (_req, res) => {
    const simState = marketService.getState();
    const stratState = marketService.getStrategyState();
    const riskState = marketService.getRiskState();
    res.json({
      status: 'ok',
      service: 'YubiMM',
      phase: 8,
      engineMode: 'INTEGRATED_QUANTITATIVE_TRADING_TERMINAL',
      dataMode: 'SIMULATED_SYNTHETIC',
      isLiveCompetitionData: false,
      simulatorRunState: simState.runState,
      simulatorStep: simState.step,
      strategyMode: stratState.config.mode,
      quotingEnabled: stratState.quotingEnabled,
      toxicityRegime: riskState.adverseSelection.regime,
      circuitBreakerTripped: riskState.circuitBreaker.tripped,
      tradingHalted: riskState.tradingHalt.halted,
      accountingConsistent: riskState.accounting.isInternallyConsistent,
      hasBacktestRun: latestBacktestResult !== null,
      sampleDataLoaded: startupSample.loaded,
      sampleDataSource: startupSample.sourcePath,
      sampleDataScenario: startupSample.scenario,
      sampleDataEvents: startupSample.eventCount,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * Dashboard snapshot surfaces live outputs from Phases 2–5:
   * synthetic market feed, L2 order book, fair price estimator, adaptive agent quotes,
   * full simulated order execution lifecycle, adverse-selection detector, and live risk alerts.
   */
  router.get('/dashboard/snapshot', (_req, res) => {
    const sim = marketService.getState();
    const analysis = marketService.getAnalysisState();
    const strat = marketService.getStrategyState();
    const risk = marketService.getRiskState();
    const book = sim.orderBook;
    const bestBid = book.bids[0]?.price ?? book.midPrice;
    const bestAsk = book.asks[0]?.price ?? book.midPrice;

    const livePriceSeries = analysis.history.map((pt) => ({
      step: pt.step,
      timestamp: pt.timestamp.slice(0, 8),
      midPrice: pt.midPrice,
      fairPrice: pt.fairPrice,
      bestBid: pt.bestBid,
      bestAsk: pt.bestAsk,
    }));

    const maxCap = Math.max(
      Math.min(
        Math.max(strat.config.maxLongInventory, strat.config.maxShortInventory),
        risk.riskControls.maxInventoryLimit
      ),
      1
    );
    const invUtilPct = risk.utilization.inventoryUtilizationPct;

    const agentOperationalState = risk.tradingHalt.halted || risk.circuitBreaker.tripped
      ? 'RISK_HALTED'
      : !strat.quotingEnabled
        ? 'STANDBY'
        : risk.adverseSelection.regime === 'HIGH' || risk.adverseSelection.regime === 'CRITICAL'
          ? 'WIDENED_DEFENSIVE'
          : Math.abs(strat.agent.position) > 0
            ? 'INVENTORY_SKEW'
            : 'QUOTING';

    const shieldState =
      risk.tradingHalt.halted ||
      risk.circuitBreaker.tripped ||
      risk.adverseSelection.regime === 'HIGH' ||
      risk.adverseSelection.regime === 'CRITICAL'
        ? 'TRIGGERED'
        : strat.quotingEnabled
          ? 'ACTIVE'
          : 'STANDBY';

    res.json({
      isPlaceholder: false,
      phaseLabel: risk.tradingHalt.halted
        ? `Simulated Environment · Trading Halted (${risk.tradingHalt.reasonCode})`
        : `Simulated Environment · Synthetic Market Feed (${sim.config.scenario})`,
      dataNotice:
        'All prices, order books, fills, and P&L metrics are generated by YubiMM’s deterministic local market simulator — not live exchange or official competition tournament feeds.',
      generatedAt: sim.timestamp,
      settings: readLiveSimulationSettings(),
      metrics: {
        symbol: sim.config.symbol,
        currentMarketPrice: book.midPrice,
        bestBid,
        bestAsk,
        bidAskSpread: book.spread,
        bidAskSpreadBps: book.spreadBps,
        currentInventory: risk.accounting.currentInventory,
        maxInventoryLimit: maxCap,
        realizedPnl: risk.accounting.realizedPnl,
        unrealizedPnl: risk.accounting.unrealizedPnl,
        totalNetPnl: risk.accounting.netPnl,
        executedTradesCount: strat.agent.executedTradesCount,
        riskStatus: strat.riskStatus,
        riskStatusReason: strat.riskStatusReason,
      },
      agentStatus: {
        state: agentOperationalState,
        modeLabel: risk.tradingHalt.halted
          ? `HALTED · ${risk.tradingHalt.reasonCode}`
          : `${strat.config.mode} · Shield ${risk.adverseSelection.regime}`,
        quotingEnabled: strat.quotingEnabled,
        activeStrategy: `YubiMM Adaptive MM (${strat.config.mode})`,
        inventoryUtilizationPct: invUtilPct,
        toxicityScore: risk.adverseSelection.toxicityScore,
        adverseSelectionShield: shieldState,
        lastHeartbeat: `${strat.timestamp.slice(0, 8)} (Step ${strat.step})`,
        isPlaceholder: false,
      },
      orderBook: book,
      priceSeries: livePriceSeries,
      inventorySeries: strat.inventorySeries,
      equitySeries: strat.equitySeries,
      recentTrades: strat.recentTrades,
      activeQuotes: strat.activeQuotes,
      riskAlerts: risk.alerts,
    });
  });

  router.get('/architecture/modules', (_req, res) => {
    res.json({
      isPlaceholder: false,
      modules: ENGINE_ARCHITECTURE_MODULES,
    });
  });

  // ---- Phase 2 Market Data & Simulator Control API ----

  router.get('/market/state', (_req, res) => {
    res.json(marketService.getState());
  });

  router.post('/market/start', (req, res) => {
    const validation = validateMarketControlPayload(req.body);
    if (!validation.ok) {
      res.status(400).json({ error: 'Validation failed', details: validation.errors });
      return;
    }
    const state = marketService.start(validation.data);
    res.json(state);
  });

  router.post('/market/pause', (_req, res) => {
    const state = marketService.pause();
    res.json(state);
  });

  router.post('/market/resume', (_req, res) => {
    const state = marketService.resume();
    res.json(state);
  });

  router.post('/market/reset', (req, res) => {
    const validation = validateMarketControlPayload(req.body);
    if (!validation.ok) {
      res.status(400).json({ error: 'Validation failed', details: validation.errors });
      return;
    }
    const state = marketService.reset(validation.data);
    res.json(state);
  });

  router.post('/market/step', (req, res) => {
    const validation = validateStepPayload(req.body);
    if (!validation.ok || !validation.data) {
      res.status(400).json({ error: 'Validation failed', details: validation.errors });
      return;
    }
    const state = marketService.step(validation.data.count);
    res.json(state);
  });

  router.patch('/market/config', (req, res) => {
    const validation = validateMarketControlPayload(req.body);
    if (!validation.ok || !validation.data) {
      res.status(400).json({ error: 'Validation failed', details: validation.errors });
      return;
    }
    const state = marketService.updateConfig({
      scenario: validation.data.scenario,
      speedMs: validation.data.speedMs,
    });
    res.json(state);
  });

  // ---- Phase 3 Market Analysis & Fair Price Estimator API ----

  router.get('/analysis/state', (_req, res) => {
    res.json(marketService.getAnalysisState());
  });

  router.get('/analysis/config', (_req, res) => {
    res.json({
      config: marketService.getAnalysisConfig(),
      defaults: DEFAULT_MARKET_ANALYSIS_CONFIG,
    });
  });

  router.put('/analysis/config', (req, res) => {
    const validation = validateMarketAnalysisConfig(req.body);
    if (!validation.ok || !validation.data) {
      res.status(400).json({
        error: 'Validation failed',
        details: validation.errors ?? ['Invalid analysis parameters.'],
      });
      return;
    }
    const state = marketService.updateAnalysisConfig(validation.data);
    res.json({
      config: state.config,
      state,
      message: 'Market analysis and fair price estimator parameters updated.',
    });
  });

  router.post('/analysis/config/reset', (_req, res) => {
    const state = marketService.resetAnalysisConfig();
    res.json({
      config: state.config,
      state,
      message: 'Market analysis parameters restored to defaults.',
    });
  });

  // ---- Phase 4 Adaptive Market-Making Strategy & Execution API ----

  router.get('/strategy/state', (_req, res) => {
    res.json(marketService.getStrategyState());
  });

  router.post('/strategy/mode', (req, res) => {
    const validation = validateStrategyMode(req.body);
    if (!validation.ok || !validation.data) {
      res.status(400).json({
        error: 'Validation failed',
        details: validation.errors ?? ['Invalid strategy mode.'],
      });
      return;
    }
    const state = marketService.setStrategyMode(validation.data.mode);
    res.json(state);
  });

  router.put('/strategy/config', (req, res) => {
    const validation = validateStrategyParameters(req.body);
    if (!validation.ok || !validation.data) {
      res.status(400).json({
        error: 'Validation failed',
        details: validation.errors ?? ['Invalid strategy parameters.'],
      });
      return;
    }
    const state = marketService.updateStrategyParameters(validation.data);
    res.json({
      state,
      message: `Strategy parameters updated (${state.config.mode}).`,
    });
  });

  router.post('/strategy/toggle', (req, res) => {
    const enabled = (req.body as Record<string, unknown> | undefined)?.enabled;
    if (typeof enabled !== 'boolean') {
      res.status(400).json({
        error: 'Validation failed',
        details: ['enabled must be a boolean.'],
      });
      return;
    }
    const state = marketService.setQuotingEnabled(enabled);
    res.json(state);
  });

  router.post('/strategy/reset', (_req, res) => {
    const state = marketService.resetAgentOnly();
    res.json(state);
  });

  // ---- Phase 5 Simulated Order Execution & Adverse Selection Risk API ----

  router.get('/risk/state', (_req, res) => {
    res.json(marketService.getRiskState());
  });

  router.put('/risk/config', (req, res) => {
    const validation = validateAdverseSelectionConfig(req.body);
    if (!validation.ok || !validation.data) {
      res.status(400).json({
        error: 'Validation failed',
        details: validation.errors ?? ['Invalid adverse-selection configuration.'],
      });
      return;
    }
    const state = marketService.updateRiskConfig(validation.data);
    res.json({
      state,
      message: 'Adverse selection detector and circuit breaker configuration updated.',
    });
  });

  router.post('/risk/config/reset', (_req, res) => {
    const state = marketService.resetRiskConfig();
    res.json({
      state,
      message: 'Adverse selection and circuit breaker settings restored to defaults.',
    });
  });

  router.post('/risk/circuit-breaker/reset', (_req, res) => {
    const state = marketService.resetCircuitBreaker();
    res.json({
      state,
      message: 'Circuit breaker reset; quoting resumed.',
    });
  });

  router.post('/risk/cancel-all', (_req, res) => {
    const result = marketService.cancelAllActiveOrders();
    res.json({
      cancelledCount: result.cancelledCount,
      state: result.state,
      message: `Cancelled ${result.cancelledCount} active resting order(s).`,
    });
  });

  // ---- Phase 6 Risk Controls, Trading Halt & Accounting API ----

  router.put('/risk/controls', (req, res) => {
    const validation = validateRiskControlsConfig(req.body);
    if (!validation.ok || !validation.data) {
      res.status(400).json({
        error: 'Validation failed',
        details: validation.errors ?? ['Invalid risk control parameters.'],
      });
      return;
    }
    const state = marketService.updateRiskControls(validation.data);
    res.json({
      state,
      message: 'Hard risk limits and accounting parameters updated.',
    });
  });

  router.post('/risk/controls/reset', (_req, res) => {
    const state = marketService.resetRiskControls();
    res.json({
      state,
      message: 'Risk controls restored to institutional defaults.',
    });
  });

  router.post('/risk/trading/pause', (req, res) => {
    const rawReason = (req.body as Record<string, unknown> | undefined)?.reason;
    const reason =
      typeof rawReason === 'string' && rawReason.trim().length > 0 && rawReason.trim().length <= 160
        ? rawReason.trim()
        : undefined;
    const state = marketService.pauseTrading(reason);
    res.json({
      state,
      message: 'Trading paused. All active orders cancelled and new order submissions blocked.',
    });
  });

  router.post('/risk/trading/resume', (_req, res) => {
    const state = marketService.resumeTrading();
    res.json({
      state,
      message: state.tradingHalt.halted
        ? `Manual pause cleared, but halt remains active: ${state.tradingHalt.reason ?? state.tradingHalt.reasonCode}`
        : 'Trading resumed under active institutional risk limits.',
    });
  });

  // ---- Phase 7 Deterministic Multi-Strategy Backtesting API ----

  router.get('/backtest/latest', (_req, res) => {
    res.json({
      hasRun: latestBacktestResult !== null,
      defaults: DEFAULT_BACKTEST_CONFIG,
      strategies: BACKTEST_STRATEGY_CATALOG,
      result: latestBacktestResult,
    });
  });

  router.post('/backtest/run', (req, res) => {
    const validation = validateBacktestConfig(req.body);
    if (!validation.ok || !validation.data) {
      res.status(400).json({
        error: 'Validation failed',
        details: validation.errors ?? ['Invalid backtest configuration parameters.'],
      });
      return;
    }

    const result = runDeterministicBacktest(validation.data);
    latestBacktestResult = result;
    res.json(result);
  });

  router.post('/backtest/replay-sample', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const requestedScenario =
      typeof body.scenario === 'string' &&
      (body.scenario === 'TOXIC_FLOW' ||
        body.scenario === 'HIGH_VOLATILITY' ||
        body.scenario === 'NORMAL')
        ? (body.scenario as MarketScenarioId)
        : 'TOXIC_FLOW';

    const samplePath = path.resolve(process.cwd(), 'data', 'sample_market_data.json');
    if (!fs.existsSync(samplePath)) {
      res.status(404).json({
        error: 'Sample market dataset not found',
        details: ['Run `npm run generate:sample-data` to generate data/sample_market_data.json.'],
      });
      return;
    }

    try {
      const raw = JSON.parse(fs.readFileSync(samplePath, 'utf8')) as {
        provenance?: { symbol?: string; seed?: number; tickSize?: number };
        scenarios?: Record<string, { events?: SampleMarketEventRecord[] }>;
      };
      const scenarioBucket = raw.scenarios?.[requestedScenario];
      if (!scenarioBucket || !Array.isArray(scenarioBucket.events) || scenarioBucket.events.length < 2) {
        res.status(400).json({
          error: 'Invalid sample dataset scenario',
          details: [`Scenario ${requestedScenario} is unavailable in data/sample_market_data.json.`],
        });
        return;
      }

      const result = runBacktestOnSampleEvents({
        events: scenarioBucket.events,
        sourceLabel: `data/sample_market_data.json (${requestedScenario})`,
        config: {
          ...DEFAULT_BACKTEST_CONFIG,
          symbol: raw.provenance?.symbol ?? DEFAULT_BACKTEST_CONFIG.symbol,
          seed: raw.provenance?.seed ?? DEFAULT_BACKTEST_CONFIG.seed,
          tickSize: raw.provenance?.tickSize ?? DEFAULT_BACKTEST_CONFIG.tickSize,
          scenario: requestedScenario,
          ...(typeof body.initialCapital === 'number' && Number.isFinite(body.initialCapital) && body.initialCapital >= 1000
            ? { initialCapital: body.initialCapital }
            : {}),
          ...(typeof body.maxInventoryLimit === 'number' && Number.isInteger(body.maxInventoryLimit) && body.maxInventoryLimit >= 10
            ? { maxInventoryLimit: body.maxInventoryLimit }
            : {}),
          ...(typeof body.baseHalfSpreadBps === 'number' && Number.isFinite(body.baseHalfSpreadBps) && body.baseHalfSpreadBps >= 0.5
            ? { baseHalfSpreadBps: body.baseHalfSpreadBps }
            : {}),
          ...(typeof body.makerFeeBps === 'number' && Number.isFinite(body.makerFeeBps) && body.makerFeeBps >= 0
            ? { makerFeeBps: body.makerFeeBps }
            : {}),
          ...(typeof body.slippageBps === 'number' && Number.isFinite(body.slippageBps) && body.slippageBps >= 0
            ? { slippageBps: body.slippageBps }
            : {}),
        },
      });

      latestBacktestResult = result;
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: 'Failed to replay sample market data',
        details: [err instanceof Error ? err.message : 'Unexpected JSON replay error.'],
      });
    }
  });

  // ---- Quantitative Benchmarking Framework API (Simulated) ----

  router.get('/benchmarks/latest', (_req, res) => {
    const report = loadPersistedBenchmarkReport();
    res.json({
      hasReport: report !== null,
      report,
    });
  });

  router.post('/benchmarks/run', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const rawEvents =
      typeof body.scenarioEvents === 'number' && Number.isInteger(body.scenarioEvents)
        ? body.scenarioEvents
        : 500;
    if (rawEvents < 50 || rawEvents > 5000) {
      res.status(400).json({
        error: 'Validation failed',
        details: ['scenarioEvents must be an integer between 50 and 5000.'],
      });
      return;
    }

    const include100k = body.include100k === true;
    const workloads = include100k ? [1000, 10000, 100000] : [1000, 10000];
    const multiScaleStrategyEvents = rawEvents >= 1000 ? [1000, 5000] : [rawEvents, rawEvents * 4];

    const makerFeeBps =
      typeof body.makerFeeBps === 'number' &&
      Number.isFinite(body.makerFeeBps) &&
      body.makerFeeBps >= 0 &&
      body.makerFeeBps <= 50
        ? body.makerFeeBps
        : DEFAULT_BACKTEST_CONFIG.makerFeeBps;
    const slippageBps =
      typeof body.slippageBps === 'number' &&
      Number.isFinite(body.slippageBps) &&
      body.slippageBps >= 0 &&
      body.slippageBps <= 50
        ? body.slippageBps
        : DEFAULT_BACKTEST_CONFIG.slippageBps;
    const maxInventoryLimit =
      typeof body.maxInventoryLimit === 'number' &&
      Number.isInteger(body.maxInventoryLimit) &&
      body.maxInventoryLimit >= 20 &&
      body.maxInventoryLimit <= 2000
        ? body.maxInventoryLimit
        : DEFAULT_BACKTEST_CONFIG.maxInventoryLimit;

    const report = runQuantitativeBenchmarkSuite({
      scenarioEvents: rawEvents,
      workloads,
      multiScaleStrategyEvents,
      makerFeeBps,
      slippageBps,
      maxInventoryLimit,
    });

    latestBenchmarkReport = report;
    res.json(report);
  });

  router.get('/benchmarks/export/:format', (req, res) => {
    const report = loadPersistedBenchmarkReport();
    if (!report) {
      res.status(404).json({
        error: 'No benchmark report available',
        details: ['Run a benchmark suite first via POST /api/benchmarks/run or `npm run benchmark`.'],
      });
      return;
    }

    const fmt = req.params.format;
    switch (fmt) {
      case 'json':
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="yubimm_benchmark_results.json"');
        res.send(JSON.stringify(report, null, 2) + '\n');
        return;
      case 'csv-strategies':
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="yubimm_strategy_comparison.csv"');
        res.send(buildStrategyComparisonCsv(report));
        return;
      case 'csv-scaling':
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="yubimm_workload_scaling.csv"');
        res.send(buildWorkloadScalingCsv(report));
        return;
      case 'markdown':
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="yubimm_benchmark_report.md"');
        res.send(buildBenchmarkMarkdownReport(report));
        return;
      case 'svg-pnl':
        res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
        res.send(generateNetPnlByScenarioSvg(report));
        return;
      case 'svg-risk':
        res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
        res.send(generateDrawdownInventorySvg(report));
        return;
      case 'svg-quality':
        res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
        res.send(generateSpreadCaptureMarkoutSvg(report));
        return;
      case 'svg-scaling':
        res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
        res.send(generateWorkloadScalingBottlenecksSvg(report));
        return;
      default:
        res.status(400).json({
          error: 'Unsupported export format',
          details: [
            'Supported formats: json, csv-strategies, csv-scaling, markdown, svg-pnl, svg-risk, svg-quality, svg-scaling.',
          ],
        });
    }
  });

  // ---- Configuration Settings API ----

  router.get('/settings', (_req, res) => {
    res.json({
      settings: readLiveSimulationSettings(),
      defaults: DEFAULT_SIMULATION_SETTINGS,
    });
  });

  router.put('/settings', (req, res) => {
    const validation = validateSimulationSettings(req.body);
    if (!validation.ok || !validation.data) {
      res.status(400).json({
        error: 'Validation failed',
        details: validation.errors ?? ['Invalid configuration parameters.'],
      });
      return;
    }

    const syncedSettings = applySimulationSettingsToEngines(validation.data);

    res.json({
      settings: syncedSettings,
      message:
        'All simulation, quoting spread, inventory limit, drawdown kill-switch, and toxicity threshold settings synchronized across live engines.',
    });
  });

  router.post('/settings/reset', (_req, res) => {
    marketService.reset({
      symbol: DEFAULT_SIMULATION_SETTINGS.symbol,
      seed: DEFAULT_SIMULATION_SETTINGS.seed,
      tickSize: DEFAULT_SIMULATION_SETTINGS.tickSize,
    });
    marketService.setStrategyMode('BALANCED');
    marketService.resetRiskControls();
    marketService.resetRiskConfig();
    const syncedSettings = readLiveSimulationSettings();
    res.json({
      settings: syncedSettings,
      message: 'All simulator, strategy, risk control, and adverse-selection parameters restored to baseline defaults.',
    });
  });

  return { router, marketService, startupSample };
}

export function createApiRouter(options: ApiRouterOptions = {}): express.Router {
  return createApiRouterWithServices(options).router;
}
