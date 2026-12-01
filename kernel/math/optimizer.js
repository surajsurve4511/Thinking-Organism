/**
 * Thinking Organism 2.0 — Mathematical Substrate: Mathematical Optimizer
 * 
 * Formal Optimization & Resource Arbitration Substrate:
 * Extends Bayesian Bandits, POMDP Active Inference, and Pareto Multi-Objective Optimization
 * with strategy selection, continuous fractional resource allocation, Kelly criterion
 * position sizing, exploration-exploitation tracking, and epistemic value of information.
 * 
 * Neuroscience & Cognitive Architecture Metaphor:
 * Modeled after the prefrontal-basal ganglia-thalamocortical loops (Frank et al., 2004; Haber, 2003;
 * Miller & Cohen, 2001) and the active inference framework of the Bayesian brain (Friston, 2010).
 * - Dorsolateral & Anterior Prefrontal Cortex (dlPFC / aPFC):
 *   Orchestrates high-level strategy selection, Pareto trade-off optimization, and goal arbitration.
 * - Ventral Striatum & Locus Coeruleus (VTA / LC):
 *   Regulates the exploration-exploitation dilemma via tonic noradrenaline, tracking cumulative
 *   regret and adapting dynamic exploration rates (Aston-Jones & Cohen, 2005; Daw et al., 2006).
 * - Orbitofrontal Cortex (OFC) & Ventromedial PFC (vmPFC):
 *   Computes marginal utility densities, fractional knapsack budgeting, and Kelly-optimal
 *   resource sizing across competing behavioral actions.
 * - Thalamocortical Recurrent Loop (Active Inference & Epistemic Foraging):
 *   Evaluates Partially Observable Markov Decision Processes (POMDPs) for sequential multi-step
 *   planning, quantifying expected Shannon information gain and the economic value of information (VOI).
 * 
 * Research Basis:
 * - Multi-Armed Bandits & Posterior Sampling:
 *   Thompson, W. R. (1933). On the likelihood that one unknown probability exceeds another. Biometrika.
 *   Agrawal, S., & Goyal, N. (2012). Analysis of Thompson sampling for the multi-armed bandit problem. COLT.
 *   Kaufmann, E., Cappé, O., & Garivier, A. (2012). On Bayesian upper confidence bounds for bandit problems. AISTATS.
 * - Exploration Bounds & Regret Minimization:
 *   Lai, T. L., & Robbins, H. (1985). Asymptotically efficient adaptive allocation rules. Adv. Appl. Math.
 *   Auer, P., Cesa-Bianchi, N., & Fischer, P. (2002). Finite-time analysis of the multiarmed bandit problem. Machine Learning.
 *   Sutton, R. S., & Barto, A. G. (2018). Reinforcement Learning: An Introduction. MIT Press.
 * - Resource Allocation & Fractional Knapsack:
 *   Dantzig, G. B. (1957). Discrete-variable extremum problems. Operations Research.
 *   Martello, S., & Toth, P. (1990). Knapsack Problems: Algorithms and Computer Implementations. Wiley.
 * - Capital Growth & Position Sizing:
 *   Kelly, J. L. (1956). A new interpretation of information rate. Bell System Technical Journal.
 *   MacLean, L. C., Thorp, E. O., & Ziemba, W. T. (2011). The Kelly Capital Growth Investment Criterion. World Scientific.
 * - Multi-Objective Optimization & Pareto Analysis:
 *   Pareto, V. (1896). Cours d'économie politique. Rouge.
 *   Deb, K., Pratap, A., Agarwal, S., & Meyarivan, T. (2002). A fast and elitist multiobjective genetic algorithm: NSGA-II. IEEE TEC.
 *   Miettinen, K. (1999). Nonlinear Multiobjective Optimization. Springer.
 *   Branke, J., Deb, K., Dierolf, H., & Osswald, M. (2004). Finding knees in multi-objective optimization. PPSN.
 * - Sequential Decisions, Active Inference & Value of Information:
 *   Howard, R. A. (1966). Information value theory. IEEE Trans. Syst. Sci. Cybern.
 *   Lindley, D. V. (1956). On a measure of the information provided by an experiment. Ann. Math. Statist.
 *   Friston, K., Rigoli, F., Ognibene, D., Mathys, C., Fitzgerald, T., & Pezzulo, G. (2015). Active inference and epistemic value. Cogn. Neurosci.
 *   Kaelbling, L. P., Littman, M. L., & Cassandra, A. R. (1998). Planning and acting in partially observable stochastic domains. Artif. Intell.
 */

import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';
import {
  BayesianBandit,
  computeParetoFrontier,
  scalarizeMultiObjective,
  sampleBeta,
  betaQuantile,
} from './bandit.js';
import {
  BeliefState,
  BellmanValueEstimator,
} from './pomdp.js';

const log = createLogger('MATH:OPTIMIZER');

// ---------------------------------------------------------------------------
// 1. Zod Schemas for Mathematical Optimization
// ---------------------------------------------------------------------------

export const ProbabilitySchema = z.number().finite().min(0).max(1);

export const StrategyConfigSchema = z.object({
  priorAlpha: z.number().positive().default(1.0),
  priorBeta: z.number().positive().default(1.0),
  cost: z.number().finite().nonnegative().default(0),
  metadata: z.record(z.string(), z.any()).optional().default({}),
}).passthrough();

export const StrategyOptimizerConfigSchema = z.object({
  name: z.string().default('StrategyOptimizer'),
  selectionMethod: z.enum(['thompson', 'bayes_ucb', 'epsilon_greedy', 'softmax']).default('thompson'),
  epsilon: z.number().min(0).max(1).default(0.1),
  temperature: z.number().positive().default(1.0),
  ucbQuantile: z.number().min(0).max(1).default(0.95),
  defaultAlpha: z.number().positive().default(1.0),
  defaultBeta: z.number().positive().default(1.0),
}).passthrough();

export const ResourceActionSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  cost: z.number().finite().positive(),
  utility: z.number().finite().optional(),
  expectedUtility: z.number().finite().optional(),
  benefitIfSuccess: z.number().finite().nonnegative().optional(),
  lossIfFailure: z.number().finite().nonnegative().optional(),
  probability: z.number().finite().min(0).max(1).optional(),
  payoutOdds: z.number().finite().positive().optional(),
  minAllocation: z.number().finite().nonnegative().default(0),
  maxAllocation: z.number().finite().positive().optional(),
  dependencies: z.array(z.string()).optional().default([]),
}).passthrough();

export const ResourceAllocationConstraintsSchema = z.object({
  method: z.enum(['fractional_knapsack', 'utility_cost_ratio', 'kelly', 'proportional', 'hybrid']).default('fractional_knapsack'),
  reserveBudget: z.number().finite().nonnegative().default(0),
  minAllocationDefault: z.number().finite().nonnegative().default(0),
  integerOnly: z.boolean().default(false),
  allowPartialDependencies: z.boolean().default(false),
  kellyScale: z.number().positive().max(1.0).default(0.5),
}).passthrough();

export const ExplorationRecordSchema = z.object({
  actionId: z.string().min(1),
  isExploration: z.boolean(),
  timestamp: z.number().default(() => Date.now()),
  reward: z.number().finite().min(0).max(1).optional(),
}).passthrough();

export const CandidateMetricsSchema = z.record(z.string(), z.number().finite());

export const MultiObjectiveOptionsSchema = z.object({
  objectives: z.record(z.string(), z.enum(['max', 'min'])).optional(),
  weights: z.record(z.string(), z.number().finite().nonnegative()).optional(),
  idealBounds: z.record(
    z.string(),
    z.object({
      min: z.number().finite(),
      max: z.number().finite(),
      direction: z.enum(['max', 'min']).optional(),
    })
  ).optional(),
  method: z.enum(['weighted_sum', 'chebyshev']).default('weighted_sum'),
  rho: z.number().finite().positive().default(0.01),
}).passthrough();

