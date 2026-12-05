import { isMarketScenarioId } from '../engine/scenarios.ts';
import type {
  MarketScenarioId,
  MarketSimulatorConfig,
  SimulationSettings,
} from '../engine/types.ts';

export interface ValidationResult<T> {
  ok: boolean;
  data?: T;
  errors?: string[];
}

const SYMBOL_REGEX = /^[A-Z0-9._-]{1,20}$/;

function isFinitePositive(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val > 0;
}

export function validateSimulationSettings(payload: unknown): ValidationResult<SimulationSettings> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, errors: ['Request payload must be a JSON object.'] };
  }

  const body = payload as Record<string, unknown>;
  const errors: string[] = [];

  const symbol = typeof body.symbol === 'string' ? body.symbol.trim().toUpperCase() : '';
  if (!SYMBOL_REGEX.test(symbol)) {
    errors.push('symbol must be 1–20 uppercase alphanumeric characters (A-Z, 0-9, ., _, -).');
  }

  const seed = body.seed;
  if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 1 || seed > 2147483647) {
    errors.push('seed must be an integer between 1 and 2,147,483,647.');
  }

  const tickSize = body.tickSize;
  if (!isFinitePositive(tickSize) || tickSize > 100) {
    errors.push('tickSize must be a finite number in (0, 100].');
  }

  const lotSize = body.lotSize;
  if (typeof lotSize !== 'number' || !Number.isInteger(lotSize) || lotSize < 1 || lotSize > 100000) {
    errors.push('lotSize must be an integer between 1 and 100,000.');
  }

  const baseSpreadBps = body.baseSpreadBps;
  if (!isFinitePositive(baseSpreadBps) || baseSpreadBps > 500) {
    errors.push('baseSpreadBps must be a finite number in (0, 500].');
  }

  const maxInventory = body.maxInventory;
  if (
    typeof maxInventory !== 'number' ||
    !Number.isInteger(maxInventory) ||
    maxInventory < 10 ||
    maxInventory > 1000000
  ) {
    errors.push('maxInventory must be an integer between 10 and 1,000,000.');
  }

  const maxDrawdownPct = body.maxDrawdownPct;
  if (!isFinitePositive(maxDrawdownPct) || maxDrawdownPct > 50) {
    errors.push('maxDrawdownPct must be a finite number in (0, 50].');
  }

  const toxicityThreshold = body.toxicityThreshold;
  if (
    typeof toxicityThreshold !== 'number' ||
    !Number.isFinite(toxicityThreshold) ||
    toxicityThreshold <= 0 ||
    toxicityThreshold >= 1
  ) {
    errors.push('toxicityThreshold must be a finite number strictly between 0 and 1.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      symbol,
      seed: seed as number,
      tickSize: tickSize as number,
      lotSize: lotSize as number,
      baseSpreadBps: baseSpreadBps as number,
      maxInventory: maxInventory as number,
      maxDrawdownPct: maxDrawdownPct as number,
      toxicityThreshold: toxicityThreshold as number,
    },
  };
}

export function validateMarketControlPayload(
  payload: unknown
): ValidationResult<Partial<MarketSimulatorConfig>> {
  if (payload === undefined || payload === null) {
    return { ok: true, data: {} };
  }
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, errors: ['Request payload must be a JSON object.'] };
  }

  const body = payload as Record<string, unknown>;
  const errors: string[] = [];
  const data: Partial<MarketSimulatorConfig> = {};

  if (body.scenario !== undefined) {
    if (!isMarketScenarioId(body.scenario)) {
      errors.push(
        'scenario must be one of NORMAL, BULLISH, BEARISH, HIGH_VOLATILITY, or TOXIC_FLOW.'
      );
    } else {
      data.scenario = body.scenario as MarketScenarioId;
    }
  }

  if (body.seed !== undefined) {
    if (
      typeof body.seed !== 'number' ||
      !Number.isInteger(body.seed) ||
      body.seed < 1 ||
      body.seed > 2147483647
    ) {
      errors.push('seed must be an integer between 1 and 2,147,483,647.');
    } else {
      data.seed = body.seed;
    }
  }

  if (body.speedMs !== undefined) {
    if (
      typeof body.speedMs !== 'number' ||
      !Number.isInteger(body.speedMs) ||
      body.speedMs < 50 ||
      body.speedMs > 5000
    ) {
      errors.push('speedMs must be an integer between 50 and 5000 milliseconds.');
    } else {
      data.speedMs = body.speedMs;
    }
  }

  if (body.symbol !== undefined) {
    const symbol = typeof body.symbol === 'string' ? body.symbol.trim().toUpperCase() : '';
    if (!SYMBOL_REGEX.test(symbol)) {
      errors.push('symbol must be 1–20 uppercase alphanumeric characters (A-Z, 0-9, ., _, -).');
    } else {
      data.symbol = symbol;
    }
  }

  if (body.initialPrice !== undefined) {
    if (!isFinitePositive(body.initialPrice) || body.initialPrice > 1000000) {
      errors.push('initialPrice must be a finite number in (0, 1,000,000].');
    } else {
      data.initialPrice = body.initialPrice;
    }
  }

  if (body.tickSize !== undefined) {
    if (!isFinitePositive(body.tickSize) || body.tickSize > 100) {
      errors.push('tickSize must be a finite number in (0, 100].');
    } else {
      data.tickSize = body.tickSize;
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, data };
}

