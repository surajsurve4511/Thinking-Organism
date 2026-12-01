/**
 * Thinking Organism 2.0 — Mathematical Substrate: Mathematical Prover & Action Verifier
 * 
 * Formal Predicate Verification, Invariant Proofs, Numeric Bounds & Convergence Analysis
 * 
 * Neuroscience & Cognitive Architecture Metaphor:
 * Modeled after the prefrontal-anterior cingulate cortex (ACC) and cerebellar comparator
 * loop (Carter et al., 1998; Ito, 2008; Wolpert & Kawato, 1998). In biological motor and
 * cognitive planning, an efference copy of a planned action is cross-checked against
 * homeostatic preconditions (somatic viability, energy/metabolic budget) before motor
 * release. Following execution, sensory reafference is checked against expected postconditions
 * and conservation invariants. Divergence or invariant breach triggers swift inhibitory
 * gating (subthalamic nucleus veto) and Bayesian parameter adaptation.
 * 
 * Research Basis:
 * - Hoare, C. A. R. (1969). An Axiomatic Basis for Computer Programming. Communications of the ACM, 12(10), 576-580.
 * - Dijkstra, E. W. (1976). A Discipline of Programming. Prentice-Hall.
 * - Cauchy, A.-L. (1821). Cours d'Analyse de l'École Royale Polytechnique. (Cauchy sequence convergence criterion).
 * - Burden, R. L., & Faires, J. D. (2010). Numerical Analysis (9th ed.). Cengage Learning. (Order of convergence & contraction mapping).
 * - Neumaier, A. (1974). Rundungsfehleranalyse einiger Algorithmen zur Summation endlicher Summen. ZAMM, 54(1), 39-51.
 * - Meyer, B. (1992). Applying "Design by Contract". IEEE Computer, 25(10), 40-51.
 */

import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';
import {
  HoareTriple,
  HoarePredicate,
  createSchemaPredicate,
  createNumericBoundPredicate,
  createRelationalPredicate,
  evaluateHoareTriple,
} from './invariants.js';

const log = createLogger('MATH:PROVER');

// Numerical stability constants
const EPSILON = 1e-12;
const DEFAULT_TOLERANCE = 1e-6;

// ---------------------------------------------------------------------------
// 0. Numerical Utility Functions
// ---------------------------------------------------------------------------

/**
 * Clamps a numeric value strictly within [min, max].
 * Handles NaN by returning min.
 * 
 * @param {number} val - Input number
 * @param {number} [min=0] - Lower bound
 * @param {number} [max=1] - Upper bound
 * @returns {number}
 */
export function clamp(val, min = 0, max = 1) {
  if (typeof val !== 'number' || Number.isNaN(val)) return min;
  return Math.max(min, Math.min(max, val));
}

/**
 * Neumaier compensated summation algorithm for IEEE 754 floating point numbers.
 * Provides catastrophic cancellation defense and guarantees O(eps) error accumulation.
 * Reference: Neumaier, A. (1974).
 * 
 * @param {number[]} values - Array of real numbers
 * @returns {number}
 */
export function stableSum(values) {
  if (!Array.isArray(values) || values.length === 0) return 0.0;
  let sum = 0.0;
  let c = 0.0; // Compensation accumulator

  for (let i = 0; i < values.length; i++) {
    const val = values[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) return NaN;
    const t = sum + val;
    if (Math.abs(sum) >= Math.abs(val)) {
      c += (sum - t) + val;
    } else {
      c += (val - t) + sum;
    }
    sum = t;
  }
  return sum + c;
}

/**
 * Safely extracts a nested property using dot-notation (e.g. 'telemetry.cost').
 * 
 * @param {any} obj - Source object
 * @param {string} path - Property path
 * @returns {any}
 */
function getNestedValue(obj, path) {
  if (obj === null || obj === undefined || !path) return obj;
  if (typeof path !== 'string') return undefined;
  const parts = path.split('.');
  let current = obj;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    current = current[part];
  }
  return current;
}

// ---------------------------------------------------------------------------
// 1. Built-in Precondition Library (Reusable Predicates)
// ---------------------------------------------------------------------------

/**
 * Precondition: Verifies whether action cost is within available budget.
 * Formula: 0 <= cost <= budget
 * 
 * @param {number|Object} cost - Numeric cost or action object containing cost
 * @param {number} [budget] - Available budget limit
 * @returns {{ valid: boolean, passed: boolean, name: string, cost?: number, budget?: number, error?: string }}
 */
export function budgetSufficient(cost, budget) {
  let c, b;
  if (typeof cost === 'object' && cost !== null) {
    c = cost.cost ?? cost.price ?? cost.amount;
    b = budget ?? cost.budget ?? cost.limit;
  } else {
    c = cost;
    b = budget;
  }

  if (typeof c !== 'number' || !Number.isFinite(c) || c < 0) {
    return {
      valid: false,
      passed: false,
      name: 'budgetSufficient',
      cost: c,
      budget: b,
      error: `Cost must be a non-negative finite number, received ${c}.`,
    };
  }
  if (typeof b !== 'number' || !Number.isFinite(b) || b < 0) {
    return {
      valid: false,
      passed: false,
      name: 'budgetSufficient',
      cost: c,
      budget: b,
      error: `Budget must be a non-negative finite number, received ${b}.`,
    };
  }

  // Floating point guard against 0.1 + 0.2 > 0.3
  if (c > b + EPSILON) {
    return {
      valid: false,
      passed: false,
      name: 'budgetSufficient',
      cost: c,
      budget: b,
      error: `Insufficient budget: action cost ${c} exceeds budget limit ${b}.`,
    };
  }

  return {
    valid: true,
    passed: true,
    name: 'budgetSufficient',
    cost: c,
    budget: b,
  };
}

/**
 * Creates a HoarePredicate for budgetSufficient.
 * @param {number} budget - Maximum allowable budget
 * @param {string} [costField='cost'] - Property name containing the cost
 * @returns {HoarePredicate}
 */
budgetSufficient.asPredicate = function (budget, costField = 'cost') {
  return new HoarePredicate({
    name: 'budgetSufficient',
    description: `Cost in field "${costField}" <= budget ${budget}`,
    evaluator: (data) => budgetSufficient(data, budget),
  });
};

/**
 * Precondition: Verifies whether a probability value lies strictly in [0, 1].
 * Formula: 0 <= p <= 1
 * 
 * @param {number|Object} p - Probability number or object containing probability
 * @returns {{ valid: boolean, passed: boolean, name: string, value?: number, error?: string }}
 */
export function probabilityValid(p) {
  let val;
  if (typeof p === 'object' && p !== null) {
    val = p.probability ?? p.p ?? p.prob;
  } else {
    val = p;
  }

  if (typeof val !== 'number' || !Number.isFinite(val)) {
    return {
      valid: false,
      passed: false,
      name: 'probabilityValid',
      value: val,
      error: `Probability must be a finite number, received ${val}.`,
    };
  }

  // Guard with epsilon against float rounding
  if (val < -EPSILON || val > 1.0 + EPSILON) {
    return {
      valid: false,
      passed: false,
      name: 'probabilityValid',
      value: val,
      error: `Probability ${val} outside valid range [0, 1].`,
    };
  }

  return {
    valid: true,
    passed: true,
    name: 'probabilityValid',
    value: clamp(val, 0, 1),
  };
}

/**
 * Creates a HoarePredicate for probabilityValid.
 * @param {string} [field='probability'] - Property name containing the probability
 * @returns {HoarePredicate}
 */
probabilityValid.asPredicate = function (field = 'probability') {
  return new HoarePredicate({
    name: 'probabilityValid',
    description: `Probability field "${field}" in [0, 1]`,
    evaluator: (data) => probabilityValid(field ? data?.[field] ?? data : data),
  });
};