export const SequentialDecisionConfigSchema = z.object({
  states: z.array(z.string()).min(1),
  actions: z.array(z.string()).min(1),
  observations: z.array(z.string()).min(1),
  transitionMatrix: z.union([z.function(), z.record(z.string(), z.any())]),
  observationModel: z.union([z.function(), z.record(z.string(), z.any())]),
  rewardModel: z.union([z.function(), z.record(z.string(), z.any())]).optional(),
  discount: z.number().min(0).max(1).default(0.95),
}).passthrough();

// ---------------------------------------------------------------------------
// 2. Mathematical Utilities & Numerical Guards
// ---------------------------------------------------------------------------

/**
 * Clamp a real number to [min, max] with strict NaN guarding.
 * 
 * @param {number} val - Input value
 * @param {number} min - Lower bound
 * @param {number} max - Upper bound
 * @returns {number} Clamped value
 */
export function clamp(val, min = 0, max = 1) {
  if (typeof val !== 'number' || Number.isNaN(val)) return min;
  return Math.max(min, Math.min(max, val));
}

/**
 * Compute the Kelly fraction:
 * f* = (p * b - q) / b
 * where b is payout odds (net profit / stake), p is probability of win, q = 1 - p.
 * 
 * @param {number} probability - Win probability p in [0, 1]
 * @param {number} payoutOdds - Net payoff ratio b > 0
 * @returns {number} Optimal fraction f* clamped to [0, 1]
 */
export function calculateKellyFraction(probability, payoutOdds) {
  const p = clamp(probability, 0, 1);
  const b = Math.max(1e-12, Number(payoutOdds) || 1.0);
  const q = 1.0 - p;
  const edge = p * b - q;

  if (edge <= 0) {
    return 0.0;
  }

  const fraction = edge / b;
  return clamp(fraction, 0, 1);
}

/**
 * Theoretical optimal exploration rate for multi-armed bandit regret minimization.
 * Derived from Lai & Robbins (1985) and Auer, Cesa-Bianchi, & Fischer (2002):
 * epsilon*(t, K) = min(1.0, sqrt((K * ln(t + 1)) / (t + 1)))
 * 
 * @param {number} totalActions - Total steps / trials completed t >= 0
 * @param {number} numOptions - Number of available arms / choices K >= 1
 * @returns {number} Optimal exploration rate in [0, 1]
 */
export function calculateTheoreticalOptimalExplorationRate(totalActions, numOptions) {
  const K = Math.max(1, Math.floor(Number(numOptions) || 1));
  const t = Math.max(0, Math.floor(Number(totalActions) || 0));

  if (K <= 1) return 0.0;
  if (t < K) return 1.0; // Must initialize each arm at least once

  const eps = Math.sqrt((K * Math.log(t + 1)) / (t + 1));
  return clamp(eps, 0.0, 1.0);
}

/**
 * Computes Pearson correlation coefficient between two numeric vectors.
 * Returns 0 if either vector has zero variance.
 * 
 * @param {number[]} x - First vector
 * @param {number[]} y - Second vector
 * @returns {number} Pearson r in [-1, 1]
 */
export function pearsonCorrelation(x, y) {
  if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length || x.length < 2) {
    return 0.0;
  }

  const n = x.length;
  let sumX = 0, sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += x[i];
    sumY += y[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let num = 0, denX = 0, denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }

  const den = Math.sqrt(denX * denY);
  if (den < 1e-15) return 0.0;
  return clamp(num / den, -1.0, 1.0);
}

// ---------------------------------------------------------------------------
// 3. ExplorationTracker Class
// ---------------------------------------------------------------------------

/**
 * Tracks and analyzes the balance between exploration and exploitation in decision-making.
 * Implements cumulative regret tracking, sliding-window empirical exploration rates,
 * and theoretical asymptotic regret bounds (Lai & Robbins, 1985; Auer et al., 2002).
 */
export class ExplorationTracker {
  /**
   * @param {Object} [config={}]
   * @param {number} [config.maxHistorySize=1000] - Maximum history items retained
   */
  constructor(config = {}) {
    this.maxHistorySize = Math.max(50, Number(config.maxHistorySize) || 1000);

    /** @type {Array<{ actionId: string, isExploration: boolean, timestamp: number, reward?: number }>} */
    this.history = [];
    this.totalCount = 0;
    this.exploreCount = 0;
    this.exploitCount = 0;

    /** @type {Map<string, { total: number, explore: number, exploit: number }>} */
    this.actionStats = new Map();

    /** @type {number} Cumulative regret R_T = sum_t (r*_t - r_t) */
    this.cumulativeRegret = 0.0;

    /** @type {Array<{ step: number, instantaneousRegret: number, cumulativeRegret: number }>} */
    this.regretHistory = [];
  }

  /**
   * Record an action as exploration or exploitation.
   * 
   * @param {string} actionId - Identifier of the selected action or strategy
   * @param {boolean} isExploration - True if action was exploratory; false if greedy exploitation
   * @param {Object} [metadata={}] - Optional metadata (e.g. reward observed)
   * @returns {{ totalCount: number, exploreCount: number, exploitCount: number }}
   */
  record(actionId, isExploration, metadata = {}) {
    if (!actionId || typeof actionId !== 'string') {
      throw new TypeError(`actionId must be a non-empty string, received ${actionId}`);
    }

    const isExploreBool = Boolean(isExploration);
    this.totalCount += 1;
    if (isExploreBool) {
      this.exploreCount += 1;
    } else {
      this.exploitCount += 1;
    }

    let stats = this.actionStats.get(actionId);
    if (!stats) {
      stats = { total: 0, explore: 0, exploit: 0 };
      this.actionStats.set(actionId, stats);
    }
    stats.total += 1;
    if (isExploreBool) {
      stats.explore += 1;
    } else {
      stats.exploit += 1;
    }

    const entry = {
      actionId,
      isExploration: isExploreBool,
      timestamp: Number(metadata.timestamp) || Date.now(),
      reward: typeof metadata.reward === 'number' ? clamp(metadata.reward, 0, 1) : undefined,
    };

    this.history.push(entry);
    if (this.history.length > this.maxHistorySize) {
      this.history.shift();
    }

    return {
      totalCount: this.totalCount,
      exploreCount: this.exploreCount,
      exploitCount: this.exploitCount,
    };
  }

  /**
   * Compute current exploration rate, either across total lifetime or within a sliding window.
   * 
   * @param {number} [windowSize] - Optional number of recent steps to compute rate over
   * @returns {number} Exploration rate in [0, 1]
   */
  getExplorationRate(windowSize) {
    if (typeof windowSize === 'number' && windowSize > 0) {
      const windowItems = this.history.slice(-windowSize);
      if (windowItems.length === 0) return 0.0;
      let expCount = 0;
      for (const item of windowItems) {
        if (item.isExploration) expCount++;
      }
      return clamp(expCount / windowItems.length, 0, 1);
    }

    if (this.totalCount === 0) return 0.0;
    return clamp(this.exploreCount / this.totalCount, 0, 1);
  }

  /**
   * Theoretical optimal exploration rate based on finite-time bandit theory.
   * Cites Lai & Robbins (1985) and Auer et al. (2002).
   * 
   * @param {number} totalActions - Total trials t
   * @param {number} numOptions - Number of available options K
   * @returns {number} Rate in [0, 1]
   */
  getOptimalExplorationRate(totalActions, numOptions) {
    return calculateTheoreticalOptimalExplorationRate(totalActions, numOptions);
  }