export function validateStepPayload(payload: unknown): ValidationResult<{ count: number }> {
  if (payload === undefined || payload === null) {
    return { ok: true, data: { count: 1 } };
  }
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, errors: ['Request payload must be a JSON object.'] };
  }
  const body = payload as Record<string, unknown>;
  if (body.count === undefined) {
    return { ok: true, data: { count: 1 } };
  }
  if (
    typeof body.count !== 'number' ||
    !Number.isInteger(body.count) ||
    body.count < 1 ||
    body.count > 50
  ) {
    return { ok: false, errors: ['count must be an integer between 1 and 50.'] };
  }
  return { ok: true, data: { count: body.count } };
}

export function validateMarketAnalysisConfig(
  payload: unknown
): ValidationResult<import('../engine/types.ts').MarketAnalysisConfig> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, errors: ['Request payload must be a JSON object.'] };
  }

  const body = payload as Record<string, unknown>;
  const errors: string[] = [];

  const checkInt = (field: string, min: number, max: number): number => {
    const val = body[field];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < min || val > max) {
      errors.push(`${field} must be an integer between ${min} and ${max}.`);
      return min;
    }
    return val;
  };

  const checkFloat = (field: string, min: number, max: number): number => {
    const val = body[field];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max) {
      errors.push(`${field} must be a finite number between ${min} and ${max}.`);
      return min;
    }
    return val;
  };

  const depthLevels = checkInt('depthLevels', 1, 10);
  const volatilityWindow = checkInt('volatilityWindow', 2, 60);
  const momentumWindow = checkInt('momentumWindow', 2, 60);
  const ofiWindow = checkInt('ofiWindow', 1, 60);
  const volumeWindow = checkInt('volumeWindow', 1, 60);

  const midPriceWeight = checkFloat('midPriceWeight', 0, 1);
  const microPriceWeight = checkFloat('microPriceWeight', 0, 1);
  if (midPriceWeight + microPriceWeight <= 0) {
    errors.push('midPriceWeight + microPriceWeight must be greater than 0.');
  }

  const imbalanceAlpha = checkFloat('imbalanceAlpha', 0, 2);
  const momentumBeta = checkFloat('momentumBeta', 0, 2);
  const ofiGamma = checkFloat('ofiGamma', 0, 2);
  const maxFairAdjustmentHalfSpreads = checkFloat('maxFairAdjustmentHalfSpreads', 0.25, 5);

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      depthLevels,
      volatilityWindow,
      momentumWindow,
      ofiWindow,
      volumeWindow,
      midPriceWeight,
      microPriceWeight,
      imbalanceAlpha,
      momentumBeta,
      ofiGamma,
      maxFairAdjustmentHalfSpreads,
    },
  };
}

export function validateStrategyMode(
  payload: unknown
): ValidationResult<{ mode: import('../engine/types.ts').StrategyMode }> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, errors: ['Request payload must be a JSON object.'] };
  }
  const mode = (payload as Record<string, unknown>).mode;
  if (mode !== 'CONSERVATIVE' && mode !== 'BALANCED' && mode !== 'AGGRESSIVE') {
    return {
      ok: false,
      errors: ['mode must be one of CONSERVATIVE, BALANCED, or AGGRESSIVE.'],
    };
  }
  return { ok: true, data: { mode } };
}