/**
 * Precondition: Recursively verifies that all numeric parameters in a payload are finite (not NaN, not +/-Infinity).
 * 
 * @param {any} params - Parameter object, array, or scalar
 * @returns {{ valid: boolean, passed: boolean, name: string, error?: string }}
 */
export function parametersFinite(params) {
  if (params === null || params === undefined) {
    return {
      valid: false,
      passed: false,
      name: 'parametersFinite',
      error: 'Parameters payload is null or undefined.',
    };
  }

  const visited = new Set();
  const queue = [{ val: params, path: 'params' }];

  while (queue.length > 0) {
    const { val, path } = queue.shift();

    if (val === null || val === undefined) continue;

    if (typeof val === 'number') {
      if (!Number.isFinite(val)) {
        return {
          valid: false,
          passed: false,
          name: 'parametersFinite',
          error: `Non-finite numeric parameter detected at path "${path}": ${val}.`,
        };
      }
      continue;
    }

    if (typeof val === 'object') {
      if (visited.has(val)) continue; // Circular reference protection
      visited.add(val);

      if (Array.isArray(val)) {
        for (let i = 0; i < val.length; i++) {
          queue.push({ val: val[i], path: `${path}[${i}]` });
        }
      } else {
        for (const [k, v] of Object.entries(val)) {
          queue.push({ val: v, path: `${path}.${k}` });
        }
      }
    }
  }

  return {
    valid: true,
    passed: true,
    name: 'parametersFinite',
  };
}

/**
 * Creates a HoarePredicate for parametersFinite.
 * @param {string} [field] - Optional nested field to inspect
 * @returns {HoarePredicate}
 */
parametersFinite.asPredicate = function (field) {
  return new HoarePredicate({
    name: 'parametersFinite',
    description: `All numeric parameters in "${field || 'root'}" are finite`,
    evaluator: (data) => parametersFinite(field ? getNestedValue(data, field) : data),
  });
};

/**
 * Precondition: Verifies that action input is non-null, non-undefined, and non-empty.
 * 
 * @param {any} input - Input value to inspect
 * @returns {{ valid: boolean, passed: boolean, name: string, error?: string }}
 */
export function inputNotEmpty(input) {
  if (input === null || input === undefined) {
    return {
      valid: false,
      passed: false,
      name: 'inputNotEmpty',
      error: 'Input is null or undefined.',
    };
  }

  if (typeof input === 'string' && input.trim().length === 0) {
    return {
      valid: false,
      passed: false,
      name: 'inputNotEmpty',
      error: 'Input string is empty.',
    };
  }

  if (Array.isArray(input) && input.length === 0) {
    return {
      valid: false,
      passed: false,
      name: 'inputNotEmpty',
      error: 'Input array is empty.',
    };
  }

  if ((input instanceof Set || input instanceof Map) && input.size === 0) {
    return {
      valid: false,
      passed: false,
      name: 'inputNotEmpty',
      error: 'Input collection is empty.',
    };
  }

  if (typeof input === 'object' && !(input instanceof Date) && !(input instanceof RegExp)) {
    if (Object.keys(input).length === 0) {
      return {
        valid: false,
        passed: false,
        name: 'inputNotEmpty',
        error: 'Input object has no properties.',
      };
    }
  }

  return {
    valid: true,
    passed: true,
    name: 'inputNotEmpty',
  };
}

/**
 * Creates a HoarePredicate for inputNotEmpty.
 * @param {string} [field] - Optional nested field to inspect
 * @returns {HoarePredicate}
 */
inputNotEmpty.asPredicate = function (field) {
  return new HoarePredicate({
    name: 'inputNotEmpty',
    description: `Input in "${field || 'root'}" is non-empty`,
    evaluator: (data) => inputNotEmpty(field ? getNestedValue(data, field) : data),
  });
};

/**
 * Precondition: Verifies worst-case loss is within permissible risk limits.
 * Formula: maxLoss <= riskLimit
 * 
 * @param {number|Object} maxLoss - Worst-case loss or action object containing loss
 * @param {number} [riskLimit] - Maximum permissible risk limit
 * @returns {{ valid: boolean, passed: boolean, name: string, maxLoss?: number, riskLimit?: number, error?: string }}
 */
export function riskWithinLimits(maxLoss, riskLimit) {
  let ml, rl;
  if (typeof maxLoss === 'object' && maxLoss !== null) {
    ml = maxLoss.maxLoss ?? maxLoss.worstCaseLoss ?? maxLoss.loss;
    rl = riskLimit ?? maxLoss.riskLimit ?? maxLoss.limit;
  } else {
    ml = maxLoss;
    rl = riskLimit;
  }

  if (typeof ml !== 'number' || !Number.isFinite(ml) || ml < 0) {
    return {
      valid: false,
      passed: false,
      name: 'riskWithinLimits',
      maxLoss: ml,
      riskLimit: rl,
      error: `maxLoss must be a non-negative finite number, received ${ml}.`,
    };
  }
  if (typeof rl !== 'number' || !Number.isFinite(rl) || rl < 0) {
    return {
      valid: false,
      passed: false,
      name: 'riskWithinLimits',
      maxLoss: ml,
      riskLimit: rl,
      error: `riskLimit must be a non-negative finite number, received ${rl}.`,
    };
  }

  if (ml > rl + EPSILON) {
    return {
      valid: false,
      passed: false,
      name: 'riskWithinLimits',
      maxLoss: ml,
      riskLimit: rl,
      error: `Risk limit breach: worst-case loss ${ml} exceeds risk limit ${rl}.`,
    };
  }

  return {
    valid: true,
    passed: true,
    name: 'riskWithinLimits',
    maxLoss: ml,
    riskLimit: rl,
  };
}

/**
 * Creates a HoarePredicate for riskWithinLimits.
 * @param {number} riskLimit - Maximum allowable loss
 * @param {string} [lossField='maxLoss'] - Field containing the worst-case loss
 * @returns {HoarePredicate}
 */
riskWithinLimits.asPredicate = function (riskLimit, lossField = 'maxLoss') {
  return new HoarePredicate({
    name: 'riskWithinLimits',
    description: `Worst-case loss in "${lossField}" <= risk limit ${riskLimit}`,
    evaluator: (data) => riskWithinLimits(data, riskLimit),
  });
};

/**
 * Reusable library of built-in precondition predicates.
 */
export const builtinPreconditions = {
  budgetSufficient,
  probabilityValid,
  parametersFinite,
  inputNotEmpty,
  riskWithinLimits,
};

// ---------------------------------------------------------------------------
// 2. Built-in Postcondition Library (Reusable Predicates)
// ---------------------------------------------------------------------------

/**
 * Postcondition: Verifies that action execution produced a non-null, non-undefined result.
 * 
 * @param {any} result - Output of action execution
 * @returns {{ valid: boolean, passed: boolean, name: string, error?: string }}
 */
export function outputNotNull(result) {
  if (result === null || result === undefined) {
    return {
      valid: false,
      passed: false,
      name: 'outputNotNull',
      error: 'Action returned null or undefined output.',
    };
  }
  return {
    valid: true,
    passed: true,
    name: 'outputNotNull',
  };
}

/**
 * Creates a HoarePredicate for outputNotNull.
 * @param {string} [field] - Optional nested field to inspect
 * @returns {HoarePredicate}
 */
outputNotNull.asPredicate = function (field) {
  return new HoarePredicate({
    name: 'outputNotNull',
    description: `Output in "${field || 'result'}" is non-null`,
    evaluator: (res) => outputNotNull(field ? getNestedValue(res, field) : res),
  });
};

/**
 * Postcondition: Verifies execution duration did not exceed execution timeout limit.
 * Formula: durationMs <= limitMs
 * 
 * @param {number|Object} durationMs - Duration in milliseconds or result object
 * @param {number} [limitMs] - Timeout limit in milliseconds
 * @returns {{ valid: boolean, passed: boolean, name: string, durationMs?: number, limitMs?: number, error?: string }}
 */