  /**
   * Evaluates whether an exploratory action should be executed under an epsilon-greedy policy.
   * If epsilon is omitted, uses the adaptive theoretical optimal rate.
   * 
   * @param {number} [epsilon] - Fixed or override exploration probability
   * @param {number} [numOptions] - Optional number of options for adaptive rate
   * @returns {boolean} True if exploration should be performed
   */
  shouldExplore(epsilon, numOptions) {
    let effectiveEps;
    if (typeof epsilon === 'number' && Number.isFinite(epsilon)) {
      effectiveEps = clamp(epsilon, 0, 1);
    } else {
      const K = numOptions || this.actionStats.size || 2;
      effectiveEps = this.getOptimalExplorationRate(this.totalCount + 1, K);
    }

    return Math.random() < effectiveEps;
  }

  /**
   * Compute and accumulate instantaneous regret:
   * r_t = max(0, optimalReward - actualReward)
   * 
   * @param {number} optimalReward - Reward of the optimal arm in hindsight or best known mean
   * @param {number} actualReward - Reward obtained by the chosen action
   * @returns {number} Instantaneous regret r_t >= 0
   */
  getRegret(optimalReward, actualReward) {
    const opt = Number(optimalReward) || 0;
    const act = Number(actualReward) || 0;
    const instantaneous = Math.max(0.0, opt - act);

    this.cumulativeRegret += instantaneous;
    this.regretHistory.push({
      step: this.totalCount,
      instantaneousRegret: instantaneous,
      cumulativeRegret: this.cumulativeRegret,
    });

    if (this.regretHistory.length > this.maxHistorySize) {
      this.regretHistory.shift();
    }

    return instantaneous;
  }

  /**
   * Retrieve cumulative regret statistics.
   * 
   * @returns {{ cumulativeRegret: number, totalSteps: number, averageRegret: number, recentRegret: Array<Object> }}
   */
  getCumulativeRegret() {
    const totalSteps = this.regretHistory.length;
    const averageRegret = totalSteps > 0 ? this.cumulativeRegret / totalSteps : 0.0;

    return {
      cumulativeRegret: this.cumulativeRegret,
      totalSteps,
      averageRegret,
      recentRegret: this.regretHistory.slice(-20),
    };
  }

  /**
   * Reset tracking state.
   */
  reset() {
    this.history = [];
    this.totalCount = 0;
    this.exploreCount = 0;
    this.exploitCount = 0;
    this.actionStats.clear();
    this.cumulativeRegret = 0.0;
    this.regretHistory = [];
  }
}

// ---------------------------------------------------------------------------
// 4. StrategyOptimizer Class
// ---------------------------------------------------------------------------

/**
 * Selects and optimizes candidate execution strategies using Bayesian Multi-Armed Bandits,
 * Thompson Sampling, Bayes-UCB, and adaptive epsilon-greedy exploration.
 * Interoperates with BayesianBandit from bandit.js.
 */
export class StrategyOptimizer {
  /**
   * @param {Object} [config={}]
   * @param {string} [config.name='StrategyOptimizer']
   * @param {'thompson'|'bayes_ucb'|'epsilon_greedy'|'softmax'} [config.selectionMethod='thompson']
   * @param {number} [config.epsilon=0.1]
   * @param {number} [config.temperature=1.0]
   * @param {number} [config.ucbQuantile=0.95]
   * @param {number} [config.defaultAlpha=1.0]
   * @param {number} [config.defaultBeta=1.0]
   */
  constructor(config = {}) {
    const parsed = StrategyOptimizerConfigSchema.parse(config);
    this.config = parsed;

    /** @type {BayesianBandit} */
    this.bandit = new BayesianBandit({
      name: parsed.name,
      defaultAlpha: parsed.defaultAlpha,
      defaultBeta: parsed.defaultBeta,
    });

    /** @type {ExplorationTracker} */
    this.explorationTracker = new ExplorationTracker();

    /** @type {Map<string, Object>} Strategy registry */
    this.strategies = new Map();
  }

  /**
   * Register a new candidate strategy option.
   * 
   * @param {string} name - Strategy identifier
   * @param {Object} [config={}] - Strategy configuration
   * @param {number} [config.priorAlpha=1.0]
   * @param {number} [config.priorBeta=1.0]
   * @param {number} [config.cost=0]
   * @param {Object} [config.metadata={}]
   * @returns {Object} Strategy registration record
   */
  addStrategy(name, config = {}) {
    if (!name || typeof name !== 'string') {
      throw new TypeError(`Strategy name must be a non-empty string, received ${name}`);
    }

    const validated = StrategyConfigSchema.parse(config);

    this.bandit.addArm(name, {
      priorAlpha: validated.priorAlpha,
      priorBeta: validated.priorBeta,
      metadata: validated.metadata,
    });

    const strategyRecord = {
      name,
      cost: validated.cost,
      priorAlpha: validated.priorAlpha,
      priorBeta: validated.priorBeta,
      metadata: validated.metadata,
      registeredAt: Date.now(),
    };

    this.strategies.set(name, strategyRecord);
    log.info(`[${this.config.name}] Registered strategy "${name}"`);
    return strategyRecord;
  }

  /**
   * Select best strategy using configured or context-specified selection method.
   * Tracks whether the decision is an exploration or exploitation step.
   * 
   * @param {Object} [context={}] - Dynamic runtime context (budget, temperature, method override)
   * @returns {{
   *   strategy: string,
   *   method: string,
   *   score: number,
   *   isExploration: boolean,
   *   expectedReward: number,
   *   confidenceInterval: [number, number],
   *   pulls: number,
   *   context: Object
   * }}
   */
  selectStrategy(context = {}) {
    if (this.strategies.size === 0) {
      throw new Error(`[${this.config.name}] Cannot select strategy: No strategies registered.`);
    }

    const method = context.method || this.config.selectionMethod;

    // Identify current empirical greedy strategy (highest posterior mean)
    let greedyStrategy = null;
    let maxMean = -Infinity;
    for (const [sName] of this.strategies.entries()) {
      const arm = this.bandit.arms.get(sName);
      if (arm) {
        const mean = arm.alpha / (arm.alpha + arm.beta);
        if (mean > maxMean) {
          maxMean = mean;
          greedyStrategy = sName;
        }
      }
    }

    let selectedName = null;
    let score = 0;
    let isExploreExplicit = false;

    if (method === 'bayes_ucb') {
      const quantile = typeof context.ucbQuantile === 'number' ? context.ucbQuantile : this.config.ucbQuantile;
      const res = this.bandit.selectBayesUCB(quantile);
      selectedName = res.armId;
      score = res.score;
    } else if (method === 'epsilon_greedy') {
      const eps = typeof context.epsilon === 'number' ? context.epsilon : this.config.epsilon;
      const shouldExplore = this.explorationTracker.shouldExplore(eps, this.strategies.size);

      if (shouldExplore) {
        isExploreExplicit = true;
        const keys = Array.from(this.strategies.keys());
        selectedName = keys[Math.floor(Math.random() * keys.length)];
        const arm = this.bandit.arms.get(selectedName);
        score = arm ? arm.alpha / (arm.alpha + arm.beta) : 0.5;
      } else {
        selectedName = greedyStrategy || Array.from(this.strategies.keys())[0];
        score = maxMean;
      }
    } else if (method === 'softmax') {
      // Boltzmann exploration: P(i) = exp(mean_i / tau) / sum_j exp(mean_j / tau)
      const tau = Math.max(1e-4, Number(context.temperature || this.config.temperature));
      const strategyList = Array.from(this.strategies.keys());
      const means = strategyList.map(name => {
        const arm = this.bandit.arms.get(name);
        return arm ? arm.alpha / (arm.alpha + arm.beta) : 0.5;
      });

      // Numerically stable softmax: subtract max logit
      const maxLogit = Math.max(...means) / tau;
      const expValues = means.map(m => Math.exp((m / tau) - maxLogit));
      const sumExp = expValues.reduce((acc, v) => acc + v, 0);
      const probabilities = expValues.map(v => v / sumExp);

      // Categorical sampling
      const rand = Math.random();
      let cumulative = 0.0;
      selectedName = strategyList[strategyList.length - 1];
      for (let i = 0; i < strategyList.length; i++) {
        cumulative += probabilities[i];
        if (rand <= cumulative) {
          selectedName = strategyList[i];
          score = means[i];
          break;
        }
      }
    } else {
      // Default: Thompson Sampling (Posterior Sampling)
      const res = this.bandit.selectThompson();
      selectedName = res.armId;
      score = res.sampledValue;
    }

    // Determine whether choice diverged from greedy empirical choice
    const isExploration = isExploreExplicit || (selectedName !== greedyStrategy);

    // Record decision in exploration tracker
    this.explorationTracker.record(selectedName, isExploration);

    const chosenArm = this.bandit.arms.get(selectedName);
    const alpha = chosenArm ? chosenArm.alpha : 1.0;
    const beta = chosenArm ? chosenArm.beta : 1.0;
    const expectedReward = alpha / (alpha + beta);

    const lowerBound = betaQuantile(alpha, beta, 0.025);
    const upperBound = betaQuantile(alpha, beta, 0.975);

    return {
      strategy: selectedName,
      method,
      score,
      isExploration,
      expectedReward,
      confidenceInterval: [lowerBound, upperBound],
      pulls: chosenArm ? chosenArm.pulls : 0,
      context,
    };
  }