export function validateStrategyParameters(
  payload: unknown
): ValidationResult<import('../engine/types.ts').StrategyParameters> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, errors: ['Request payload must be a JSON object.'] };
  }

  const body = payload as Record<string, unknown>;
  const errors: string[] = [];

  const mode = body.mode;
  if (mode !== 'CONSERVATIVE' && mode !== 'BALANCED' && mode !== 'AGGRESSIVE') {
    errors.push('mode must be CONSERVATIVE, BALANCED, or AGGRESSIVE.');
  }

  const checkFloat = (field: string, min: number, max: number): number => {
    const val = body[field];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max) {
      errors.push(`${field} must be a finite number between ${min} and ${max}.`);
      return min;
    }
    return val;
  };

  const checkInt = (field: string, min: number, max: number): number => {
    const val = body[field];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < min || val > max) {
      errors.push(`${field} must be an integer between ${min} and ${max}.`);
      return min;
    }
    return val;
  };

  const baseHalfSpreadBps = checkFloat('baseHalfSpreadBps', 0.5, 100);
  const minHalfSpreadBps = checkFloat('minHalfSpreadBps', 0.25, 50);
  const maxHalfSpreadBps = checkFloat('maxHalfSpreadBps', 1, 250);
  if (minHalfSpreadBps > maxHalfSpreadBps) {
    errors.push('minHalfSpreadBps cannot exceed maxHalfSpreadBps.');
  }
  if (baseHalfSpreadBps < minHalfSpreadBps || baseHalfSpreadBps > maxHalfSpreadBps) {
    errors.push('baseHalfSpreadBps must lie between minHalfSpreadBps and maxHalfSpreadBps.');
  }

  const inventorySkewBpsPerUnit = checkFloat('inventorySkewBpsPerUnit', 0, 5);
  const volatilitySpreadMultiplier = checkFloat('volatilitySpreadMultiplier', 0, 10);
  const toxicitySpreadBps = checkFloat('toxicitySpreadBps', 0, 100);
  const baseQuoteSize = checkInt('baseQuoteSize', 1, 5000);
  const maxLongInventory = checkInt('maxLongInventory', 10, 100000);
  const maxShortInventory = checkInt('maxShortInventory', 10, 100000);
  const quoteRefreshThresholdTicks = checkInt('quoteRefreshThresholdTicks', 1, 20);
  const fixedBaselineHalfSpreadBps = checkFloat('fixedBaselineHalfSpreadBps', 0.5, 100);
  const fixedBaselineQuoteSize = checkInt('fixedBaselineQuoteSize', 1, 5000);

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      mode: mode as import('../engine/types.ts').StrategyMode,
      baseHalfSpreadBps,
      minHalfSpreadBps,
      maxHalfSpreadBps,
      inventorySkewBpsPerUnit,
      volatilitySpreadMultiplier,
      toxicitySpreadBps,
      baseQuoteSize,
      maxLongInventory,
      maxShortInventory,
      quoteRefreshThresholdTicks,
      fixedBaselineHalfSpreadBps,
      fixedBaselineQuoteSize,
    },
  };
}