export function executionWithinTimeout(durationMs, limitMs) {
  let d, l;
  if (typeof durationMs === 'object' && durationMs !== null) {
    d = durationMs.durationMs ?? durationMs.executionTimeMs ?? durationMs.duration;
    l = limitMs ?? durationMs.limitMs ?? durationMs.timeoutMs ?? durationMs.limit;
  } else {
    d = durationMs;
    l = limitMs;
  }

  if (typeof d !== 'number' || !Number.isFinite(d) || d < 0) {
    return {
      valid: false,
      passed: false,
      name: 'executionWithinTimeout',
      durationMs: d,
      limitMs: l,
      error: `Execution duration must be a non-negative finite number, received ${d}.`,
    };
  }
  if (typeof l !== 'number' || !Number.isFinite(l) || l <= 0) {
    return {
      valid: false,
      passed: false,
      name: 'executionWithinTimeout',
      durationMs: d,
      limitMs: l,
      error: `Timeout limit must be a positive finite number, received ${l}.`,
    };
  }

  if (d > l) {
    return {
      valid: false,
      passed: false,
      name: 'executionWithinTimeout',
      durationMs: d,
      limitMs: l,
      error: `Execution duration ${d}ms exceeded timeout limit of ${l}ms.`,
    };
  }

  return {
    valid: true,
    passed: true,
    name: 'executionWithinTimeout',
    durationMs: d,
    limitMs: l,
  };
}

/**
 * Creates a HoarePredicate for executionWithinTimeout.
 * @param {number} limitMs - Timeout limit in milliseconds
 * @param {string} [durationField='durationMs'] - Field containing the elapsed time
 * @returns {HoarePredicate}
 */
executionWithinTimeout.asPredicate = function (limitMs, durationField = 'durationMs') {
  return new HoarePredicate({
    name: 'executionWithinTimeout',
    description: `Execution duration <= ${limitMs}ms`,
    evaluator: (res) => executionWithinTimeout(res, limitMs),
  });
};

/**
 * Postcondition: Verifies actual cost did not exceed estimate within a tolerance fraction.
 * Formula: actualCost <= estimatedCost * (1 + toleranceFraction)
 * 
 * @param {number|Object} actualCost - Incurred cost or telemetry object
 * @param {number} [estimatedCost] - Prior estimated cost
 * @param {number} [toleranceFraction=0.1] - Permissible overshoot fraction (e.g. 0.1 = +10%)
 * @returns {{ valid: boolean, passed: boolean, name: string, actualCost?: number, estimatedCost?: number, toleranceFraction?: number, error?: string }}
 */
export function costWithinEstimate(actualCost, estimatedCost, toleranceFraction = 0.1) {
  let act, est, tol;
  if (typeof actualCost === 'object' && actualCost !== null) {
    act = actualCost.actualCost ?? actualCost.cost;
    est = estimatedCost ?? actualCost.estimatedCost ?? actualCost.estimate;
    tol = toleranceFraction ?? actualCost.toleranceFraction ?? 0.1;
  } else {
    act = actualCost;
    est = estimatedCost;
    tol = toleranceFraction;
  }

  if (typeof act !== 'number' || !Number.isFinite(act) || act < 0) {
    return {
      valid: false,
      passed: false,
      name: 'costWithinEstimate',
      actualCost: act,
      estimatedCost: est,
      error: `actualCost must be a non-negative finite number, received ${act}.`,
    };
  }
  if (typeof est !== 'number' || !Number.isFinite(est) || est < 0) {
    return {
      valid: false,
      passed: false,
      name: 'costWithinEstimate',
      actualCost: act,
      estimatedCost: est,
      error: `estimatedCost must be a non-negative finite number, received ${est}.`,
    };
  }
  if (typeof tol !== 'number' || !Number.isFinite(tol) || tol < 0) {
    return {
      valid: false,
      passed: false,
      name: 'costWithinEstimate',
      actualCost: act,
      estimatedCost: est,
      toleranceFraction: tol,
      error: `toleranceFraction must be non-negative, received ${tol}.`,
    };
  }

  const maxAllowed = est * (1.0 + tol) + EPSILON;
  if (act > maxAllowed) {
    return {
      valid: false,
      passed: false,
      name: 'costWithinEstimate',
      actualCost: act,
      estimatedCost: est,
      toleranceFraction: tol,
      error: `Actual cost ${act} exceeded estimate ${est} beyond ${(tol * 100).toFixed(1)}% tolerance (max allowed: ${Number(maxAllowed.toFixed(6))}).`,
    };
  }

  return {
    valid: true,
    passed: true,
    name: 'costWithinEstimate',
    actualCost: act,
    estimatedCost: est,
    toleranceFraction: tol,
  };
}

/**
 * Creates a HoarePredicate for costWithinEstimate.
 * @param {number} estimatedCost - Estimated baseline cost
 * @param {number} [toleranceFraction=0.1] - Tolerance fraction
 * @param {string} [costField='actualCost'] - Field containing the actual cost
 * @returns {HoarePredicate}
 */
costWithinEstimate.asPredicate = function (estimatedCost, toleranceFraction = 0.1, costField = 'actualCost') {
  return new HoarePredicate({
    name: 'costWithinEstimate',
    description: `Cost in "${costField}" <= ${estimatedCost} * (1 + ${toleranceFraction})`,
    evaluator: (res) => costWithinEstimate(res, estimatedCost, toleranceFraction),
  });
};

/**
 * Postcondition: Verifies output field value falls within [min, max] range.
 * 
 * @param {any} result - Output object or primitive
 * @param {string} [field] - Nested or root field name
 * @param {number} [min=-Infinity] - Minimum bound (inclusive)
 * @param {number} [max=Infinity] - Maximum bound (inclusive)
 * @returns {{ valid: boolean, passed: boolean, name: string, field: string, value?: any, min: number, max: number, error?: string }}
 */
export function resultBounded(result, field, min = -Infinity, max = Infinity) {
  const fieldName = field || 'value';
  const val = field ? getNestedValue(result, field) : result;

  if (typeof val !== 'number' || !Number.isFinite(val)) {
    return {
      valid: false,
      passed: false,
      name: 'resultBounded',
      field: fieldName,
      value: val,
      min,
      max,
      error: `Expected finite numeric value for "${fieldName}", received ${typeof val} (${val}).`,
    };
  }

  if (val < min - EPSILON) {
    return {
      valid: false,
      passed: false,
      name: 'resultBounded',
      field: fieldName,
      value: val,
      min,
      max,
      error: `Value ${val} for "${fieldName}" is below minimum bound ${min}.`,
    };
  }

  if (val > max + EPSILON) {
    return {
      valid: false,
      passed: false,
      name: 'resultBounded',
      field: fieldName,
      value: val,
      min,
      max,
      error: `Value ${val} for "${fieldName}" exceeds maximum bound ${max}.`,
    };
  }

  return {
    valid: true,
    passed: true,
    name: 'resultBounded',
    field: fieldName,
    value: val,
    min,
    max,
  };
}

/**
 * Creates a HoarePredicate for resultBounded using createNumericBoundPredicate.
 * @param {string} field - Field to check
 * @param {number} min - Lower bound
 * @param {number} max - Upper bound
 * @returns {HoarePredicate}
 */
resultBounded.asPredicate = function (field, min = -Infinity, max = Infinity) {
  return createNumericBoundPredicate(`bound_${field || 'value'}`, { field, min, max, finite: true });
};

/**
 * Postcondition: Verifies monotonic progress between pre-action state and post-action result.
 * Directions: 'increase' (after >= before), 'decrease' (after <= before),
 *             'strict_increase' (after > before), 'strict_decrease' (after < before).
 * 
 * @param {any} before - Prior state or baseline metric
 * @param {any} after - Posterior state or result metric
 * @param {string} [field] - Property path to extract metric
 * @param {'increase'|'decrease'|'strict_increase'|'strict_decrease'} [direction='increase']
 * @returns {{ valid: boolean, passed: boolean, name: string, field: string, before?: number, after?: number, direction: string, error?: string }}
 */