  /**
   * Update strategy performance with observed outcome reward and telemetry.
   * 
   * @param {string} strategyName - Strategy identifier
   * @param {number} reward - Real-valued reward normalized to [0, 1]
   * @param {Object} [telemetry={}] - Accompanying execution metrics (latency, cost)
   * @returns {Object} Updated posterior arm details and regret
   */
  recordOutcome(strategyName, reward, telemetry = {}) {
    if (!this.strategies.has(strategyName)) {
      this.addStrategy(strategyName);
    }

    const clampedReward = clamp(reward, 0, 1);

    // Compute regret relative to current highest posterior mean
    let bestMean = 0.0;
    for (const arm of this.bandit.arms.values()) {
      const mean = arm.alpha / (arm.alpha + arm.beta);
      if (mean > bestMean) bestMean = mean;
    }

    const instantaneousRegret = this.explorationTracker.getRegret(bestMean, clampedReward);

    const updateResult = this.bandit.update(strategyName, clampedReward, telemetry);

    return {
      ...updateResult,
      instantaneousRegret,
      cumulativeRegret: this.explorationTracker.cumulativeRegret,
    };
  }

  /**
   * Get current best recommendation based on maximum posterior expected reward
   * and 95% Bayesian credible interval.
   * 
   * @returns {{
   *   recommendedStrategy: string,
   *   expectedReward: number,
   *   confidenceInterval: [number, number],
   *   credibleIntervalWidth: number,
   *   confidence: number,
   *   pulls: number,
   *   allStrategies: Array<Object>
   * }}
   */
  getRecommendation() {
    if (this.strategies.size === 0) {
      throw new Error(`[${this.config.name}] No strategies registered.`);
    }

    const summaries = [];
    let bestStrategy = null;
    let maxMean = -Infinity;

    for (const [name, strategy] of this.strategies.entries()) {
      const arm = this.bandit.arms.get(name);
      const alpha = arm ? arm.alpha : strategy.priorAlpha;
      const beta = arm ? arm.beta : strategy.priorBeta;
      const pulls = arm ? arm.pulls : 0;
      const mean = alpha / (alpha + beta);
      const variance = (alpha * beta) / (Math.pow(alpha + beta, 2) * (alpha + beta + 1));

      const lower = betaQuantile(alpha, beta, 0.025);
      const upper = betaQuantile(alpha, beta, 0.975);
      const width = upper - lower;
      const confidence = clamp(1.0 - width, 0, 1);

      const item = {
        name,
        expectedReward: mean,
        variance,
        confidenceInterval: [lower, upper],
        credibleIntervalWidth: width,
        confidence,
        pulls,
        totalReward: arm ? arm.totalReward : 0,
        avgLatencyMs: arm ? (arm.telemetry.avgLatencyMs || 0) : 0,
        totalCost: arm ? (arm.telemetry.totalCost || 0) : 0,
      };

      summaries.push(item);

      if (mean > maxMean) {
        maxMean = mean;
        bestStrategy = item;
      }
    }

    // Sort strategies descending by expected reward
    summaries.sort((a, b) => b.expectedReward - a.expectedReward);

    return {
      recommendedStrategy: bestStrategy.name,
      expectedReward: bestStrategy.expectedReward,
      confidenceInterval: bestStrategy.confidenceInterval,
      credibleIntervalWidth: bestStrategy.credibleIntervalWidth,
      confidence: bestStrategy.confidence,
      pulls: bestStrategy.pulls,
      allStrategies: summaries,
    };
  }

  /**
   * Compute comprehensive exploration vs exploitation statistics.
   * 
   * @returns {{
   *   totalPulls: number,
   *   exploreCount: number,
   *   exploitCount: number,
   *   explorationRate: number,
   *   windowedExplorationRate: number,
   *   theoreticalOptimalRate: number,
   *   cumulativeRegret: number,
   *   averageRegret: number,
   *   strategyEntropyBits: number,
   *   normalizedEntropy: number,
   *   strategyDistribution: Record<string, number>
   * }}
   */
  getExplorationStats() {
    const totalPulls = this.bandit.totalPulls;
    const K = this.strategies.size || 1;

    // Pull distribution across strategies
    const strategyDistribution = {};
    let entropy = 0.0;

    for (const [name] of this.strategies.entries()) {
      const arm = this.bandit.arms.get(name);
      const pulls = arm ? arm.pulls : 0;
      const p = totalPulls > 0 ? pulls / totalPulls : 1.0 / K;
      strategyDistribution[name] = p;

      if (p > 1e-12) {
        entropy -= p * Math.log2(p);
      }
    }

    const maxEntropy = K > 1 ? Math.log2(K) : 1.0;
    const normalizedEntropy = maxEntropy > 0 ? clamp(entropy / maxEntropy, 0, 1) : 0.0;

    return {
      totalPulls,
      exploreCount: this.explorationTracker.exploreCount,
      exploitCount: this.explorationTracker.exploitCount,
      explorationRate: this.explorationTracker.getExplorationRate(),
      windowedExplorationRate: this.explorationTracker.getExplorationRate(50),
      theoreticalOptimalRate: this.explorationTracker.getOptimalExplorationRate(totalPulls, K),
      cumulativeRegret: this.explorationTracker.cumulativeRegret,
      averageRegret: this.explorationTracker.totalCount > 0
        ? this.explorationTracker.cumulativeRegret / this.explorationTracker.totalCount
        : 0.0,
      strategyEntropyBits: Math.max(0.0, entropy),
      normalizedEntropy,
      strategyDistribution,
    };
  }
}

// ---------------------------------------------------------------------------
// 5. ResourceAllocator Class
// ---------------------------------------------------------------------------