export function validateAdverseSelectionConfig(
  payload: unknown
): ValidationResult<import('../engine/types.ts').AdverseSelectionConfig> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, errors: ['Request payload must be a JSON object.'] };
  }

  const body = payload as Record<string, unknown>;
  const errors: string[] = [];

  const checkFloat = (field: string, min: number, max: number): number => {
    const val = body[field];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max) {
      errors.push(`${field} must be a finite number between ${min} and ${max}.`);
      return min;
    }
    return val;
  };

  const checkInt = (field: string, min: number, max: number): number => {
    const val = body[field];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < min || val > max) {
      errors.push(`${field} must be an integer between ${min} and ${max}.`);
      return min;
    }
    return val;
  };

  const checkBool = (field: string): boolean => {
    const val = body[field];
    if (typeof val !== 'boolean') {
      errors.push(`${field} must be a boolean.`);
      return false;
    }
    return val;
  };

  const priceMoveWeight = checkFloat('priceMoveWeight', 0, 1);
  const ofiWeight = checkFloat('ofiWeight', 0, 1);
  const volatilityWeight = checkFloat('volatilityWeight', 0, 1);
  const micropriceWeight = checkFloat('micropriceWeight', 0, 1);
  const tradeDirectionWeight = checkFloat('tradeDirectionWeight', 0, 1);
  const markoutWeight = checkFloat('markoutWeight', 0, 1);

  const weightSum =
    priceMoveWeight +
    ofiWeight +
    volatilityWeight +
    micropriceWeight +
    tradeDirectionWeight +
    markoutWeight;
  if (weightSum <= 0) {
    errors.push('At least one adverse selection signal weight must be greater than 0.');
  }

  const elevatedThreshold = checkFloat('elevatedThreshold', 0.05, 0.9);
  const highThreshold = checkFloat('highThreshold', 0.1, 0.95);
  const criticalThreshold = checkFloat('criticalThreshold', 0.2, 0.99);
  if (!(elevatedThreshold < highThreshold && highThreshold < criticalThreshold)) {
    errors.push('Risk thresholds must satisfy elevatedThreshold < highThreshold < criticalThreshold.');
  }

  const markoutHorizonSteps = checkInt('markoutHorizonSteps', 1, 30);
  const circuitBreakerEnabled = checkBool('circuitBreakerEnabled');
  const circuitBreakerToxicityThreshold = checkFloat('circuitBreakerToxicityThreshold', 0.2, 1.0);
  const circuitBreakerConsecutiveTicks = checkInt('circuitBreakerConsecutiveTicks', 1, 20);
  const circuitBreakerMaxDrawdown = checkFloat('circuitBreakerMaxDrawdown', 0, 100000);
  const circuitBreakerCooldownSteps = checkInt('circuitBreakerCooldownSteps', 1, 100);
  const autoResumeAfterCooldown = checkBool('autoResumeAfterCooldown');

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      priceMoveWeight,
      ofiWeight,
      volatilityWeight,
      micropriceWeight,
      tradeDirectionWeight,
      markoutWeight,
      elevatedThreshold,
      highThreshold,
      criticalThreshold,
      markoutHorizonSteps,
      circuitBreakerEnabled,
      circuitBreakerToxicityThreshold,
      circuitBreakerConsecutiveTicks,
      circuitBreakerMaxDrawdown,
      circuitBreakerCooldownSteps,
      autoResumeAfterCooldown,
    },
  };
}

export function validateRiskControlsConfig(
  payload: unknown
): ValidationResult<import('../engine/types.ts').RiskControlsConfig> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, errors: ['Request payload must be a JSON object.'] };
  }

  const body = payload as Record<string, unknown>;
  const errors: string[] = [];

  const checkInt = (field: string, min: number, max: number): number => {
    const val = body[field];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < min || val > max) {
      errors.push(`${field} must be an integer between ${min} and ${max}.`);
      return min;
    }
    return val;
  };

  const checkFloat = (field: string, min: number, max: number): number => {
    const val = body[field];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max) {
      errors.push(`${field} must be a finite number between ${min} and ${max}.`);
      return min;
    }
    return val;
  };

  const maxInventoryLimit = checkInt('maxInventoryLimit', 1, 100000);
  const maxOrderQuantity = checkInt('maxOrderQuantity', 1, 50000);
  if (maxOrderQuantity > maxInventoryLimit) {
    errors.push('maxOrderQuantity cannot exceed maxInventoryLimit.');
  }
  const maxNotionalExposure = checkFloat('maxNotionalExposure', 100, 10000000);
  const maxDailyLoss = checkFloat('maxDailyLoss', 1, 1000000);
  const maxDrawdownLimit = checkFloat('maxDrawdownLimit', 1, 1000000);
  const maxPermittedSpreadBps = checkFloat('maxPermittedSpreadBps', 1, 500);
  const maxVolatilityThresholdBps = checkFloat('maxVolatilityThresholdBps', 1, 500);
  const makerFeeBps = checkFloat('makerFeeBps', 0, 50);

  const circuitBreakerEnabled = body.circuitBreakerEnabled;
  if (typeof circuitBreakerEnabled !== 'boolean') {
    errors.push('circuitBreakerEnabled must be a boolean.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      maxInventoryLimit,
      maxOrderQuantity,
      maxNotionalExposure,
      maxDailyLoss,
      maxDrawdownLimit,
      maxPermittedSpreadBps,
      maxVolatilityThresholdBps,
      makerFeeBps,
      circuitBreakerEnabled: circuitBreakerEnabled as boolean,
    },
  };
}

const VALID_BACKTEST_STRATEGIES = new Set([
  'FIXED_SPREAD_BASELINE',
  'INVENTORY_AWARE',
  'DYNAMIC_SPREAD',
  'ADVERSE_SELECTION_AWARE',
]);

