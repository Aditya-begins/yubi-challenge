import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { RotateCcw, Save } from 'lucide-react';
import type {
  MarketAnalysisConfig,
  MarketAnalysisState,
  SimulationSettings,
} from '../engine/types.ts';
import { AlertBanner } from '../components/AlertBanner.tsx';
import {
  resetAnalysisConfig,
  resetSimulationSettings,
  updateAnalysisConfig,
  updateSimulationSettings,
} from '../services/api.ts';

interface SettingsPageProps {
  settings: SimulationSettings;
  analysisConfig: MarketAnalysisConfig;
  onSettingsUpdated: (next: SimulationSettings) => void;
  onAnalysisConfigUpdated: (nextState: MarketAnalysisState) => void;
}

export function SettingsPage({
  settings,
  analysisConfig,
  onSettingsUpdated,
  onAnalysisConfigUpdated,
}: SettingsPageProps) {
  const [form, setForm] = useState<SimulationSettings>(settings);
  const [savingSim, setSavingSim] = useState(false);
  const [simFeedback, setSimFeedback] = useState<{ type: 'info' | 'critical'; text: string } | null>(
    null
  );

  const [analysisForm, setAnalysisForm] = useState<MarketAnalysisConfig>(analysisConfig);
  const [savingAnalysis, setSavingAnalysis] = useState(false);
  const [analysisFeedback, setAnalysisFeedback] = useState<{
    type: 'info' | 'critical';
    text: string;
  } | null>(null);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    setAnalysisForm(analysisConfig);
  }, [analysisConfig]);

  const handleSubmitSim = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSim(true);
    setSimFeedback(null);
    try {
      const result = await updateSimulationSettings(form);
      onSettingsUpdated(result.settings);
      setSimFeedback({ type: 'info', text: result.message });
    } catch (err) {
      setSimFeedback({
        type: 'critical',
        text: err instanceof Error ? err.message : 'Unable to save simulation settings.',
      });
    } finally {
      setSavingSim(false);
    }
  };

  const handleResetSim = async () => {
    setSavingSim(true);
    setSimFeedback(null);
    try {
      const result = await resetSimulationSettings();
      setForm(result.settings);
      onSettingsUpdated(result.settings);
      setSimFeedback({ type: 'info', text: result.message });
    } catch (err) {
      setSimFeedback({
        type: 'critical',
        text: err instanceof Error ? err.message : 'Unable to reset simulation settings.',
      });
    } finally {
      setSavingSim(false);
    }
  };

  const handleSubmitAnalysis = async (e: FormEvent) => {
    e.preventDefault();
    setSavingAnalysis(true);
    setAnalysisFeedback(null);
    try {
      const result = await updateAnalysisConfig(analysisForm);
      onAnalysisConfigUpdated(result.state);
      setAnalysisFeedback({ type: 'info', text: result.message });
    } catch (err) {
      setAnalysisFeedback({
        type: 'critical',
        text: err instanceof Error ? err.message : 'Unable to save market analysis settings.',
      });
    } finally {
      setSavingAnalysis(false);
    }
  };

  const handleResetAnalysis = async () => {
    setSavingAnalysis(true);
    setAnalysisFeedback(null);
    try {
      const result = await resetAnalysisConfig();
      setAnalysisForm(result.config);
      onAnalysisConfigUpdated(result.state);
      setAnalysisFeedback({ type: 'info', text: result.message });
    } catch (err) {
      setAnalysisFeedback({
        type: 'critical',
        text: err instanceof Error ? err.message : 'Unable to reset analysis settings.',
      });
    } finally {
      setSavingAnalysis(false);
    }
  };

  const updateNumericSim = (key: keyof SimulationSettings, raw: string, integer = false) => {
    const parsed = integer ? Number.parseInt(raw, 10) : Number.parseFloat(raw);
    setForm((prev) => ({
      ...prev,
      [key]: Number.isNaN(parsed) ? 0 : parsed,
    }));
  };

  const updateNumericAnalysis = (
    key: keyof MarketAnalysisConfig,
    raw: string,
    integer = false
  ) => {
    const parsed = integer ? Number.parseInt(raw, 10) : Number.parseFloat(raw);
    setAnalysisForm((prev) => ({
      ...prev,
      [key]: Number.isNaN(parsed) ? 0 : parsed,
    }));
  };

  const weightSum = analysisForm.midPriceWeight + analysisForm.microPriceWeight;
  const normMidPct = weightSum > 0 ? ((analysisForm.midPriceWeight / weightSum) * 100).toFixed(1) : '50.0';
  const normMicroPct = weightSum > 0 ? ((analysisForm.microPriceWeight / weightSum) * 100).toFixed(1) : '50.0';

  return (
    <div className="space-y-6 max-w-4xl">
      <AlertBanner
        severity="info"
        title="Quantitative Engine Configuration"
        meta="Server-validated"
        message="All simulation, market analysis, fair price estimator, and risk guardrail parameters are validated server-side with zero hidden constants."
      />

      {/* Form 1: Market Analysis & Fair Price Estimator Configuration (Phase 3) */}
      {analysisFeedback && (
        <AlertBanner
          severity={analysisFeedback.type}
          title={
            analysisFeedback.type === 'info'
              ? 'Market Analysis Parameters Updated'
              : 'Analysis Validation Error'
          }
          message={analysisFeedback.text}
        />
      )}

      <form
        onSubmit={handleSubmitAnalysis}
        className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-6 space-y-6"
      >
        <div className="pb-4 border-b border-slate-800/70">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Market Analysis & Fair Price Estimator
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Configure rolling indicator lookbacks, anchor blending weights (currently {normMidPct}% Mid / {normMicroPct}% Micro), and normalized signal sensitivities.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">OBI Depth Levels (1–10)</span>
            <input
              type="number"
              step={1}
              min={1}
              max={10}
              value={analysisForm.depthLevels}
              onChange={(e) => updateNumericAnalysis('depthLevels', e.target.value, true)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Volatility Window (2–60)</span>
            <input
              type="number"
              step={1}
              min={2}
              max={60}
              value={analysisForm.volatilityWindow}
              onChange={(e) => updateNumericAnalysis('volatilityWindow', e.target.value, true)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Momentum Window (2–60)</span>
            <input
              type="number"
              step={1}
              min={2}
              max={60}
              value={analysisForm.momentumWindow}
              onChange={(e) => updateNumericAnalysis('momentumWindow', e.target.value, true)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">OFI Window (1–60)</span>
            <input
              type="number"
              step={1}
              min={1}
              max={60}
              value={analysisForm.ofiWindow}
              onChange={(e) => updateNumericAnalysis('ofiWindow', e.target.value, true)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Volume Window (1–60)</span>
            <input
              type="number"
              step={1}
              min={1}
              max={60}
              value={analysisForm.volumeWindow}
              onChange={(e) => updateNumericAnalysis('volumeWindow', e.target.value, true)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Max Clamp (Half-Spreads)</span>
            <input
              type="number"
              step="0.25"
              min="0.25"
              max="5"
              value={analysisForm.maxFairAdjustmentHalfSpreads}
              onChange={(e) => updateNumericAnalysis('maxFairAdjustmentHalfSpreads', e.target.value)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Mid-Price Weight (w_mid)</span>
            <input
              type="number"
              step="0.05"
              min="0"
              max="1"
              value={analysisForm.midPriceWeight}
              onChange={(e) => updateNumericAnalysis('midPriceWeight', e.target.value)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Microprice Weight (w_micro)</span>
            <input
              type="number"
              step="0.05"
              min="0"
              max="1"
              value={analysisForm.microPriceWeight}
              onChange={(e) => updateNumericAnalysis('microPriceWeight', e.target.value)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">OBI Sensitivity (α)</span>
            <input
              type="number"
              step="0.05"
              min="0"
              max="2"
              value={analysisForm.imbalanceAlpha}
              onChange={(e) => updateNumericAnalysis('imbalanceAlpha', e.target.value)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Momentum Sensitivity (β)</span>
            <input
              type="number"
              step="0.05"
              min="0"
              max="2"
              value={analysisForm.momentumBeta}
              onChange={(e) => updateNumericAnalysis('momentumBeta', e.target.value)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">OFI Sensitivity (γ)</span>
            <input
              type="number"
              step="0.05"
              min="0"
              max="2"
              value={analysisForm.ofiGamma}
              onChange={(e) => updateNumericAnalysis('ofiGamma', e.target.value)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 pt-4 border-t border-slate-800/70">
          <button
            type="button"
            onClick={handleResetAnalysis}
            disabled={savingAnalysis}
            className="inline-flex items-center gap-2 rounded-md border border-slate-700/80 bg-transparent px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Analysis Defaults</span>
          </button>

          <button
            type="submit"
            disabled={savingAnalysis}
            className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savingAnalysis ? 'Applying...' : 'Apply Estimator Parameters'}</span>
          </button>
        </div>
      </form>

      {/* Form 2: Market Simulator & Risk Configuration */}
      {simFeedback && (
        <AlertBanner
          severity={simFeedback.type}
          title={simFeedback.type === 'info' ? 'Configuration Updated' : 'Validation Error'}
          message={simFeedback.text}
        />
      )}

      <form
        onSubmit={handleSubmitSim}
        className="rounded-lg border border-slate-800/80 bg-[#0D1321] p-6 space-y-6"
      >
        <div className="pb-4 border-b border-slate-800/70">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Market & Risk Guardrail Parameters
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Configure the simulated instrument contract, deterministic PRNG seed, and risk limits.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Instrument Symbol</span>
            <input
              type="text"
              value={form.symbol}
              onChange={(e) => setForm((prev) => ({ ...prev, symbol: e.target.value.toUpperCase() }))}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Deterministic PRNG Seed</span>
            <input
              type="number"
              step={1}
              min={1}
              value={form.seed}
              onChange={(e) => updateNumericSim('seed', e.target.value, true)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Tick Size ($)</span>
            <input
              type="number"
              step="0.001"
              min="0.001"
              value={form.tickSize}
              onChange={(e) => updateNumericSim('tickSize', e.target.value)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Standard Lot Size (Units)</span>
            <input
              type="number"
              step={1}
              min={1}
              value={form.lotSize}
              onChange={(e) => updateNumericSim('lotSize', e.target.value, true)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Base Target Spread (bps)</span>
            <input
              type="number"
              step="0.5"
              min="0.5"
              value={form.baseSpreadBps}
              onChange={(e) => updateNumericSim('baseSpreadBps', e.target.value)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Max Inventory Limit (± Units)</span>
            <input
              type="number"
              step={10}
              min={10}
              value={form.maxInventory}
              onChange={(e) => updateNumericSim('maxInventory', e.target.value, true)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Max Drawdown Kill-Switch (%)</span>
            <input
              type="number"
              step="0.1"
              min="0.1"
              max="50"
              value={form.maxDrawdownPct}
              onChange={(e) => updateNumericSim('maxDrawdownPct', e.target.value)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Toxicity Alert Threshold (0–1)</span>
            <input
              type="number"
              step="0.05"
              min="0.05"
              max="0.95"
              value={form.toxicityThreshold}
              onChange={(e) => updateNumericSim('toxicityThreshold', e.target.value)}
              className="w-full rounded-md border border-slate-700/80 bg-[#070B14] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              required
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 pt-4 border-t border-slate-800/70">
          <button
            type="button"
            onClick={handleResetSim}
            disabled={savingSim}
            className="inline-flex items-center gap-2 rounded-md border border-slate-700/80 bg-transparent px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Defaults</span>
          </button>

          <button
            type="submit"
            disabled={savingSim}
            className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savingSim ? 'Saving...' : 'Save Configuration'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