/**
 * Continuous and fractional budget allocation across competing AI actions.
 * Integrates:
 * 1. Fractional Knapsack algorithm (Dantzig, 1957; Martello & Toth, 1990)
 * 2. Prerequisite dependency resolution (DAG topological order)
 * 3. Min/Max allocation constraints
 * 4. Kelly Criterion position sizing: edge * win_probability (Kelly, 1956)
 * 5. Utility-to-cost marginal efficiency densities
 */
export class ResourceAllocator {
  /**
   * Allocate limited budget across candidate actions.
   * 
   * @param {Array<Object>} actions - List of candidate actions with costs and utilities
   * @param {number} totalBudget - Total available budget B >= 0
   * @param {Object} [constraints={}] - Allocation constraints & options
   * @returns {{
   *   allocations: Record<string, number>,
   *   fractions: Record<string, number>,
   *   totalAllocated: number,
   *   unallocatedBudget: number,
   *   expectedTotalUtility: number,
   *   actionDetails: Array<Object>,
   *   method: string
   * }}
   */
  allocate(actions, totalBudget, constraints = {}) {
    if (!Array.isArray(actions) || actions.length === 0 || totalBudget <= 0) {
      return {
        allocations: {},
        fractions: {},
        totalAllocated: 0,
        unallocatedBudget: Math.max(0, Number(totalBudget) || 0),
        expectedTotalUtility: 0,
        actionDetails: [],
        method: constraints.method || 'fractional_knapsack',
      };
    }

    const opts = ResourceAllocationConstraintsSchema.parse(constraints);
    const rawBudget = Math.max(0, Number(totalBudget) || 0);
    const usableBudget = Math.max(0, rawBudget - opts.reserveBudget);

    // Step 1: Normalize & validate actions
    const validatedActions = actions.map(act => {
      const parsed = ResourceActionSchema.parse(act);
      const cost = Math.max(1e-9, parsed.cost);

      // Compute expected utility E[U]
      let utility = 0;
      if (typeof parsed.expectedUtility === 'number') {
        utility = parsed.expectedUtility;
      } else if (typeof parsed.benefitIfSuccess === 'number' && typeof parsed.probability === 'number') {
        const p = clamp(parsed.probability, 0, 1);
        const b = Math.max(0, parsed.benefitIfSuccess);
        const l = Math.max(0, parsed.lossIfFailure ?? 0);
        utility = (p * b) - ((1.0 - p) * l);
      } else if (typeof parsed.utility === 'number') {
        utility = parsed.utility;
      }

      const minAlloc = Math.max(0, parsed.minAllocation ?? opts.minAllocationDefault);
      const maxAlloc = Math.min(cost, Math.max(minAlloc, parsed.maxAllocation ?? cost));
      const efficiency = cost > 0 ? utility / cost : 0;

      // Kelly fraction calculation
      let kellyFraction = 0;
      if (typeof parsed.probability === 'number') {
        const p = clamp(parsed.probability, 0, 1);
        const odds = parsed.payoutOdds ?? (parsed.benefitIfSuccess ? parsed.benefitIfSuccess / cost : (efficiency > 0 ? efficiency : 1.0));
        kellyFraction = calculateKellyFraction(p, odds);
      } else if (efficiency > 0) {
        // Pseudo-Kelly from utility/cost edge: edge = efficiency
        kellyFraction = clamp(efficiency / (efficiency + 1.0), 0, 1);
      }

      return {
        id: parsed.id,
        name: parsed.name || parsed.id,
        cost,
        utility,
        minAlloc,
        maxAlloc,
        dependencies: parsed.dependencies || [],
        efficiency,
        kellyFraction,
      };
    });

    const actionMap = new Map(validatedActions.map(a => [a.id, a]));

    // Step 2: Dependency Validation
    // An action is eligible only if its dependencies exist and can be funded
    const isEligible = new Map();
    for (const a of validatedActions) {
      let depsOk = true;
      for (const depId of a.dependencies) {
        if (!actionMap.has(depId)) {
          depsOk = false;
          log.warn(`[ResourceAllocator] Action "${a.id}" depends on unknown action "${depId}"`);
          break;
        }
      }
      isEligible.set(a.id, depsOk);
    }

    // Step 3: Phase 1 — Allocate Minimum Budgets
    const allocations = new Map();
    for (const a of validatedActions) {
      allocations.set(a.id, 0.0);
    }

    let allocatedTotal = 0.0;
    const eligibleActions = validatedActions.filter(a => isEligible.get(a.id));

    // Calculate sum of minimum allocations
    let sumMin = 0.0;
    for (const a of eligibleActions) {
      sumMin += a.minAlloc;
    }

    if (sumMin > usableBudget) {
      // Deficit: Scale minimum allocations proportionally
      log.warn(`[ResourceAllocator] Sum of minimum allocations (${sumMin.toFixed(2)}) exceeds usable budget (${usableBudget.toFixed(2)}). Scaling minimums.`);
      const scale = sumMin > 0 ? usableBudget / sumMin : 0.0;
      for (const a of eligibleActions) {
        const scaledMin = a.minAlloc * scale;
        allocations.set(a.id, scaledMin);
        allocatedTotal += scaledMin;
      }
    } else {
      for (const a of eligibleActions) {
        allocations.set(a.id, a.minAlloc);
        allocatedTotal += a.minAlloc;
      }
    }

    let remainingBudget = Math.max(0.0, usableBudget - allocatedTotal);

    // Step 4: Phase 2 — Distribute Remaining Budget
    if (remainingBudget > 1e-9) {
      if (opts.method === 'kelly') {
        // Kelly criterion allocation: proportional to Kelly fraction
        let sumPositiveKelly = 0.0;
        const kellyEligible = [];

        for (const a of eligibleActions) {
          const current = allocations.get(a.id) || 0;
          const capacity = Math.max(0, a.maxAlloc - current);
          if (capacity > 1e-9 && a.kellyFraction > 0) {
            sumPositiveKelly += a.kellyFraction;
            kellyEligible.push(a);
          }
        }

        if (sumPositiveKelly > 0) {
          for (const a of kellyEligible) {
            const current = allocations.get(a.id) || 0;
            const capacity = Math.max(0, a.maxAlloc - current);
            // Sized by scaled Kelly fraction: target = kellyScale * f* * usableBudget
            const targetAdditional = (a.kellyFraction / sumPositiveKelly) * remainingBudget;
            const give = Math.min(capacity, targetAdditional);
            allocations.set(a.id, current + give);
            allocatedTotal += give;
          }
          remainingBudget = Math.max(0.0, usableBudget - allocatedTotal);
        }
      } else if (opts.method === 'utility_cost_ratio' || opts.method === 'proportional') {
        // Continuous water-filling proportional to utility/cost efficiency
        const active = eligibleActions.filter(a => {
          const current = allocations.get(a.id) || 0;
          return a.maxAlloc - current > 1e-9 && a.efficiency > 0;
        });

        let sumEff = active.reduce((acc, a) => acc + a.efficiency, 0);

        if (sumEff > 0) {
          let budgetToDistribute = remainingBudget;
          for (const a of active) {
            const current = allocations.get(a.id) || 0;
            const capacity = Math.max(0, a.maxAlloc - current);
            const share = (a.efficiency / sumEff) * budgetToDistribute;
            const give = Math.min(capacity, share);
            allocations.set(a.id, current + give);
            allocatedTotal += give;
          }
          remainingBudget = Math.max(0.0, usableBudget - allocatedTotal);
        }
      } else {
        // Default: 'fractional_knapsack' (greedy by utility/cost efficiency density)
        // Sort eligible actions descending by marginal efficiency
        const sorted = [...eligibleActions]
          .filter(a => a.efficiency > 0)
          .sort((a, b) => b.efficiency - a.efficiency);

        for (const a of sorted) {
          if (remainingBudget <= 1e-9) break;

          const current = allocations.get(a.id) || 0;
          const capacity = Math.max(0, a.maxAlloc - current);

          if (capacity > 1e-9) {
            const give = Math.min(remainingBudget, capacity);
            allocations.set(a.id, current + give);
            allocatedTotal += give;
            remainingBudget -= give;
          }
        }
      }
    }

    // Step 5: Optional Integer Rounding
    if (opts.integerOnly) {
      let integerSum = 0;
      for (const a of validatedActions) {
        const fl = Math.floor(allocations.get(a.id) || 0);
        allocations.set(a.id, fl);
        integerSum += fl;
      }
      let residualInteger = Math.floor(usableBudget) - integerSum;

      // Greedily distribute residual integer budget to highest efficiency action
      const sortedByEff = [...eligibleActions].sort((a, b) => b.efficiency - a.efficiency);
      for (const a of sortedByEff) {
        if (residualInteger <= 0) break;
        const current = allocations.get(a.id) || 0;
        const capacity = Math.floor(a.maxAlloc - current);
        if (capacity > 0) {
          const give = Math.min(residualInteger, capacity);
          allocations.set(a.id, current + give);
          residualInteger -= give;
          integerSum += give;
        }
      }
      allocatedTotal = integerSum;
    }

    // Step 6: Construct Telemetry & Output Maps
    const allocationResult = {};
    const fractionResult = {};
    const actionDetails = [];
    let expectedTotalUtility = 0.0;

    for (const a of validatedActions) {
      const allocated = allocations.get(a.id) || 0.0;
      const fraction = rawBudget > 0 ? allocated / rawBudget : 0.0;
      allocationResult[a.id] = allocated;
      fractionResult[a.id] = fraction;

      // Proportional utility yield: U_achieved = (allocated / cost) * utility
      const actionYield = a.cost > 0 ? (allocated / a.cost) * a.utility : 0.0;
      expectedTotalUtility += actionYield;

      actionDetails.push({
        id: a.id,
        name: a.name,
        allocated,
        fractionOfBudget: fraction,
        cost: a.cost,
        utility: a.utility,
        efficiencyRatio: a.efficiency,
        kellyFraction: a.kellyFraction,
        isFullyFunded: allocated >= a.cost - 1e-9,
        isPartiallyFunded: allocated > 0 && allocated < a.cost - 1e-9,
        satisfiedMinimum: allocated >= a.minAlloc - 1e-9,
        dependenciesMet: isEligible.get(a.id) ?? false,
      });
    }

    return {
      allocations: allocationResult,
      fractions: fractionResult,
      totalAllocated: allocatedTotal,
      unallocatedBudget: Math.max(0, rawBudget - allocatedTotal),
      expectedTotalUtility,
      actionDetails,
      method: opts.method,
    };
  }
}