export function monotonicProgress(before, after, field, direction = 'increase') {
  const fieldName = field || 'value';
  const v0 = field ? getNestedValue(before, field) : before;
  const v1 = field ? getNestedValue(after, field) : after;

  if (typeof v0 !== 'number' || !Number.isFinite(v0) || typeof v1 !== 'number' || !Number.isFinite(v1)) {
    return {
      valid: false,
      passed: false,
      name: 'monotonicProgress',
      field: fieldName,
      before: v0,
      after: v1,
      direction,
      error: `Monotonic progress requires finite numeric values: before=${v0}, after=${v1}.`,
    };
  }

  let satisfied = false;
  switch (direction) {
    case 'increase':
    case 'asc':
    case 'up':
      satisfied = v1 >= v0 - EPSILON;
      break;
    case 'strict_increase':
      satisfied = v1 > v0 + EPSILON;
      break;
    case 'decrease':
    case 'desc':
    case 'down':
      satisfied = v1 <= v0 + EPSILON;
      break;
    case 'strict_decrease':
      satisfied = v1 < v0 - EPSILON;
      break;
    default:
      return {
        valid: false,
        passed: false,
        name: 'monotonicProgress',
        field: fieldName,
        direction,
        error: `Unknown monotonicity direction: "${direction}".`,
      };
  }

  if (!satisfied) {
    return {
      valid: false,
      passed: false,
      name: 'monotonicProgress',
      field: fieldName,
      before: v0,
      after: v1,
      direction,
      error: `Monotonic progress check failed: metric "${fieldName}" did not satisfy "${direction}" (before=${v0}, after=${v1}).`,
    };
  }

  return {
    valid: true,
    passed: true,
    name: 'monotonicProgress',
    field: fieldName,
    before: v0,
    after: v1,
    direction,
  };
}

/**
 * Creates a relational HoarePredicate for monotonicProgress.
 * @param {string} field - Field to check
 * @param {'increase'|'decrease'|'strict_increase'|'strict_decrease'} [direction='increase']
 * @returns {HoarePredicate}
 */
monotonicProgress.asPredicate = function (field, direction = 'increase') {
  return createRelationalPredicate(
    `monotonicProgress_${field || 'val'}`,
    (output, input) => monotonicProgress(input, output, field, direction),
    `Relational monotonicity progress on ${field || 'value'} (${direction})`
  );
};

/**
 * Reusable library of built-in postcondition predicates.
 */
export const builtinPostconditions = {
  outputNotNull,
  executionWithinTimeout,
  costWithinEstimate,
  resultBounded,
  monotonicProgress,
};

// ---------------------------------------------------------------------------
// 3. Invariant Templates (Common Mathematical Invariants)
// ---------------------------------------------------------------------------

/**
 * Invariant: Non-negative balance constraint.
 * Formula: balance >= 0
 * 
 * @param {any} state - Current system state or balance number
 * @param {string} [balanceField='balance'] - Property name containing balance
 * @returns {{ held: boolean, name: string, value?: number, error?: string }}
 */
export function nonNegativeBalance(state, balanceField = 'balance') {
  const val = (typeof state === 'object' && state !== null && balanceField)
    ? getNestedValue(state, balanceField)
    : state;

  if (typeof val !== 'number' || !Number.isFinite(val)) {
    return {
      held: false,
      valid: false,
      name: 'nonNegativeBalance',
      value: val,
      error: `Balance must be a finite number, received ${typeof val} (${val}).`,
    };
  }

  if (val < -EPSILON) {
    return {
      held: false,
      valid: false,
      name: 'nonNegativeBalance',
      value: val,
      error: `Non-negative balance invariant violated: balance is ${val} (< 0).`,
    };
  }

  return {
    held: true,
    valid: true,
    name: 'nonNegativeBalance',
    value: val,
  };
}

/**
 * Creates a HoarePredicate for nonNegativeBalance.
 * @param {string} [balanceField='balance']
 * @returns {HoarePredicate}
 */
nonNegativeBalance.asPredicate = function (balanceField = 'balance') {
  return new HoarePredicate({
    name: 'nonNegativeBalance',
    description: `State invariant: "${balanceField}" >= 0`,
    evaluator: (state) => nonNegativeBalance(state, balanceField),
  });
};

/**
 * Invariant: Conservation of quantity (Kirchhoff / Noether conservation law).
 * Formula: |sum(inputs) - sum(outputs)| <= tolerance
 * 
 * @param {number|number[]} inputSum - Input scalar sum or array of input quantities
 * @param {number|number[]} outputSum - Output scalar sum or array of output quantities
 * @param {number} [tolerance=1e-9] - Maximum permissible discrepancy
 * @returns {{ held: boolean, name: string, inputSum?: number, outputSum?: number, diff?: number, tolerance: number, error?: string }}
 */
export function conservationLaw(inputSum, outputSum, tolerance = 1e-9) {
  const inSum = Array.isArray(inputSum) ? stableSum(inputSum) : inputSum;
  const outSum = Array.isArray(outputSum) ? stableSum(outputSum) : outputSum;

  if (typeof inSum !== 'number' || !Number.isFinite(inSum)) {
    return {
      held: false,
      valid: false,
      name: 'conservationLaw',
      tolerance,
      error: `inputSum is not a finite number, received ${inSum}.`,
    };
  }
  if (typeof outSum !== 'number' || !Number.isFinite(outSum)) {
    return {
      held: false,
      valid: false,
      name: 'conservationLaw',
      tolerance,
      error: `outputSum is not a finite number, received ${outSum}.`,
    };
  }

  const diff = Math.abs(inSum - outSum);
  if (diff > tolerance) {
    return {
      held: false,
      valid: false,
      name: 'conservationLaw',
      inputSum: inSum,
      outputSum: outSum,
      diff,
      tolerance,
      error: `Conservation law violated: |inputSum (${inSum}) - outputSum (${outSum})| = ${diff} > tolerance ${tolerance}.`,
    };
  }

  return {
    held: true,
    valid: true,
    name: 'conservationLaw',
    inputSum: inSum,
    outputSum: outSum,
    diff,
    tolerance,
  };
}

/**
 * Creates a HoarePredicate for conservationLaw.
 * @param {Function} inputExtractor - (state) => number|number[]
 * @param {Function} outputExtractor - (state) => number|number[]
 * @param {number} [tolerance=1e-9]
 * @returns {HoarePredicate}
 */
conservationLaw.asPredicate = function (inputExtractor, outputExtractor, tolerance = 1e-9) {
  return new HoarePredicate({
    name: 'conservationLaw',
    description: `Conservation law: inputs balance outputs within +/-${tolerance}`,
    evaluator: (state) => conservationLaw(inputExtractor(state), outputExtractor(state), tolerance),
  });
};

/**
 * Invariant: Probability distribution normalization (Kolmogorov Axiom 2).
 * Formula: sum(p_i) == 1.0 and 0 <= p_i <= 1 for all i.
 * 
 * @param {number[]|Record<string, number>} distribution - Distribution array or map
 * @param {number} [tolerance=1e-6] - Allowable normalization deviation
 * @returns {{ held: boolean, name: string, sum?: number, diff?: number, count?: number, tolerance: number, error?: string }}
 */
