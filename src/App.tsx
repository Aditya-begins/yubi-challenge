import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AdverseSelectionConfig,
  AgentOperationalState,
  BacktestConfig,
  BacktestRunResult,
  DashboardSnapshot,
  EngineModuleDescriptor,
  ExecutionRiskState,
  MarketAnalysisState,
  MarketScenarioId,
  MarketSimulatorState,
  NavSectionId,
  RiskAlert,
  RiskControlsConfig,
  SimulationSettings,
  StrategyMode,
  StrategyParameters,
  TradingAgentState,
} from './engine/types.ts';
import {
  DEFAULT_SIMULATION_SETTINGS,
  ENGINE_ARCHITECTURE_MODULES,
} from './engine/placeholderData.ts';
import { TradingAgentCoordinator } from './engine/executionEngine.ts';
import { MarketAnalysisEngine } from './engine/marketAnalysis.ts';
import { SyntheticMarketSimulator } from './engine/marketSimulator.ts';
import { AlertBanner } from './components/AlertBanner.tsx';
import { Navigation } from './components/Navigation.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { BacktestingPage } from './pages/BacktestingPage.tsx';
import { LiveSimulatorPage } from './pages/LiveSimulatorPage.tsx';
import { MarketDataPage } from './pages/MarketDataPage.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { PerformanceAnalyticsPage } from './pages/PerformanceAnalyticsPage.tsx';
import { RiskManagementPage } from './pages/RiskManagementPage.tsx';
import { SectionViews } from './pages/SectionViews.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { TradeHistoryPage } from './pages/TradeHistoryPage.tsx';
import { TradingStrategyPage } from './pages/TradingStrategyPage.tsx';
import {
  cancelAllActiveOrders,
  fetchAnalysisState,
  fetchDashboardSnapshot,
  fetchEngineModules,
  fetchLatestBacktest,
  fetchMarketState,
  fetchRiskState,
  fetchStrategyState,
  pauseAgentTrading,
  pauseMarketSimulator,
  replaySampleBacktest,
  resetCircuitBreaker,
  resetMarketSimulator,
  resetRiskConfig,
  resetRiskControls,
  resetTradingAgent,
  resumeAgentTrading,
  resumeMarketSimulator,
  runBacktest,
  setStrategyMode,
  startMarketSimulator,
  stepMarketSimulator,
  toggleAgentQuoting,
  updateMarketConfig,
  updateRiskConfig,
  updateRiskControls,
  updateStrategyConfig,
} from './services/api.ts';

function createInitialLocalState(): {
  market: MarketSimulatorState;
  analysis: MarketAnalysisState;
  strategy: TradingAgentState;
  risk: ExecutionRiskState;
} {
  const sim = new SyntheticMarketSimulator({
    symbol: DEFAULT_SIMULATION_SETTINGS.symbol,
    seed: DEFAULT_SIMULATION_SETTINGS.seed,
    tickSize: DEFAULT_SIMULATION_SETTINGS.tickSize,
  });
  const market = sim.getState();
  const engine = new MarketAnalysisEngine();
  engine.reset(market.config.symbol);
  engine.ingest(market.orderBook, [], market.step);
  const analysis = engine.getState();

  const agent = new TradingAgentCoordinator();
  agent.reset(market.config.symbol, market.config.tickSize);
  agent.onMarketTick({
    step: market.step,
    orderBook: market.orderBook,
    analysis: analysis.latest,
    stepTrades: [],
    tickSize: market.config.tickSize,
  });

  return {
    market,
    analysis,
    strategy: agent.getState(market.orderBook.midPrice),
    risk: agent.getExecutionRiskState(),
  };
}