// ---------------------------------------------------------------------------
// 6. MultiObjectiveOptimizer Class
// ---------------------------------------------------------------------------

/**
 * Multi-Objective Pareto Frontier and Scalarization Engine.
 * Wraps computeParetoFrontier and scalarizeMultiObjective from bandit.js.
 * Provides knee-point detection, marginal rates of substitution, and tradeoff analysis.
 */
export class MultiObjectiveOptimizer {
  /**
   * @param {Object} [options={}]
   * @param {Record<string, 'max'|'min'>} [options.objectives] - Optimization objectives and directions
   * @param {Record<string, number>} [options.weights] - Default objective weights
   * @param {Record<string, { min: number, max: number, direction?: 'max'|'min' }>} [options.idealBounds]
   * @param {'weighted_sum'|'chebyshev'} [options.method='weighted_sum']
   * @param {number} [options.rho=0.01] - Chebyshev regularization
   */
  constructor(options = {}) {
    const parsed = MultiObjectiveOptionsSchema.parse(options);
    this.objectives = parsed.objectives || {
      accuracy: 'max',
      cost: 'min',
      latency: 'min',
    };
    this.weights = parsed.weights || {
      accuracy: 0.5,
      cost: 0.25,
      latency: 0.25,
    };
    this.idealBounds = parsed.idealBounds || null;
    this.method = parsed.method || 'weighted_sum';
    this.rho = parsed.rho || 0.01;

    /** @type {Map<string, Object>} Candidate items */
    this.candidates = new Map();
  }

  /**
   * Register a new candidate option with multi-objective scores.
   * 
   * @param {string} name - Candidate identifier
   * @param {Record<string, number>} metrics - Metric values (e.g. { accuracy: 0.95, cost: 0.02, latency: 120 })
   * @returns {Object} Stored candidate
   */
  addCandidate(name, metrics) {
    if (!name || typeof name !== 'string') {
      throw new TypeError(`Candidate name must be a non-empty string, received ${name}`);
    }

    const validatedMetrics = CandidateMetricsSchema.parse(metrics || {});
    const candidate = {
      name,
      ...validatedMetrics,
    };

    this.candidates.set(name, candidate);
    return candidate;
  }

  /**
   * Compute empirical ideal bounds across all registered candidates for each metric.
   * 
   * @private
   * @returns {Record<string, { min: number, max: number, direction: 'max'|'min' }>}
   */
  _computeIdealBounds() {
    if (this.idealBounds) {
      return this.idealBounds;
    }

    const bounds = {};
    const candidateList = Array.from(this.candidates.values());

    for (const [key, direction] of Object.entries(this.objectives)) {
      let minVal = Infinity;
      let maxVal = -Infinity;

      for (const cand of candidateList) {
        const val = Number(cand[key]);
        if (Number.isFinite(val)) {
          if (val < minVal) minVal = val;
          if (val > maxVal) maxVal = val;
        }
      }

      if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
        minVal = 0.0;
        maxVal = 1.0;
      }

      // Guard against zero variance / range
      if (Math.abs(maxVal - minVal) < 1e-12) {
        minVal -= 1.0;
        maxVal += 1.0;
      }

      bounds[key] = {
        min: minVal,
        max: maxVal,
        direction,
      };
    }