export function probabilityNormalization(distribution, tolerance = 1e-6) {
  let probs;
  if (Array.isArray(distribution)) {
    probs = distribution;
  } else if (distribution && typeof distribution === 'object') {
    probs = Object.values(distribution);
  } else {
    return {
      held: false,
      valid: false,
      name: 'probabilityNormalization',
      tolerance,
      error: 'Probability distribution must be an array or object of values.',
    };
  }

  if (probs.length === 0) {
    return {
      held: false,
      valid: false,
      name: 'probabilityNormalization',
      tolerance,
      error: 'Probability distribution is empty.',
    };
  }

  for (let i = 0; i < probs.length; i++) {
    const p = probs[i];
    if (typeof p !== 'number' || !Number.isFinite(p) || p < -EPSILON || p > 1.0 + EPSILON) {
      return {
        held: false,
        valid: false,
        name: 'probabilityNormalization',
        tolerance,
        error: `Probability element at index ${i} is outside [0, 1]: ${p}.`,
      };
    }
  }

  const sum = stableSum(probs);
  const diff = Math.abs(sum - 1.0);

  if (diff > tolerance) {
    return {
      held: false,
      valid: false,
      name: 'probabilityNormalization',
      sum,
      diff,
      count: probs.length,
      tolerance,
      error: `Probability distribution normalization violated: sum = ${sum} (diff ${diff} > tolerance ${tolerance}).`,
    };
  }

  return {
    held: true,
    valid: true,
    name: 'probabilityNormalization',
    sum,
    diff,
    count: probs.length,
    tolerance,
  };
}

/**
 * Creates a HoarePredicate for probabilityNormalization.
 * @param {string} [field] - Property path containing the probability distribution
 * @param {number} [tolerance=1e-6]
 * @returns {HoarePredicate}
 */
probabilityNormalization.asPredicate = function (field, tolerance = 1e-6) {
  return new HoarePredicate({
    name: 'probabilityNormalization',
    description: `Probability distribution in "${field || 'root'}" sums to 1.0 within +/-${tolerance}`,
    evaluator: (state) => probabilityNormalization(field ? getNestedValue(state, field) : state, tolerance),
  });
};

/**
 * Invariant: Sequence monotonicity across an ordered series of values.
 * 
 * @param {number[]} sequence - Sequence of real numbers
 * @param {'increasing'|'decreasing'|'strictly_increasing'|'strictly_decreasing'} [direction='increasing']
 * @returns {{ held: boolean, name: string, direction: string, length?: number, error?: string }}
 */
export function monotonicity(sequence, direction = 'increasing') {
  if (!Array.isArray(sequence)) {
    return {
      held: false,
      valid: false,
      name: 'monotonicity',
      direction,
      error: 'Sequence must be an array of numbers.',
    };
  }

  if (sequence.length <= 1) {
    return {
      held: true,
      valid: true,
      name: 'monotonicity',
      direction,
      length: sequence.length,
    };
  }

  for (let i = 0; i < sequence.length - 1; i++) {
    const x0 = sequence[i];
    const x1 = sequence[i + 1];

    if (typeof x0 !== 'number' || !Number.isFinite(x0) || typeof x1 !== 'number' || !Number.isFinite(x1)) {
      return {
        held: false,
        valid: false,
        name: 'monotonicity',
        direction,
        error: `Non-finite sequence element at index ${i} or ${i + 1}: x0=${x0}, x1=${x1}.`,
      };
    }

    let ok = false;
    switch (direction) {
      case 'increasing':
        ok = x1 >= x0 - EPSILON;
        break;
      case 'strictly_increasing':
        ok = x1 > x0 + EPSILON;
        break;
      case 'decreasing':
        ok = x1 <= x0 + EPSILON;
        break;
      case 'strictly_decreasing':
        ok = x1 < x0 - EPSILON;
        break;
      default:
        return {
          held: false,
          valid: false,
          name: 'monotonicity',
          direction,
          error: `Unknown monotonicity direction: "${direction}".`,
        };
    }

    if (!ok) {
      return {
        held: false,
        valid: false,
        name: 'monotonicity',
        direction,
        error: `Monotonicity (${direction}) violated between index ${i} (${x0}) and ${i + 1} (${x1}).`,
      };
    }
  }

  return {
    held: true,
    valid: true,
    name: 'monotonicity',
    direction,
    length: sequence.length,
  };
}

/**
 * Creates a HoarePredicate for monotonicity.
 * @param {string} [field] - Property path containing the sequence
 * @param {'increasing'|'decreasing'|'strictly_increasing'|'strictly_decreasing'} [direction='increasing']
 * @returns {HoarePredicate}
 */
monotonicity.asPredicate = function (field, direction = 'increasing') {
  return new HoarePredicate({
    name: 'monotonicity',
    description: `Sequence in "${field || 'root'}" is ${direction}`,
    evaluator: (state) => monotonicity(field ? getNestedValue(state, field) : state, direction),
  });
};

/**
 * Invariant: Boundedness of state variables.
 * Formula: lower <= value <= upper
 * 
 * @param {number|number[]|any} value - Number, array of numbers, or object to verify
 * @param {number} [lower=-Infinity] - Minimum bound (inclusive)
 * @param {number} [upper=Infinity] - Maximum bound (inclusive)
 * @returns {{ held: boolean, name: string, lower: number, upper: number, error?: string }}
 */
export function boundedness(value, lower = -Infinity, upper = Infinity) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const v = value[i];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < lower - EPSILON || v > upper + EPSILON) {
        return {
          held: false,
          valid: false,
          name: 'boundedness',
          lower,
          upper,
          error: `Array element at index ${i} (${v}) is outside bounds [${lower}, ${upper}].`,
        };
      }
    }
    return {
      held: true,
      valid: true,
      name: 'boundedness',
      lower,
      upper,
    };
  }

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return {
      held: false,
      valid: false,
      name: 'boundedness',
      lower,
      upper,
      error: `Boundedness target must be a finite number or array of numbers, received ${typeof value} (${value}).`,
    };
  }

  if (value < lower - EPSILON || value > upper + EPSILON) {
    return {
      held: false,
      valid: false,
      name: 'boundedness',
      lower,
      upper,
      error: `Value ${value} is outside bounds [${lower}, ${upper}].`,
    };
  }

  return {
    held: true,
    valid: true,
    name: 'boundedness',
    lower,
    upper,
  };
}

/**
 * Creates a HoarePredicate for boundedness using createNumericBoundPredicate.
 * @param {string} [field]
 * @param {number} [lower=-Infinity]
 * @param {number} [upper=Infinity]
 * @returns {HoarePredicate}
 */
boundedness.asPredicate = function (field, lower = -Infinity, upper = Infinity) {
  return createNumericBoundPredicate(`boundedness_${field || 'value'}`, {
    field,
    min: lower,
    max: upper,
    finite: true,
  });
};

/**
 * Reusable library of invariant templates.
 */
export const invariantTemplates = {
  nonNegativeBalance,
  conservationLaw,
  probabilityNormalization,
  monotonicity,
  boundedness,
};

// ---------------------------------------------------------------------------
// 4. Convergence Checking (Cauchy Criteria & Contraction Mapping)
// ---------------------------------------------------------------------------

/**
 * Determines whether a sequence of iterative evaluations is converging.
 * 
 * Mathematical Basis:
 * - Cauchy criterion (Cauchy, 1821): A sequence (x_n) in R converges iff
 *   for every eps > 0, there exists N such that for all m, n > N, |x_m - x_n| < eps.
 * - Contraction mapping: Consecutive step increments delta_k = |x_k - x_{k-1}| shrink monotonically.
 * 
 * @param {number[]} sequence - Sequence of iterative real values
 * @param {number} [tolerance=1e-4] - Convergence step threshold
 * @returns {{ converging: boolean, rate: number|null, lastDelta: number, trend: string, tolerance: number, error?: string }}
 */