function deriveOperationalState(
  strategy: TradingAgentState,
  risk: ExecutionRiskState
): AgentOperationalState {
  if (risk.tradingHalt.halted || risk.circuitBreaker.tripped) return 'RISK_HALTED';
  if (!strategy.quotingEnabled) return 'STANDBY';
  if (
    risk.adverseSelection.regime === 'HIGH' ||
    risk.adverseSelection.regime === 'CRITICAL'
  ) {
    return 'WIDENED_DEFENSIVE';
  }
  if (
    strategy.latestDecision.quoteStatus === 'ONE_SIDED_MAX_LONG' ||
    strategy.latestDecision.quoteStatus === 'ONE_SIDED_MAX_SHORT'
  ) {
    return 'INVENTORY_SKEW';
  }
  return 'QUOTING';
}

function buildLiveDashboardSnapshot(
  nextMarket: MarketSimulatorState,
  nextAnalysis: MarketAnalysisState,
  nextStrategy: TradingAgentState,
  nextRisk: ExecutionRiskState,
  settings: SimulationSettings
): DashboardSnapshot {
  const book = nextMarket.orderBook;
  const bestBid = book.bids[0]?.price ?? book.midPrice;
  const bestAsk = book.asks[0]?.price ?? book.midPrice;
  const liveSeries = nextAnalysis.history.map((pt) => ({
    step: pt.step,
    timestamp: pt.timestamp.slice(0, 8),
    midPrice: pt.midPrice,
    fairPrice: pt.fairPrice,
    bestBid: pt.bestBid,
    bestAsk: pt.bestAsk,
  }));

  const maxCap = Math.max(
    1,
    Math.min(
      Math.max(nextStrategy.config.maxLongInventory, nextStrategy.config.maxShortInventory),
      nextRisk.riskControls.maxInventoryLimit
    )
  );
  const invUtilPct = nextRisk.utilization.inventoryUtilizationPct;
  const opState = deriveOperationalState(nextStrategy, nextRisk);
  const shieldState =
    nextRisk.tradingHalt.halted ||
    nextRisk.circuitBreaker.tripped ||
    nextRisk.adverseSelection.regime === 'HIGH' ||
    nextRisk.adverseSelection.regime === 'CRITICAL'
      ? 'TRIGGERED'
      : nextStrategy.quotingEnabled
        ? 'ACTIVE'
        : 'STANDBY';

  return {
    isPlaceholder: false,
    phaseLabel: nextRisk.tradingHalt.halted
      ? `Simulated Environment · Trading Halted (${nextRisk.tradingHalt.reasonCode})`
      : `Simulated Environment · Synthetic Market Feed (${nextMarket.config.scenario})`,
    dataNotice:
      'All prices, order books, fills, and P&L metrics are generated by YubiMM’s deterministic local market simulator — not live exchange or official competition tournament feeds.',
    generatedAt: nextMarket.timestamp,
    settings,
    metrics: {
      symbol: nextMarket.config.symbol,
      currentMarketPrice: book.midPrice,
      bestBid,
      bestAsk,
      bidAskSpread: book.spread,
      bidAskSpreadBps: book.spreadBps,
      currentInventory: nextRisk.accounting.currentInventory,
      maxInventoryLimit: maxCap,
      realizedPnl: nextRisk.accounting.realizedPnl,
      unrealizedPnl: nextRisk.accounting.unrealizedPnl,
      totalNetPnl: nextRisk.accounting.netPnl,
      executedTradesCount: nextStrategy.agent.executedTradesCount,
      riskStatus: nextStrategy.riskStatus,
      riskStatusReason: nextStrategy.riskStatusReason,
    },
    agentStatus: {
      state: opState,
      modeLabel: nextRisk.tradingHalt.halted
        ? `HALTED · ${nextRisk.tradingHalt.reasonCode}`
        : `${nextStrategy.config.mode} · Shield ${nextRisk.adverseSelection.regime}`,
      quotingEnabled: nextStrategy.quotingEnabled,
      activeStrategy: `YubiMM Adaptive MM (${nextStrategy.config.mode})`,
      inventoryUtilizationPct: invUtilPct,
      toxicityScore: nextRisk.adverseSelection.toxicityScore,
      adverseSelectionShield: shieldState,
      lastHeartbeat: `${nextStrategy.timestamp.slice(0, 8)} (Step ${nextStrategy.step})`,
      isPlaceholder: false,
    },
    orderBook: book,
    priceSeries: liveSeries,
    inventorySeries: nextStrategy.inventorySeries,
    equitySeries: nextStrategy.equitySeries,
    recentTrades: nextStrategy.recentTrades,
    activeQuotes: nextStrategy.activeQuotes,
    riskAlerts: nextRisk.alerts,
  };
}

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSectionId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [initialLocal] = useState(createInitialLocalState);
  const [snapshot, setSnapshot] = useState<DashboardSnapshot>(() =>
    buildLiveDashboardSnapshot(
      initialLocal.market,
      initialLocal.analysis,
      initialLocal.strategy,
      initialLocal.risk,
      DEFAULT_SIMULATION_SETTINGS
    )
  );
  const [marketState, setMarketState] = useState<MarketSimulatorState>(initialLocal.market);
  const [analysisState, setAnalysisState] = useState<MarketAnalysisState>(initialLocal.analysis);
  const [strategyState, setStrategyState] = useState<TradingAgentState>(initialLocal.strategy);
  const [riskState, setRiskState] = useState<ExecutionRiskState>(initialLocal.risk);
  const [modules, setModules] = useState<EngineModuleDescriptor[]>(ENGINE_ARCHITECTURE_MODULES);
  const [alerts, setAlerts] = useState<RiskAlert[]>(() => initialLocal.risk.alerts);
  const [backtestResult, setBacktestResult] = useState<BacktestRunResult | null>(null);
  const [backtestRunning, setBacktestRunning] = useState(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [controlBusy, setControlBusy] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const pollSeqRef = useRef(0);

  const mergeLiveAlerts = useCallback((nextAlerts: RiskAlert[]) => {
    setAlerts((prev) => {
      const ackMap = new Map(prev.map((a) => [a.id, a.acknowledged]));
      return nextAlerts.map((a) => ({
        ...a,
        acknowledged: ackMap.get(a.id) ?? a.acknowledged,
      }));
    });
  }, []);

  const syncSnapshotFromLive = useCallback(
    (
      nextMarket: MarketSimulatorState,
      nextAnalysis: MarketAnalysisState,
      nextStrategy: TradingAgentState,
      nextRisk: ExecutionRiskState
    ) => {
      mergeLiveAlerts(nextRisk.alerts);
      setSnapshot((prev) =>
        buildLiveDashboardSnapshot(nextMarket, nextAnalysis, nextStrategy, nextRisk, prev.settings)
      );
    },
    [mergeLiveAlerts]
  );

  const loadAll = useCallback(async () => {
    setIsRefreshing(true);
    setApiError(null);
    const reqId = ++pollSeqRef.current;
    try {
      const [
        nextSnapshot,
        modulePayload,
        nextMarket,
        nextAnalysis,
        nextStrategy,
        nextRisk,
        latestBacktest,
      ] = await Promise.all([
        fetchDashboardSnapshot(),
        fetchEngineModules(),
        fetchMarketState(),
        fetchAnalysisState(),
        fetchStrategyState(),
        fetchRiskState(),
        fetchLatestBacktest(),
      ]);
      if (reqId !== pollSeqRef.current) return;
      setSnapshot(nextSnapshot);
      setMarketState(nextMarket);
      setAnalysisState(nextAnalysis);
      setStrategyState(nextStrategy);
      setRiskState(nextRisk);
      if (latestBacktest.result) {
        setBacktestResult(latestBacktest.result);
      }
      mergeLiveAlerts(nextRisk.alerts);
      setModules(modulePayload.modules);
    } catch (err) {
      setApiError(
        err instanceof Error ? err.message : 'Unable to reach YubiMM backend API.'
      );
    } finally {
      setIsRefreshing(false);
    }
  }, [mergeLiveAlerts]);

  const handleRunBacktest = useCallback(async (cfg: BacktestConfig) => {
    setBacktestRunning(true);
    setBacktestError(null);
    try {
      const nextResult = await runBacktest(cfg);
      setBacktestResult(nextResult);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Backtest execution failed.';
      setBacktestError(message);
      throw err;
    } finally {
      setBacktestRunning(false);
    }
  }, []);

  const handleReplaySampleBacktest = useCallback(async (cfg: BacktestConfig) => {
    setBacktestRunning(true);
    setBacktestError(null);
    try {
      const scenario =
        cfg.scenario === 'TOXIC_FLOW' ||
        cfg.scenario === 'HIGH_VOLATILITY' ||
        cfg.scenario === 'NORMAL'
          ? cfg.scenario
          : 'TOXIC_FLOW';
      const nextResult = await replaySampleBacktest({
        scenario,
        initialCapital: cfg.initialCapital,
        maxInventoryLimit: cfg.maxInventoryLimit,
        baseHalfSpreadBps: cfg.baseHalfSpreadBps,
        makerFeeBps: cfg.makerFeeBps,
        slippageBps: cfg.slippageBps,
      });
      setBacktestResult(nextResult);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sample JSON tape replay failed.';
      setBacktestError(message);
      throw err;
    } finally {
      setBacktestRunning(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Poll live simulator + analysis + strategy + risk state cleanly while RUNNING
  useEffect(() => {
    if (marketState.runState !== 'RUNNING') return;

    const pollIntervalMs = Math.max(150, Math.min(500, marketState.config.speedMs));
    let cancelled = false;

    const timer = setInterval(async () => {
      const reqId = ++pollSeqRef.current;
      try {
        const [nextMarket, nextAnalysis, nextStrategy, nextRisk] = await Promise.all([
          fetchMarketState(),
          fetchAnalysisState(),
          fetchStrategyState(),
          fetchRiskState(),
        ]);
        if (cancelled || reqId !== pollSeqRef.current) return;
        setMarketState(nextMarket);
        setAnalysisState(nextAnalysis);
        setStrategyState(nextStrategy);
        setRiskState(nextRisk);
        syncSnapshotFromLive(nextMarket, nextAnalysis, nextStrategy, nextRisk);
      } catch {
        // Tolerate transient polling blips silently
      }
    }, pollIntervalMs);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [marketState.runState, marketState.config.speedMs, syncSnapshotFromLive]);

  const runMarketAction = useCallback(
    async (action: () => Promise<MarketSimulatorState>) => {
      setControlBusy(true);
      setApiError(null);
      pollSeqRef.current += 1;
      try {
        const nextMarket = await action();
        const [nextAnalysis, nextStrategy, nextRisk] = await Promise.all([
          fetchAnalysisState(),
          fetchStrategyState(),
          fetchRiskState(),
        ]);
        setMarketState(nextMarket);
        setAnalysisState(nextAnalysis);
        setStrategyState(nextStrategy);
        setRiskState(nextRisk);
        syncSnapshotFromLive(nextMarket, nextAnalysis, nextStrategy, nextRisk);
      } catch (err) {
        setApiError(err instanceof Error ? err.message : 'Market simulator action failed.');
      } finally {
        setControlBusy(false);
      }
    },
    [syncSnapshotFromLive]
  );

  const runStrategyAction = useCallback(
    async (action: () => Promise<TradingAgentState>) => {
      setControlBusy(true);
      setApiError(null);
      pollSeqRef.current += 1;
      try {
        const nextStrategy = await action();
        const nextRisk = await fetchRiskState();
        setStrategyState(nextStrategy);
        setRiskState(nextRisk);
        syncSnapshotFromLive(marketState, analysisState, nextStrategy, nextRisk);
      } catch (err) {
        setApiError(err instanceof Error ? err.message : 'Strategy control action failed.');
        throw err;
      } finally {
        setControlBusy(false);
      }
    },
    [marketState, analysisState, syncSnapshotFromLive]
  );

  const runRiskAction = useCallback(
    async (action: () => Promise<ExecutionRiskState>) => {
      setControlBusy(true);
      setApiError(null);
      pollSeqRef.current += 1;
      try {
        const nextRisk = await action();
        const nextStrategy = await fetchStrategyState();
        setRiskState(nextRisk);
        setStrategyState(nextStrategy);
        syncSnapshotFromLive(marketState, analysisState, nextStrategy, nextRisk);
      } catch (err) {
        setApiError(err instanceof Error ? err.message : 'Risk control action failed.');
        throw err;
      } finally {
        setControlBusy(false);
      }
    },
    [marketState, analysisState, syncSnapshotFromLive]
  );

  const handleAcknowledgeAlert = (id: string) => {
    setAlerts((prev) =>
      prev.map((alert) => (alert.id === id ? { ...alert, acknowledged: true } : alert))
    );
  };

  const handleSettingsUpdated = (_nextSettings: SimulationSettings) => {
    void loadAll();
  };

  const handleAnalysisConfigUpdated = (nextAnalysis: MarketAnalysisState) => {
    setAnalysisState(nextAnalysis);
    void Promise.all([fetchStrategyState(), fetchRiskState()])
      .then(([nextStrategy, nextRisk]) => {
        setStrategyState(nextStrategy);
        setRiskState(nextRisk);
        syncSnapshotFromLive(marketState, nextAnalysis, nextStrategy, nextRisk);
      })
      .catch(() => {
        syncSnapshotFromLive(marketState, nextAnalysis, strategyState, riskState);
      });
  };

  const activeScenarioLabel =
    marketState.scenarios.find((s) => s.id === marketState.config.scenario)?.shortLabel ??
    marketState.config.scenario;

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="lg:pl-64 flex min-h-screen flex-col">
        <Navigation
          activeSection={activeSection}
          symbol={marketState.config.symbol}
          seed={marketState.config.seed}
          scenarioLabel={activeScenarioLabel}
          simulatorRunState={marketState.runState}
          isRefreshing={isRefreshing}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onRefresh={() => void loadAll()}
        />

        <main className="flex-1 px-4 py-5 sm:px-6 sm:py-6">
          <div className="mx-auto w-full max-w-[1440px] space-y-5">
            {apiError && (
              <AlertBanner
                severity="warning"
                title="API Connection Warning"
                message={apiError}
              />
            )}

            {activeSection === 'overview' ? (
              <OverviewPage
                snapshot={snapshot}
                marketState={marketState}
                analysisState={analysisState}
                strategyState={strategyState}
                riskState={riskState}
                alerts={alerts}
                controlBusy={controlBusy}
                onAcknowledgeAlert={handleAcknowledgeAlert}
                onStartMarket={() => void runMarketAction(() => startMarketSimulator())}
                onPauseMarket={() => void runMarketAction(() => pauseMarketSimulator())}
                onResumeMarket={() => void runMarketAction(() => resumeMarketSimulator())}
                onStepMarket={(count) => void runMarketAction(() => stepMarketSimulator(count))}
                onToggleQuoting={(enabled) =>
                  void runStrategyAction(() => toggleAgentQuoting(enabled))
                }
                onNavigate={setActiveSection}
              />
            ) : activeSection === 'live-simulator' ? (
              <LiveSimulatorPage
                marketState={marketState}
                analysisState={analysisState}
                busy={controlBusy}
                onStart={() => void runMarketAction(() => startMarketSimulator())}
                onPause={() => void runMarketAction(() => pauseMarketSimulator())}
                onResume={() => void runMarketAction(() => resumeMarketSimulator())}
                onReset={(opts) => void runMarketAction(() => resetMarketSimulator(opts))}
                onStep={(count) => void runMarketAction(() => stepMarketSimulator(count))}
                onChangeScenario={(scenario: MarketScenarioId) =>
                  void runMarketAction(() => updateMarketConfig({ scenario }))
                }
                onChangeSpeed={(speedMs: number) =>
                  void runMarketAction(() => updateMarketConfig({ speedMs }))
                }
              />
            ) : activeSection === 'market-data' ? (
              <MarketDataPage
                marketState={marketState}
                analysisState={analysisState}
                onNavigate={setActiveSection}
              />
            ) : activeSection === 'trading-strategy' ? (
              <TradingStrategyPage
                strategyState={strategyState}
                marketState={marketState}
                riskState={riskState}
                busy={controlBusy}
                onSetMode={(mode: StrategyMode) =>
                  runStrategyAction(() => setStrategyMode(mode))
                }
                onUpdateConfig={(params: StrategyParameters) =>
                  runStrategyAction(async () => {
                    const res = await updateStrategyConfig(params);
                    return res.state;
                  })
                }
                onToggleQuoting={(enabled: boolean) =>
                  runStrategyAction(() => toggleAgentQuoting(enabled))
                }
                onResetAgent={() => runStrategyAction(() => resetTradingAgent())}
                onStartMarket={() => void runMarketAction(() => startMarketSimulator())}
                onPauseMarket={() => void runMarketAction(() => pauseMarketSimulator())}
                onStepMarket={(count) => void runMarketAction(() => stepMarketSimulator(count))}
                onNavigate={setActiveSection}
              />
            ) : activeSection === 'risk-management' ? (
              <RiskManagementPage
                riskState={riskState}
                marketState={marketState}
                alerts={alerts}
                busy={controlBusy}
                onAcknowledgeAlert={handleAcknowledgeAlert}
                onUpdateRiskConfig={(config: AdverseSelectionConfig) =>
                  runRiskAction(async () => {
                    const res = await updateRiskConfig(config);
                    return res.state;
                  })
                }
                onResetRiskConfig={() =>
                  runRiskAction(async () => {
                    const res = await resetRiskConfig();
                    return res.state;
                  })
                }
                onUpdateRiskControls={(controls: RiskControlsConfig) =>
                  runRiskAction(async () => {
                    const res = await updateRiskControls(controls);
                    return res.state;
                  })
                }
                onResetRiskControls={() =>
                  runRiskAction(async () => {
                    const res = await resetRiskControls();
                    return res.state;
                  })
                }
                onPauseTrading={() =>
                  runRiskAction(async () => {
                    const res = await pauseAgentTrading();
                    return res.state;
                  })
                }
                onResumeTrading={() =>
                  runRiskAction(async () => {
                    const res = await resumeAgentTrading();
                    return res.state;
                  })
                }
                onResetCircuitBreaker={() =>
                  runRiskAction(async () => {
                    const res = await resetCircuitBreaker();
                    return res.state;
                  })
                }
                onCancelAllOrders={() =>
                  runRiskAction(async () => {
                    const res = await cancelAllActiveOrders();
                    return res.state;
                  })
                }
                onStartMarket={() => void runMarketAction(() => startMarketSimulator())}
                onPauseMarket={() => void runMarketAction(() => pauseMarketSimulator())}
                onStepMarket={(count) => void runMarketAction(() => stepMarketSimulator(count))}
                onSwitchScenario={(scenario: MarketScenarioId) =>
                  void runMarketAction(() => updateMarketConfig({ scenario }))
                }
              />
            ) : activeSection === 'backtesting' ? (
              <BacktestingPage
                result={backtestResult}
                running={backtestRunning}
                error={backtestError}
                onRunBacktest={handleRunBacktest}
                onReplaySample={handleReplaySampleBacktest}
                onNavigate={setActiveSection}
              />
            ) : activeSection === 'performance-analytics' ? (
              <PerformanceAnalyticsPage
                result={backtestResult}
                running={backtestRunning}
                analysisState={analysisState}
                strategyState={strategyState}
                riskState={riskState}
                onRunBacktest={handleRunBacktest}
                onNavigate={setActiveSection}
              />
            ) : activeSection === 'trade-history' ? (
              <TradeHistoryPage
                riskState={riskState}
                strategyState={strategyState}
                onNavigate={setActiveSection}
              />
            ) : activeSection === 'settings' ? (
              <SettingsPage
                settings={snapshot.settings}
                analysisConfig={analysisState.config}
                onSettingsUpdated={handleSettingsUpdated}
                onAnalysisConfigUpdated={handleAnalysisConfigUpdated}
              />
            ) : (
              <SectionViews
                marketState={marketState}
                strategyState={strategyState}
                onNavigate={setActiveSection}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