    return bounds;
  }

  /**
   * Solve for the optimal candidate given optional weights and scalarization method.
   * 
   * @param {Record<string, number>} [weights] - Optional weight overrides
   * @param {'weighted_sum'|'chebyshev'} [method] - Scalarization function
   * @returns {{
   *   bestCandidate: Object,
   *   bestScore: number,
   *   rankedCandidates: Array<Object>,
   *   method: string,
   *   weights: Record<string, number>,
   *   idealBounds: Record<string, Object>
   * }}
   */
  optimize(weights, method) {
    if (this.candidates.size === 0) {
      throw new Error('Cannot optimize: No candidates registered.');
    }

    const effectiveWeights = weights || this.weights;
    const effectiveMethod = method || this.method;
    const effectiveBounds = this._computeIdealBounds();

    const ranked = [];
    let bestCandidate = null;
    let maxScore = -Infinity;

    for (const cand of this.candidates.values()) {
      const scalarResult = scalarizeMultiObjective(
        cand,
        effectiveWeights,
        effectiveBounds,
        { method: effectiveMethod, rho: this.rho }
      );

      const entry = {
        name: cand.name,
        score: scalarResult.score,
        normalizedValues: scalarResult.normalizedValues,
        rawMetrics: { ...cand },
      };

      ranked.push(entry);

      if (scalarResult.score > maxScore) {
        maxScore = scalarResult.score;
        bestCandidate = entry;
      }
    }

    ranked.sort((a, b) => b.score - a.score);

    return {
      bestCandidate,
      bestScore: maxScore,
      rankedCandidates: ranked,
      method: effectiveMethod,
      weights: effectiveWeights,
      idealBounds: effectiveBounds,
    };
  }

  /**
   * Compute non-dominated Pareto frontier candidates.
   * 
   * @returns {{
   *   frontier: Array<Object>,
   *   dominated: Array<Object>,
   *   allRanked: Array<Object>,
   *   frontierSize: number,
   *   dominatedSize: number
   * }}
   */
  getParetoFrontier() {
    const candidateList = Array.from(this.candidates.values());
    const result = computeParetoFrontier(candidateList, { objectives: this.objectives });

    return {
      frontier: result.frontier,
      dominated: result.dominated,
      allRanked: result.allRanked,
      frontierSize: result.frontier.length,
      dominatedSize: result.dominated.length,
    };
  }

  /**
   * Performs trade-off analysis along the Pareto frontier.
   * Computes:
   * 1. Marginal Rate of Substitution (MRS) between objective pairs
   * 2. Knee / Elbow point (compromise solution closest to Utopian ideal) (Branke et al., 2004)
   * 3. Pearson correlation matrix between objective pairs (conflict detection)
   * 
   * @returns {{
   *   frontierCandidates: Array<Object>,
   *   kneePoint: Object|null,
   *   pairwiseTradeoffs: Array<Object>,
   *   conflictMatrix: Record<string, Record<string, { correlation: number, relationship: string }>>
   * }}
   */
  getTradeoffAnalysis() {
    const { frontier } = this.getParetoFrontier();
    const candidateList = Array.from(this.candidates.values());
    const bounds = this._computeIdealBounds();

    if (frontier.length === 0) {
      return {
        frontierCandidates: [],
        kneePoint: null,
        pairwiseTradeoffs: [],
        conflictMatrix: {},
      };
    }

    // 1. Knee point detection (closest normalized Euclidean distance to Utopian point)
    let kneePoint = null;
    let minDistanceToUtopia = Infinity;

    for (const cand of frontier) {
      let distSq = 0.0;
      for (const [key, b] of Object.entries(bounds)) {
        const val = Number(cand[key]);
        if (Number.isFinite(val)) {
          // Normalized utility where 1 is best, 0 is worst
          const range = Math.max(1e-12, b.max - b.min);
          const u = b.direction === 'max'
            ? (val - b.min) / range
            : (b.max - val) / range;
          // Utopia is utility = 1.0
          distSq += Math.pow(1.0 - clamp(u, 0, 1), 2);
        }
      }
      const dist = Math.sqrt(distSq);
      if (dist < minDistanceToUtopia) {
        minDistanceToUtopia = dist;
        kneePoint = { ...cand, distanceToUtopia: dist };
      }
    }

    // 2. Pairwise Trade-off slopes along the frontier
    const pairwiseTradeoffs = [];
    const objKeys = Object.keys(this.objectives);

    for (let i = 0; i < frontier.length; i++) {
      for (let j = i + 1; j < frontier.length; j++) {
        const candA = frontier[i];
        const candB = frontier[j];

        for (let k1 = 0; k1 < objKeys.length; k1++) {
          for (let k2 = k1 + 1; k2 < objKeys.length; k2++) {
            const key1 = objKeys[k1];
            const key2 = objKeys[k2];

            const d1 = Number(candB[key1]) - Number(candA[key1]);
            const d2 = Number(candB[key2]) - Number(candA[key2]);

            if (Math.abs(d1) > 1e-9) {
              const mrs = d2 / d1;
              pairwiseTradeoffs.push({
                candidateA: candA.name,
                candidateB: candB.name,
                objectiveX: key1,
                objectiveY: key2,
                deltaX: d1,
                deltaY: d2,
                marginalRateOfSubstitution: mrs,
              });
            }
          }
        }
      }
    }

    // 3. Conflict Matrix across all candidates
    const conflictMatrix = {};
    for (const k1 of objKeys) {
      conflictMatrix[k1] = {};
      const vec1 = candidateList.map(c => Number(c[k1]) || 0);

      for (const k2 of objKeys) {
        const vec2 = candidateList.map(c => Number(c[k2]) || 0);
        const r = pearsonCorrelation(vec1, vec2);

        // Analyze conflict based on optimization directions
        const dir1 = this.objectives[k1];
        const dir2 = this.objectives[k2];

        // If both max or both min, positive r means aligned; negative r means conflicting
        // If one max and one min, positive r means conflicting (as one goes up, other worsens)
        let isConflicting;
        if (dir1 === dir2) {
          isConflicting = r < -0.2;
        } else {
          isConflicting = r > 0.2;
        }

        const relationship = isConflicting
          ? 'conflicting_tradeoff'
          : (Math.abs(r) < 0.2 ? 'orthogonal' : 'synergistic_aligned');

        conflictMatrix[k1][k2] = {
          correlation: r,
          relationship,
        };
      }
    }

    return {
      frontierCandidates: frontier,
      kneePoint,
      pairwiseTradeoffs,
      conflictMatrix,
    };
  }
}

// ---------------------------------------------------------------------------
// 7. SequentialDecisionOptimizer Class
// ---------------------------------------------------------------------------

/**
 * Sequential Decision & Active Inference Planning Engine.
 * Wraps BellmanValueEstimator and BeliefState from pomdp.js.
 * Implements finite-horizon Bellman policy trees, expected information gain,
 * and the economic Value of Information (VOI / EVSI) (Howard, 1966; Friston et al., 2015).
 */
export class SequentialDecisionOptimizer {
  /**
   * @param {Object} config
   * @param {string[]} config.states - Discrete states S
   * @param {string[]} config.actions - Discrete actions A
   * @param {string[]} config.observations - Discrete observation set Omega
   * @param {Function|Record<string, any>} config.transitionMatrix - T(s' | s, a)
   * @param {Function|Record<string, any>} config.observationModel - O(o | s', a)
   * @param {Function|Record<string, any>} [config.rewardModel] - R(s, a)
   * @param {number} [config.discount=0.95] - Temporal discount factor gamma
   */
  constructor(config) {
    const parsed = SequentialDecisionConfigSchema.parse(config);
    this.config = parsed;

    /** @type {BellmanValueEstimator} */
    this.estimator = new BellmanValueEstimator({
      states: parsed.states,
      actions: parsed.actions,
      observations: parsed.observations,
      transitionMatrix: parsed.transitionMatrix,
      observationModel: parsed.observationModel,
      rewardModel: parsed.rewardModel || (() => 0.0),
      discount: parsed.discount,
    });

    /** @type {BeliefState} */
    this.currentBelief = new BeliefState({ states: parsed.states });
  }