export function isConverging(sequence, tolerance = 1e-4) {
  if (!Array.isArray(sequence) || sequence.length < 2) {
    return {
      converging: false,
      rate: null,
      lastDelta: NaN,
      trend: 'insufficient_data',
      tolerance,
      error: 'Convergence check requires a sequence of at least 2 points.',
    };
  }

  // Finiteness check
  for (let i = 0; i < sequence.length; i++) {
    if (typeof sequence[i] !== 'number' || !Number.isFinite(sequence[i])) {
      return {
        converging: false,
        rate: null,
        lastDelta: NaN,
        trend: 'non_finite',
        tolerance,
        error: `Non-finite sequence element at index ${i}: ${sequence[i]}.`,
      };
    }
  }

  // Compute consecutive step sizes delta_i = |x_i - x_{i-1}|
  const deltas = [];
  for (let i = 1; i < sequence.length; i++) {
    deltas.push(Math.abs(sequence[i] - sequence[i - 1]));
  }

  const lastDelta = deltas[deltas.length - 1];

  // Case 1: Already at or within tolerance
  if (lastDelta <= tolerance) {
    const rateInfo = convergenceRate(sequence);
    return {
      converging: true,
      rate: rateInfo.rate,
      lastDelta,
      trend: 'contracting',
      tolerance,
    };
  }

  // Case 2: Only 2 points and not within tolerance
  if (deltas.length < 2) {
    return {
      converging: false,
      rate: null,
      lastDelta,
      trend: 'undetermined',
      tolerance,
    };
  }

  // Case 3: Check empirical contraction ratio rho = delta_k / delta_{k-1}
  const ratios = [];
  for (let i = 1; i < deltas.length; i++) {
    const prev = deltas[i - 1];
    const curr = deltas[i];
    // Epsilon guard against division by zero
    const r = curr / (prev + 1e-15);
    ratios.push(r);
  }

  // Focus on the recent window (up to last 5 step ratios)
  const windowRatios = ratios.slice(-Math.min(5, ratios.length));
  const avgRatio = windowRatios.reduce((acc, r) => acc + r, 0) / windowRatios.length;

  const converging = avgRatio <= 1.0 + EPSILON && (deltas[deltas.length - 1] <= deltas[0] + EPSILON);

  return {
    converging,
    rate: Number.isFinite(avgRatio) ? Number(avgRatio.toFixed(6)) : null,
    lastDelta,
    trend: avgRatio < 0.99 ? 'contracting' : (avgRatio > 1.01 ? 'diverging' : 'stationary'),
    tolerance,
  };
}

/**
 * Estimates the empirical asymptotic convergence rate of a sequence.
 * 
 * Mathematical Basis:
 * - Burden & Faires (2010), Chapter 2: If lim |x_{n+1} - L| / |x_n - L|^p = mu,
 *   we approximate the contraction factor rho = |x_{n+1} - x_n| / |x_n - x_{n-1}|.
 * - rho == 0: Exact / Superlinear convergence
 * - 0 < rho < 1: Linear convergence with contraction factor rho
 * - rho >= 1: Sublinear or divergent
 * 
 * @param {number[]} sequence - Sequence of iterative real values
 * @returns {{ rate: number|null, classification: string, stepCount: number }}
 */
export function convergenceRate(sequence) {
  if (!Array.isArray(sequence) || sequence.length < 3) {
    return {
      rate: null,
      classification: 'insufficient_data',
      stepCount: sequence?.length ?? 0,
    };
  }

  const deltas = [];
  for (let i = 1; i < sequence.length; i++) {
    deltas.push(Math.abs(sequence[i] - sequence[i - 1]));
  }

  const ratios = [];
  for (let i = 1; i < deltas.length; i++) {
    const prev = deltas[i - 1];
    const curr = deltas[i];
    if (prev <= 1e-15 && curr <= 1e-15) {
      ratios.push(0.0);
    } else {
      ratios.push(curr / (prev + 1e-15));
    }
  }

  // Use harmonic/arithmetic mean of the last up to 5 steps
  const recent = ratios.slice(-Math.min(5, ratios.length));
  const meanRatio = recent.reduce((sum, r) => sum + r, 0) / recent.length;

  if (!Number.isFinite(meanRatio)) {
    return {
      rate: null,
      classification: 'divergent',
      stepCount: sequence.length,
    };
  }

  let classification = 'linear';
  if (meanRatio <= EPSILON) {
    classification = 'superlinear';
  } else if (meanRatio < 0.5) {
    classification = 'rapid_linear';
  } else if (meanRatio < 0.95) {
    classification = 'linear';
  } else if (meanRatio <= 1.01) {
    classification = 'sublinear';
  } else {
    classification = 'divergent';
  }

  return {
    rate: Number(meanRatio.toFixed(6)),
    classification,
    stepCount: sequence.length,
  };
}

/**
 * Checks whether an iterative sequence has reached definitive convergence within a sliding window.
 * 
 * Mathematical Basis:
 * - Cauchy diameter of sliding window: diam(W) = max(W) - min(W) <= tolerance
 * 
 * @param {number[]} sequence - Sequence of iterative real values
 * @param {number} [windowSize=5] - Number of trailing points to evaluate
 * @param {number} [tolerance=1e-5] - Maximum permissible spread
 * @returns {{ converged: boolean, spread: number, windowSize: number, tolerance: number }}
 */
export function hasConverged(sequence, windowSize = 5, tolerance = 1e-5) {
  if (!Array.isArray(sequence) || sequence.length < 2) {
    return {
      converged: false,
      spread: NaN,
      windowSize: sequence?.length ?? 0,
      tolerance,
    };
  }

  const actualWindowSize = Math.min(windowSize, sequence.length);
  const window = sequence.slice(-actualWindowSize);

  let min = Infinity;
  let max = -Infinity;

  for (let i = 0; i < window.length; i++) {
    const val = window[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return {
        converged: false,
        spread: NaN,
        windowSize: actualWindowSize,
        tolerance,
      };
    }
    if (val < min) min = val;
    if (val > max) max = val;
  }

  const spread = max - min;
  const converged = spread <= tolerance;

  return {
    converged,
    spread: Number(spread.toFixed(8)),
    windowSize: actualWindowSize,
    tolerance,
  };
}

// ---------------------------------------------------------------------------
// 5. Verification Result & Prover Specification Schemas (Zod)
// ---------------------------------------------------------------------------

/**
 * Zod schema for individual precondition / postcondition outcome.
 */
export const VerificationItemResultSchema = z.object({
  name: z.string(),
  passed: z.boolean(),
  error: z.string().optional(),
});

/**
 * Zod schema for individual invariant outcome.
 */
export const InvariantItemResultSchema = z.object({
  name: z.string(),
  held: z.boolean(),
  error: z.string().optional(),
});

/**
 * Zod schema for numeric bound check outcome.
 */
export const BoundCheckResultSchema = z.object({
  field: z.string(),
  inBounds: z.boolean(),
  value: z.number().nullable().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  error: z.string().optional(),
});

/**
 * Zod schema for convergence outcome.
 */
export const ConvergenceCheckResultSchema = z.object({
  converging: z.boolean(),
  rate: z.number().nullable(),
  converged: z.boolean(),
});

/**
 * Standardized VerificationResult schema matching exact system specifications.
 */
export const VerificationResultSchema = z.object({
  verified: z.boolean(),
  preconditions: z.array(VerificationItemResultSchema),
  postconditions: z.array(VerificationItemResultSchema),
  invariants: z.array(InvariantItemResultSchema),
  bounds: z.array(BoundCheckResultSchema),
  convergence: ConvergenceCheckResultSchema,
  timestamp: z.number(),
});

/**
 * Zod schema for defining verification specifications for actions.
 */
export const ProverSpecSchema = z.object({
  name: z.string().default('ActionVerification'),
  description: z.string().optional(),
  preconditions: z.array(z.any()).default([]),
  postconditions: z.array(z.any()).default([]),
  invariants: z.array(z.any()).default([]),
  bounds: z.array(z.object({
    field: z.string().default('value'),
    min: z.number().optional().default(-Infinity),
    max: z.number().optional().default(Infinity),
    target: z.enum(['action', 'result', 'state']).default('result'),
  })).default([]),
  convergence: z.object({
    sequence: z.array(z.number()).optional(),
    sequenceField: z.string().optional(),
    tolerance: z.number().positive().default(1e-4),
    windowSize: z.number().int().positive().default(5),
    requireConvergence: z.boolean().default(false),
  }).optional(),
  state: z.any().optional(),
  timeoutMs: z.number().positive().default(5000),
});