export function validateBacktestConfig(
  payload: unknown
): ValidationResult<import('../engine/types.ts').BacktestConfig> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, errors: ['Request payload must be a JSON object.'] };
  }

  const body = payload as Record<string, unknown>;
  const errors: string[] = [];

  const checkInt = (field: string, min: number, max: number): number => {
    const val = body[field];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < min || val > max) {
      errors.push(`${field} must be an integer between ${min} and ${max}.`);
      return min;
    }
    return val;
  };

  const checkFloat = (field: string, min: number, max: number): number => {
    const val = body[field];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max) {
      errors.push(`${field} must be a finite number between ${min} and ${max}.`);
      return min;
    }
    return val;
  };

  const rawSymbol =
    body.symbol === undefined
      ? 'YUBI-BOND-10Y'
      : typeof body.symbol === 'string'
        ? body.symbol.trim().toUpperCase()
        : '';
  if (!SYMBOL_REGEX.test(rawSymbol)) {
    errors.push('symbol must be 1–20 uppercase alphanumeric characters (A-Z, 0-9, ., _, -).');
  }

  const initialCapital = checkFloat('initialCapital', 1000, 100000000);
  const maxInventoryLimit = checkInt('maxInventoryLimit', 10, 50000);

  const startingInventory = body.startingInventory;
  if (
    typeof startingInventory !== 'number' ||
    !Number.isInteger(startingInventory) ||
    Math.abs(startingInventory) > maxInventoryLimit
  ) {
    errors.push(
      `startingInventory must be an integer within [-${maxInventoryLimit}, +${maxInventoryLimit}].`
    );
  }

  const durationSteps = checkInt('durationSteps', 20, 1000);
  const seed = checkInt('seed', 1, 2147483647);

  if (!isMarketScenarioId(body.scenario)) {
    errors.push(
      'scenario must be one of NORMAL, BULLISH, BEARISH, HIGH_VOLATILITY, or TOXIC_FLOW.'
    );
  }

  const selectedStrategy = body.selectedStrategy;
  if (typeof selectedStrategy !== 'string' || !VALID_BACKTEST_STRATEGIES.has(selectedStrategy)) {
    errors.push(
      'selectedStrategy must be one of FIXED_SPREAD_BASELINE, INVENTORY_AWARE, DYNAMIC_SPREAD, or ADVERSE_SELECTION_AWARE.'
    );
  }

  const strategyMode = body.strategyMode ?? 'BALANCED';
  if (
    strategyMode !== 'CONSERVATIVE' &&
    strategyMode !== 'BALANCED' &&
    strategyMode !== 'AGGRESSIVE'
  ) {
    errors.push('strategyMode must be CONSERVATIVE, BALANCED, or AGGRESSIVE.');
  }

  const baseHalfSpreadBps = checkFloat('baseHalfSpreadBps', 0.5, 100);
  const makerFeeBps = checkFloat('makerFeeBps', 0, 50);
  const slippageBps = checkFloat('slippageBps', 0, 50);

  const tickSize =
    body.tickSize === undefined ? 0.01 : checkFloat('tickSize', 0.0001, 100);
  const initialPrice =
    body.initialPrice === undefined ? 100 : checkFloat('initialPrice', 1, 1000000);
  const maxDailyLoss =
    body.maxDailyLoss === undefined ? undefined : checkFloat('maxDailyLoss', 1, 10000000);
  const maxDrawdownLimit =
    body.maxDrawdownLimit === undefined ? undefined : checkFloat('maxDrawdownLimit', 1, 10000000);
  const maxVolatilityThresholdBps =
    body.maxVolatilityThresholdBps === undefined
      ? undefined
      : checkFloat('maxVolatilityThresholdBps', 1, 1000);

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      symbol: rawSymbol,
      initialCapital,
      startingInventory: startingInventory as number,
      durationSteps,
      seed,
      scenario: body.scenario as MarketScenarioId,
      selectedStrategy: selectedStrategy as import('../engine/types.ts').BacktestStrategyId,
      strategyMode: strategyMode as import('../engine/types.ts').StrategyMode,
      baseHalfSpreadBps,
      maxInventoryLimit,
      makerFeeBps,
      slippageBps,
      tickSize,
      initialPrice,
      ...(maxDailyLoss !== undefined ? { maxDailyLoss } : {}),
      ...(maxDrawdownLimit !== undefined ? { maxDrawdownLimit } : {}),
      ...(maxVolatilityThresholdBps !== undefined ? { maxVolatilityThresholdBps } : {}),
    },
  };
}