  /**
   * Formulates an optimal multi-step plan using finite-horizon Bellman value iteration.
   * 
   * @param {BeliefState|Record<string, number>} [currentBelief] - Initial belief state
   * @param {number} [horizon=2] - Lookahead horizon H >= 1
   * @param {Function|Record<string, any>} [rewardModel] - Optional temporary reward model override
   * @returns {{
   *   bestAction: string,
   *   expectedValue: number,
   *   actionValues: Record<string, number>,
   *   currentBelief: Record<string, number>,
   *   horizon: number,
   *   contingencyPlan: Array<Object>
   * }}
   */
  plan(currentBelief, horizon = 2, rewardModel) {
    let belief = this.currentBelief;

    if (currentBelief instanceof BeliefState) {
      belief = currentBelief;
    } else if (currentBelief && typeof currentBelief === 'object') {
      belief = new BeliefState({
        states: this.config.states,
        probabilities: currentBelief,
      });
    }

    if (rewardModel) {
      this.estimator.rewardModel = rewardModel;
      this.estimator.clearCache();
    }

    const depth = Math.max(1, Math.floor(horizon));
    const solveResult = this.estimator.solve(belief, depth);
    const bestAction = solveResult.bestAction;

    // Generate 1-step contingency branch tree
    const contingencyPlan = [];
    for (const o of this.config.observations) {
      const p_o = this.estimator.observationProbability(belief, bestAction, o);

      if (p_o > 1e-9) {
        const nextBelief = belief.bayesianUpdate(
          bestAction,
          o,
          this.estimator.transitionMatrix,
          this.estimator.observationModel
        );

        let nextAction = null;
        let nextValue = 0;

        if (depth > 1) {
          const followUp = this.estimator.solve(nextBelief, depth - 1);
          nextAction = followUp.bestAction;
          nextValue = followUp.expectedValue;
        }

        contingencyPlan.push({
          observation: o,
          probability: p_o,
          nextBelief: nextBelief.toMap(),
          nextAction,
          expectedFollowUpValue: nextValue,
        });
      }
    }

    return {
      bestAction,
      expectedValue: solveResult.expectedValue,
      actionValues: solveResult.actionValues,
      currentBelief: belief.toMap(),
      horizon: depth,
      contingencyPlan,
    };
  }

  /**
   * Execute Bayesian belief update given executed action and observed feedback.
   * 
   * @param {string} action - Action executed
   * @param {string} observation - Observation received
   * @returns {BeliefState} Updated belief state
   */
  updateBelief(action, observation) {
    this.currentBelief = this.currentBelief.bayesianUpdate(
      action,
      observation,
      this.estimator.transitionMatrix,
      this.estimator.observationModel
    );

    return this.currentBelief;
  }

  /**
   * Quantifies expected Shannon information gain (epistemic value) of an action:
   * I(S; O | b, a) = H(b) - E_{o ~ P(o | b, a)} [ H(b_o^a) ]
   * (Lindley, 1956; Friston et al., 2015).
   * 
   * @param {string} action - Action to evaluate
   * @param {BeliefState|Record<string, number>} [belief] - Optional belief state override
   * @returns {{
   *   action: string,
   *   priorEntropy: number,
   *   expectedPosteriorEntropy: number,
   *   informationGain: number,
   *   entropyReductionFraction: number,
   *   observationDistribution: Record<string, number>
   * }}
   */
  getInfoGain(action, belief) {
    let b = this.currentBelief;
    if (belief instanceof BeliefState) {
      b = belief;
    } else if (belief && typeof belief === 'object') {
      b = new BeliefState({ states: this.config.states, probabilities: belief });
    }

    // Sensory mutual information I(S'; O | b, a) = H(S' | b, a) - E_{o}[ H(b_o^a) ]
    // (Lindley, 1956; Howard, 1966; Friston et al., 2015).
    // Step 1: Compute predicted intermediate state distribution after action transition:
    // P(s' | b, a) = sum_s [ T(s' | s, a) * b(s) ]
    let predictedEntropy = 0.0;
    for (const sPrime of this.config.states) {
      let sumOverS = 0.0;
      for (const s of this.config.states) {
        const b_s = b.probabilityOf(s);
        if (b_s > 1e-15) {
          sumOverS += this.estimator.getT(sPrime, s, action) * b_s;
        }
      }
      if (sumOverS > 1e-15) {
        predictedEntropy -= sumOverS * Math.log2(sumOverS);
      }
    }
    predictedEntropy = Math.max(0.0, predictedEntropy);

    // Step 2: Compute expected posterior entropy across observations:
    // E_{o ~ P(o | b, a)} [ H(b_o^a) ]
    let expectedPosteriorEntropy = 0.0;
    const observationDistribution = {};

    for (const o of this.config.observations) {
      const p_o = this.estimator.observationProbability(b, action, o);
      observationDistribution[o] = p_o;

      if (p_o > 1e-12) {
        const nextBelief = b.bayesianUpdate(
          action,
          o,
          this.estimator.transitionMatrix,
          this.estimator.observationModel
        );
        const postH = nextBelief.entropy(2);
        expectedPosteriorEntropy += p_o * postH;
      }
    }

    const infoGain = Math.max(0.0, predictedEntropy - expectedPosteriorEntropy);
    const reductionFraction = predictedEntropy > 1e-9 ? clamp(infoGain / predictedEntropy, 0, 1) : 0.0;

    return {
      action,
      priorEntropy: predictedEntropy,
      expectedPosteriorEntropy,
      informationGain: infoGain,
      entropyReductionFraction: reductionFraction,
      observationDistribution,
    };
  }

  /**
   * Evaluates Expected Value of Information (EVOI / EVSI) across all candidate actions.
   * Compares epistemic value (entropy reduction in bits) and pragmatic value (decision utility gain).
   * Cites Howard (1966).
   * 
   * @param {string[]} [actions] - Action subset to test (defaults to all configured actions)
   * @param {BeliefState|Record<string, number>} [belief] - Belief state override
   * @returns {{
   *   mostInformativeAction: string,
   *   highestEvoiAction: string,
   *   baselineExpectedUtility: number,
   *   actionAnalysis: Array<Object>
   * }}
   */
  getValueOfInformation(actions, belief) {
    const candidateActions = Array.isArray(actions) && actions.length > 0
      ? actions
      : this.config.actions;

    let b = this.currentBelief;
    if (belief instanceof BeliefState) {
      b = belief;
    } else if (belief && typeof belief === 'object') {
      b = new BeliefState({ states: this.config.states, probabilities: belief });
    }

    // Baseline utility without collecting new information
    let baselineExpectedUtility = -Infinity;
    for (const a of this.config.actions) {
      const r = this.estimator.expectedReward(b, a);
      if (r > baselineExpectedUtility) baselineExpectedUtility = r;
    }

    const analysis = [];
    let maxInfoGain = -Infinity;
    let mostInformativeAction = candidateActions[0];

    let maxEvoi = -Infinity;
    let highestEvoiAction = candidateActions[0];

    for (const a of candidateActions) {
      const info = this.getInfoGain(a, b);

      // Compute EVOI: Expected value of optimal terminal decision after observation
      let expectedTerminalUtilityWithInfo = 0.0;
      for (const o of this.config.observations) {
        const p_o = info.observationDistribution[o] || 0.0;
        if (p_o > 1e-12) {
          const nextBelief = b.bayesianUpdate(
            a,
            o,
            this.estimator.transitionMatrix,
            this.estimator.observationModel
          );

          let bestFollowUpReward = -Infinity;
          for (const terminalAction of this.config.actions) {
            const tr = this.estimator.expectedReward(nextBelief, terminalAction);
            if (tr > bestFollowUpReward) bestFollowUpReward = tr;
          }

          expectedTerminalUtilityWithInfo += p_o * bestFollowUpReward;
        }
      }

      const evoi = Math.max(0.0, expectedTerminalUtilityWithInfo - baselineExpectedUtility);

      const entry = {
        action: a,
        informationGainBits: info.informationGain,
        priorEntropy: info.priorEntropy,
        expectedPosteriorEntropy: info.expectedPosteriorEntropy,
        evoi,
        immediateExpectedReward: this.estimator.expectedReward(b, a),
      };

      analysis.push(entry);

      if (info.informationGain > maxInfoGain) {
        maxInfoGain = info.informationGain;
        mostInformativeAction = a;
      }

      if (evoi > maxEvoi) {
        maxEvoi = evoi;
        highestEvoiAction = a;
      }
    }

    // Sort analysis descending by information gain
    analysis.sort((a, b) => b.informationGainBits - a.informationGainBits);

    return {
      mostInformativeAction,
      highestEvoiAction,
      baselineExpectedUtility,
      actionAnalysis: analysis,
    };
  }
}