// Alias for convenience
export const ProverSpec = ProverSpecSchema;

// ---------------------------------------------------------------------------
// 6. ActionProver Class
// ---------------------------------------------------------------------------

/**
 * Mathematical Prover & Verifier for AI actions.
 * 
 * Verifies mathematical guarantees on AI actions both before execution (preconditions)
 * and after execution (postconditions, invariants, numeric bounds, and convergence).
 */
export class ActionProver {
  /**
   * @param {Object} [defaultSpec={}] - Default verification specification
   */
  constructor(defaultSpec = {}) {
    this.defaultSpec = ProverSpecSchema.parse(defaultSpec);
  }

  /**
   * Verifies that all preconditions hold for a candidate action.
   * 
   * @param {any} action - Action parameters / efference command
   * @param {Array<HoarePredicate|Function|z.ZodSchema|Object>} [conditions=[]]
   * @returns {{ passed: boolean, results: Array<{ name: string, passed: boolean, error?: string }> }}
   */
  static verifyPreconditions(action, conditions = []) {
    const results = [];
    let allPassed = true;

    for (let i = 0; i < conditions.length; i++) {
      const cond = conditions[i];
      let name = `Precondition_${i + 1}`;
      let passed = false;
      let error = undefined;

      try {
        if (cond instanceof HoarePredicate) {
          name = cond.name;
          const evalRes = cond.evaluate(action);
          passed = Boolean(evalRes.valid);
          error = evalRes.error;
        } else if (typeof cond === 'function') {
          name = cond.name || name;
          const res = cond(action);
          if (typeof res === 'boolean') {
            passed = res;
            if (!passed) error = `Precondition "${name}" evaluated to false.`;
          } else if (res && typeof res === 'object') {
            name = res.name || name;
            passed = Boolean(res.passed ?? res.valid);
            error = passed ? undefined : (res.error || `Precondition "${name}" failed.`);
          }
        } else if (cond && typeof cond.safeParse === 'function') {
          // Zod schema
          name = cond.description || name;
          const parsed = cond.safeParse(action);
          passed = parsed.success;
          if (!passed) {
            error = parsed.error.issues.map(iss => `${iss.path.join('.') || 'root'}: ${iss.message}`).join(', ');
          }
        } else if (cond && typeof cond === 'object') {
          name = cond.name || name;
          if (typeof cond.check === 'function') {
            const chk = cond.check(action);
            passed = typeof chk === 'boolean' ? chk : Boolean(chk?.valid ?? chk?.passed);
            error = passed ? undefined : (chk?.error || `Precondition "${name}" failed.`);
          } else if ('passed' in cond || 'valid' in cond) {
            passed = Boolean(cond.passed ?? cond.valid);
            error = passed ? undefined : cond.error;
          }
        }
      } catch (err) {
        passed = false;
        error = `Exception evaluating precondition "${name}": ${err.message}`;
      }

      if (!passed) allPassed = false;
      results.push({ name, passed, error });
    }

    return { passed: allPassed, results };
  }

  /**
   * Verifies that all postconditions hold after action execution.
   * 
   * @param {any} action - Pre-execution action or input context
   * @param {any} result - Post-execution result
   * @param {Array<HoarePredicate|Function|z.ZodSchema|Object>} [conditions=[]]
   * @returns {{ passed: boolean, results: Array<{ name: string, passed: boolean, error?: string }> }}
   */
  static verifyPostconditions(action, result, conditions = []) {
    const results = [];
    let allPassed = true;
    const context = { input: action, context: action };

    for (let i = 0; i < conditions.length; i++) {
      const cond = conditions[i];
      let name = `Postcondition_${i + 1}`;
      let passed = false;
      let error = undefined;

      try {
        if (cond instanceof HoarePredicate) {
          name = cond.name;
          const evalRes = cond.evaluate(result, context);
          passed = Boolean(evalRes.valid);
          error = evalRes.error;
        } else if (typeof cond === 'function') {
          name = cond.name || name;
          // Support (result, action) relational predicate signature
          const res = cond(result, action);
          if (typeof res === 'boolean') {
            passed = res;
            if (!passed) error = `Postcondition "${name}" evaluated to false.`;
          } else if (res && typeof res === 'object') {
            name = res.name || name;
            passed = Boolean(res.passed ?? res.valid);
            error = passed ? undefined : (res.error || `Postcondition "${name}" failed.`);
          }
        } else if (cond && typeof cond.safeParse === 'function') {
          // Zod schema
          name = cond.description || name;
          const parsed = cond.safeParse(result);
          passed = parsed.success;
          if (!passed) {
            error = parsed.error.issues.map(iss => `${iss.path.join('.') || 'root'}: ${iss.message}`).join(', ');
          }
        } else if (cond && typeof cond === 'object') {
          name = cond.name || name;
          if (typeof cond.check === 'function') {
            const chk = cond.check(result, action);
            passed = typeof chk === 'boolean' ? chk : Boolean(chk?.valid ?? chk?.passed);
            error = passed ? undefined : (chk?.error || `Postcondition "${name}" failed.`);
          } else if ('passed' in cond || 'valid' in cond) {
            passed = Boolean(cond.passed ?? cond.valid);
            error = passed ? undefined : cond.error;
          }
        }
      } catch (err) {
        passed = false;
        error = `Exception evaluating postcondition "${name}": ${err.message}`;
      }

      if (!passed) allPassed = false;
      results.push({ name, passed, error });
    }

    return { passed: allPassed, results };
  }

  /**
   * Verifies state invariants.
   * 
   * @param {any} state - System state
   * @param {Array<HoarePredicate|Function|z.ZodSchema|Object>} [invariants=[]]
   * @returns {{ held: boolean, results: Array<{ name: string, held: boolean, error?: string }> }}
   */
  static verifyInvariants(state, invariants = []) {
    const results = [];
    let allHeld = true;

    for (let i = 0; i < invariants.length; i++) {
      const inv = invariants[i];
      let name = `Invariant_${i + 1}`;
      let held = false;
      let error = undefined;

      try {
        if (inv instanceof HoarePredicate) {
          name = inv.name;
          const evalRes = inv.evaluate(state);
          held = Boolean(evalRes.valid);
          error = evalRes.error;
        } else if (typeof inv === 'function') {
          name = inv.name || name;
          const res = inv(state);
          if (typeof res === 'boolean') {
            held = res;
            if (!held) error = `Invariant "${name}" evaluated to false.`;
          } else if (res && typeof res === 'object') {
            name = res.name || name;
            held = Boolean(res.held ?? res.valid ?? res.passed);
            error = held ? undefined : (res.error || `Invariant "${name}" violated.`);
          }
        } else if (inv && typeof inv.safeParse === 'function') {
          name = inv.description || name;
          const parsed = inv.safeParse(state);
          held = parsed.success;
          if (!held) {
            error = parsed.error.issues.map(iss => `${iss.path.join('.') || 'root'}: ${iss.message}`).join(', ');
          }
        } else if (inv && typeof inv === 'object') {
          name = inv.name || name;
          if (typeof inv.check === 'function') {
            const chk = inv.check(state);
            held = typeof chk === 'boolean' ? chk : Boolean(chk?.held ?? chk?.valid ?? chk?.passed);
            error = held ? undefined : (chk?.error || `Invariant "${name}" violated.`);
          } else if ('held' in inv || 'valid' in inv || 'passed' in inv) {
            held = Boolean(inv.held ?? inv.valid ?? inv.passed);
            error = held ? undefined : inv.error;
          }
        }
      } catch (err) {
        held = false;
        error = `Exception evaluating invariant "${name}": ${err.message}`;
      }

      if (!held) allHeld = false;
      results.push({ name, held, error });
    }

    return { held: allHeld, results };
  }

  /**
   * Verifies numeric bounds on target properties.
   * Leverages createNumericBoundPredicate for rigorous range enforcement.
   * 
   * @param {any} target - Target object or numeric scalar
   * @param {Array<Object>|Object} bounds - Bound specs: { field, min, max, target? }
   * @returns {{ allInBounds: boolean, results: Array<{ field: string, inBounds: boolean, value?: number, min?: number, max?: number, error?: string }> }}
   */
  static verifyBounds(target, bounds = []) {
    const boundList = Array.isArray(bounds) ? bounds : [bounds];
    const results = [];
    let allInBounds = true;

    for (let i = 0; i < boundList.length; i++) {
      const b = boundList[i];
      if (!b) continue;

      const field = b.field || 'value';
      const min = b.min ?? -Infinity;
      const max = b.max ?? Infinity;

      // Use invariants.js createNumericBoundPredicate
      const boundPredicate = createNumericBoundPredicate(`bound_${field}`, {
        field: b.field,
        min,
        max,
        finite: true,
      });

      const evalRes = boundPredicate.evaluate(target);
      const val = b.field ? getNestedValue(target, b.field) : target;
      const numVal = typeof val === 'number' ? val : null;
      const inBounds = evalRes.valid;

      if (!inBounds) allInBounds = false;

      results.push({
        field,
        inBounds,
        value: numVal,
        min: Number.isFinite(min) ? min : undefined,
        max: Number.isFinite(max) ? max : undefined,
        error: evalRes.error,
      });
    }

    return { allInBounds, results };
  }

  /**
   * Complete verification pipeline: runs preconditions, postconditions, invariants,
   * numeric bounds, and convergence checks.
   * 
   * Returns standardized VerificationResult structure.
   * 
   * @param {any} action - Action specification / parameters
   * @param {any} result - Output of action execution
   * @param {Object} [spec={}] - Verification specification
   * @returns {{
   *   verified: boolean,
   *   preconditions: Array<{ name: string, passed: boolean, error?: string }>,
   *   postconditions: Array<{ name: string, passed: boolean, error?: string }>,
   *   invariants: Array<{ name: string, held: boolean, error?: string }>,
   *   bounds: Array<{ field: string, inBounds: boolean, value?: number, min?: number, max?: number }>,
   *   convergence: { converging: boolean, rate: number|null, converged: boolean },
   *   timestamp: number,
   * }}
   */
  static fullVerification(action, result, spec = {}) {
    const parsedSpec = ProverSpecSchema.parse(spec);
    const timestamp = Date.now();

    // 1. Preconditions
    const preRes = ActionProver.verifyPreconditions(action, parsedSpec.preconditions);

    // 2. Postconditions
    const postRes = ActionProver.verifyPostconditions(action, result, parsedSpec.postconditions);

    // 3. State Invariants
    const stateTarget = parsedSpec.state ?? result ?? action;
    const invRes = ActionProver.verifyInvariants(stateTarget, parsedSpec.invariants);

    // 4. Numeric Bounds
    const boundsResults = [];
    let allBoundsOk = true;

    for (const b of parsedSpec.bounds) {
      let boundSubject = result;
      if (b.target === 'action') boundSubject = action;
      if (b.target === 'state') boundSubject = parsedSpec.state ?? result;

      const singleCheck = ActionProver.verifyBounds(boundSubject, [b]);
      if (!singleCheck.allInBounds) allBoundsOk = false;
      boundsResults.push(...singleCheck.results);
    }

    // 5. Convergence Checking
    let convergence = {
      converging: true,
      rate: null,
      converged: true,
    };

    if (parsedSpec.convergence) {
      const convSpec = parsedSpec.convergence;
      let sequence = convSpec.sequence;

      if (!sequence && convSpec.sequenceField) {
        sequence = getNestedValue(result, convSpec.sequenceField)
          ?? getNestedValue(action, convSpec.sequenceField);
      }

      if (Array.isArray(sequence) && sequence.length > 0) {
        const isConv = isConverging(sequence, convSpec.tolerance);
        const hasConv = hasConverged(sequence, convSpec.windowSize, convSpec.tolerance);

        convergence = {
          converging: isConv.converging,
          rate: isConv.rate,
          converged: hasConv.converged,
        };
      } else if (convSpec.requireConvergence) {
        convergence = {
          converging: false,
          rate: null,
          converged: false,
        };
      }
    }

    // 6. Overall Verification Decision
    let verified = preRes.passed && postRes.passed && invRes.held && allBoundsOk;

    if (parsedSpec.convergence?.requireConvergence) {
      verified = verified && convergence.converging && convergence.converged;
    }

    const verificationResult = {
      verified,
      preconditions: preRes.results,
      postconditions: postRes.results,
      invariants: invRes.results,
      bounds: boundsResults.map(b => ({
        field: b.field,
        inBounds: b.inBounds,
        value: b.value ?? null,
        min: b.min,
        max: b.max,
      })),
      convergence,
      timestamp,
    };

    // Strict validation against schema
    return VerificationResultSchema.parse(verificationResult);
  }

  /**
   * Instance method: verify preconditions using instance defaults or overrides.
   */
  verifyPreconditions(action, conditions = this.defaultSpec.preconditions) {
    return ActionProver.verifyPreconditions(action, conditions);
  }

  /**
   * Instance method: verify postconditions using instance defaults or overrides.
   */
  verifyPostconditions(action, result, conditions = this.defaultSpec.postconditions) {
    return ActionProver.verifyPostconditions(action, result, conditions);
  }

  /**
   * Instance method: verify state invariants using instance defaults or overrides.
   */
  verifyInvariants(state = this.defaultSpec.state, invariants = this.defaultSpec.invariants) {
    return ActionProver.verifyInvariants(state, invariants);
  }

  /**
   * Instance method: verify numeric bounds using instance defaults or overrides.
   */
  verifyBounds(value, bounds = this.defaultSpec.bounds) {
    return ActionProver.verifyBounds(value, bounds);
  }

  /**
   * Instance method: perform full verification pipeline.
   */
  fullVerification(action, result, spec = {}) {
    const merged = {
      ...this.defaultSpec,
      ...spec,
      preconditions: spec.preconditions ?? this.defaultSpec.preconditions,
      postconditions: spec.postconditions ?? this.defaultSpec.postconditions,
      invariants: spec.invariants ?? this.defaultSpec.invariants,
      bounds: spec.bounds ?? this.defaultSpec.bounds,
      convergence: spec.convergence ?? this.defaultSpec.convergence,
    };
    return ActionProver.fullVerification(action, result, merged);
  }

  /**
   * End-to-end action execution with formal HoareTriple verification and full post-checks.
   * 
   * @param {Object} executionSpec
   * @param {any} executionSpec.action - Action input payload
   * @param {Function} executionSpec.command - Executable async (input, context) => result
   * @param {Object} [executionSpec.spec={}] - Prover specification
   * @returns {Promise<Object>} VerificationResult & execution telemetry
   */
  async executeAndVerify({ action, command, spec = {} }) {
    const mergedSpec = { ...this.defaultSpec, ...spec };
    const startTime = Date.now();

    // 1. Hoare Triple execution wrapping preconditions, command, and postconditions
    const triple = new HoareTriple({
      name: mergedSpec.name || 'ActionProverExecution',
      command,
      preconditions: mergedSpec.preconditions,
      postconditions: mergedSpec.postconditions,
      timeoutMs: mergedSpec.timeoutMs || 5000,
    });

    const tripleResult = await triple.verify({ input: action, context: mergedSpec.state });

    const durationMs = Date.now() - startTime;
    const result = tripleResult.result;

    // 2. Run full verification pipeline on outcome
    const fullResult = this.fullVerification(action, result, mergedSpec);

    // Merge HoareTriple phase failure if any
    if (!tripleResult.verified) {
      fullResult.verified = false;
    }

    return {
      ...fullResult,
      executionTimeMs: durationMs,
      triplePhase: tripleResult.phase,
      tripleError: tripleResult.error,
      result,
    };
  }
}

// Default export
export default ActionProver;
