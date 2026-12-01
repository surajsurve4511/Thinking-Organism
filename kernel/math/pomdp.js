/**
 * Thinking Organism 2.0 — Mathematical Substrate: POMDP Engine
 * 
 * Partially Observable Markov Decision Process (POMDP) Engine
 * 
 * Neuroscience Metaphor:
 * Modeled after the Bayesian Brain hypothesis and Active Inference in the
 * thalamocortical hierarchy (Friston, 2010; Rao & Ballard, 1999).
 * The brain does not have direct, noiseless access to external environmental states;
 * it receives ambiguous, stochastic sensory afferents through the thalamus (observations o)
 * and continuously updates a probability distribution over hidden generative causes
 * (belief state b(s)). Cortical layers compute prediction errors, Shannon entropy measures
 * perceptual uncertainty, and prefrontal executive circuits (Bellman optimality) select actions
 * a* that maximize cumulative expected utility while actively resolving environmental ambiguity.
 * 
 * Research Basis:
 * - Kaelbling, L. P., Littman, M. L., & Cassandra, A. R. (1998). Planning and Acting
 *   in Partially Observable Stochastic Domains. Artificial Intelligence, 101(1-2), 99-134.
 * - Sondik, E. J. (1978). The Optimal Control of Partially Observable Markov Processes
 *   over the Infinite Horizon: Discounted Costs. Operations Research, 26(2), 282-304.
 * - Shannon, C. E. (1948). A Mathematical Theory of Communication. Bell System Technical Journal.
 * - Pineau, J., Gordon, G., & Thrun, S. (2003). Point-based value iteration: An anytime algorithm for POMDPs.
 */

import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('MATH:POMDP');

// ---------------------------------------------------------------------------
// 1. BeliefState Class
// ---------------------------------------------------------------------------

/**
 * Zod schema for validating a belief probability vector
 */
export const BeliefDistributionSchema = z.record(z.string(), z.number().nonnegative());

/**
 * Represents a probabilistic belief distribution b(s) over a finite, discrete state space S.
 * Enforces non-negativity and the probability axiom sum_s b(s) = 1.
 */
export class BeliefState {
  /**
   * @param {Object} [config={}]
   * @param {string[]} [config.states=['s0', 's1']] - Discrete state space identifiers
   * @param {number[]|Record<string, number>} [config.probabilities] - Initial probabilities
   */
  constructor(config = {}) {
    /** @type {string[]} */
    this.states = [];
    /** @type {Map<string, number>} */
    this.distribution = new Map();

    if (config.probabilities && !Array.isArray(config.probabilities) && typeof config.probabilities === 'object') {
      // Constructed from key-value object: { s0: 0.5, s1: 0.5 }
      this.states = Object.keys(config.probabilities);
      for (const s of this.states) {
        this.distribution.set(s, Math.max(0.0, Number(config.probabilities[s]) || 0.0));
      }
    } else {
      // Constructed from states array + probabilities array
      this.states = Array.isArray(config.states) && config.states.length > 0
        ? [...config.states]
        : ['s0', 's1'];

      const probs = Array.isArray(config.probabilities) ? config.probabilities : null;

      for (let i = 0; i < this.states.length; i++) {
        const s = this.states[i];
        const p = probs && i < probs.length ? Math.max(0.0, Number(probs[i]) || 0.0) : 1.0 / this.states.length;
        this.distribution.set(s, p);
      }
    }

    this._normalize();
  }

  /**
   * Normalize probability vector so that sum_s b(s) = 1.0.
   * If total probability mass is zero or degenerate, assigns uniform probability.
   * 
   * @private
   */
  _normalize() {
    let sum = 0.0;
    for (const p of this.distribution.values()) {
      sum += p;
    }

    if (sum > 1e-15) {
      for (const [s, p] of this.distribution.entries()) {
        this.distribution.set(s, p / sum);
      }
    } else {
      // Uniform fallback
      const uniform = 1.0 / this.states.length;
      for (const s of this.states) {
        this.distribution.set(s, uniform);
      }
    }
  }

  /**
   * Retrieve the probability b(s) of a specific state.
   * 
   * @param {string} state - State identifier
   * @returns {number} Probability in [0, 1]
   */
  probabilityOf(state) {
    return this.distribution.get(state) || 0.0;
  }

  /**
   * Retrieve state with highest posterior belief.
   * 
   * @returns {{ state: string, probability: number }}
   */
  mostLikelyState() {
    let maxState = this.states[0] || null;
    let maxP = -1;

    for (const [s, p] of this.distribution.entries()) {
      if (p > maxP) {
        maxP = p;
        maxState = s;
      }
    }

    return { state: maxState, probability: Math.max(0.0, maxP) };
  }

  /**
   * Compute Shannon entropy H(b) = - sum_s b(s) * log2(b(s))
   * Measures cognitive uncertainty / information dispersion across states.
   * 
   * @param {number} [base=2] - Logarithm base (default 2 for bits/shannons)
   * @returns {number} Shannon entropy H(b) >= 0
   */
  entropy(base = 2) {
    let h = 0.0;
    const logBase = Math.log(base);

    for (const p of this.distribution.values()) {
      if (p > 1e-15) {
        h -= p * (Math.log(p) / logBase);
      }
    }

    // Guard against floating point epsilon negative zero
    return Math.max(0.0, h);
  }

  /**
   * Executes exact Bayesian belief state update:
   * 
   * b'(s') = [ O(o | s', a) * sum_s ( T(s' | s, a) * b(s) ) ] / P(o | b, a)
   * 
   * where P(o | b, a) = sum_{s''} O(o | s'', a) * sum_s ( T(s'' | s, a) * b(s) )
   * 
   * @param {string} action - Action a taken by the agent
   * @param {string} observation - Observation o received from the environment
   * @param {Function|Record<string, any>} transitionMatrix - T(s' | s, a) transition function or nested map
   * @param {Function|Record<string, any>} observationModel - O(o | s', a) observation function or nested map
   * @returns {BeliefState} New updated belief state b'
   */
  bayesianUpdate(action, observation, transitionMatrix, observationModel) {
    // Helper to evaluate T(sPrime | s, a)
    const getT = (sPrime, s, a) => {
      if (typeof transitionMatrix === 'function') {
        return transitionMatrix(sPrime, s, a);
      }
      if (transitionMatrix && transitionMatrix[a]) {
        const fromMap = transitionMatrix[a][s];
        if (fromMap && typeof fromMap[sPrime] === 'number') {
          return fromMap[sPrime];
        }
      }
      // If uniform or missing
      return 1.0 / this.states.length;
    };

    // Helper to evaluate O(o | sPrime, a)
    const getO = (obs, sPrime, a) => {
      if (typeof observationModel === 'function') {
        return observationModel(obs, sPrime, a);
      }
      if (observationModel) {
        // Try observationModel[a][sPrime][obs]
        if (observationModel[a] && observationModel[a][sPrime] && typeof observationModel[a][sPrime][obs] === 'number') {
          return observationModel[a][sPrime][obs];
        }
        // Try observationModel[sPrime][obs]
        if (observationModel[sPrime] && typeof observationModel[sPrime][obs] === 'number') {
          return observationModel[sPrime][obs];
        }
      }
      return 1.0;
    };

    // Step 1: Compute predicted intermediate state distribution:
    // P(s' | b, a) = sum_s [ T(s' | s, a) * b(s) ]
    const predictedDistribution = new Map();
    for (const sPrime of this.states) {
      let sumOverS = 0.0;
      for (const s of this.states) {
        const b_s = this.distribution.get(s) || 0.0;
        if (b_s > 1e-15) {
          sumOverS += getT(sPrime, s, action) * b_s;
        }
      }
      predictedDistribution.set(sPrime, sumOverS);
    }

    // Step 2: Compute observation likelihood P(o | b, a):
    // P(o | b, a) = sum_{s'} [ O(o | s', a) * P(s' | b, a) ]
    let probObservation = 0.0;
    for (const sPrime of this.states) {
      const pPredict = predictedDistribution.get(sPrime) || 0.0;
      const obsLikelihood = getO(observation, sPrime, action);
      probObservation += obsLikelihood * pPredict;
    }

    // Step 3: Compute updated unnormalized posterior numerator:
    // numerator(s') = O(o | s', a) * P(s' | b, a)
    const updatedProbs = {};

    if (probObservation > 1e-15) {
      for (const sPrime of this.states) {
        const obsLikelihood = getO(observation, sPrime, action);
        const pPredict = predictedDistribution.get(sPrime) || 0.0;
        updatedProbs[sPrime] = (obsLikelihood * pPredict) / probObservation;
      }
    } else {
      // Numerical underflow or observation has zero probability under current belief
      log.warn(`[POMDP] Impossible observation "${observation}" for action "${action}" (P(o|b,a) ~ 0). Falling back to prior predicted transition.`);
      for (const sPrime of this.states) {
        updatedProbs[sPrime] = predictedDistribution.get(sPrime) || (1.0 / this.states.length);
      }
    }

    return new BeliefState({
      states: this.states,
      probabilities: updatedProbs,
    });
  }

  /**
   * Compute statistical distance to another belief state.
   * 
   * @param {BeliefState} other - Target belief state
   * @param {'tv'|'kl'|'euclidean'|'cosine'} [metric='tv'] - Distance metric
   * @returns {number} Distance value
   */
  distanceTo(other, metric = 'tv') {
    if (!(other instanceof BeliefState)) {
      throw new TypeError('Target must be an instance of BeliefState');
    }

    if (metric === 'tv') {
      // Total Variation Distance: 0.5 * sum_s |b1(s) - b2(s)|, in [0, 1]
      let sum = 0.0;
      for (const s of this.states) {
        sum += Math.abs(this.probabilityOf(s) - other.probabilityOf(s));
      }
      return 0.5 * sum;
    }

    if (metric === 'euclidean') {
      let sumSq = 0.0;
      for (const s of this.states) {
        const diff = this.probabilityOf(s) - other.probabilityOf(s);
        sumSq += diff * diff;
      }
      return Math.sqrt(sumSq);
    }

    if (metric === 'kl') {
      // Kullback-Leibler Divergence D_KL(b1 || b2)
      let kl = 0.0;
      for (const s of this.states) {
        const p1 = this.probabilityOf(s);
        const p2 = Math.max(1e-12, other.probabilityOf(s));
        if (p1 > 1e-15) {
          kl += p1 * Math.log(p1 / p2);
        }
      }
      return Math.max(0.0, kl);
    }

    if (metric === 'cosine') {
      let dot = 0.0;
      let n1 = 0.0;
      let n2 = 0.0;
      for (const s of this.states) {
        const p1 = this.probabilityOf(s);
        const p2 = other.probabilityOf(s);
        dot += p1 * p2;
        n1 += p1 * p1;
        n2 += p2 * p2;
      }
      const denom = Math.sqrt(n1) * Math.sqrt(n2);
      return denom > 1e-12 ? 1.0 - (dot / denom) : 0.0;
    }

    throw new Error(`Unknown distance metric: ${metric}`);
  }

  /**
   * Sample a state according to the categorical distribution b(s).
   * 
   * @returns {string} Sampled state identifier
   */
  sampleState() {
    const r = Math.random();
    let cumulative = 0.0;

    for (const [s, p] of this.distribution.entries()) {
      cumulative += p;
      if (r <= cumulative) {
        return s;
      }
    }

    return this.states[this.states.length - 1];
  }

  /**
   * Clone this belief state.
   * @returns {BeliefState}
   */
  clone() {
    return new BeliefState({
      states: [...this.states],
      probabilities: this.toMap(),
    });
  }

  /**
   * Convert probability vector to plain object.
   * @returns {Record<string, number>}
   */
  toMap() {
    const map = {};
    for (const [s, p] of this.distribution.entries()) {
      map[s] = p;
    }
    return map;
  }

  /**
   * Convert probability vector to array aligned with `this.states`.
   * @returns {number[]}
   */
  toArray() {
    return this.states.map(s => this.distribution.get(s) || 0.0);
  }

  /**
   * Serialization to JSON.
   */
  toJSON() {
    return {
      states: [...this.states],
      probabilities: this.toMap(),
      entropy: this.entropy(),
    };
  }

  /**
   * Deserialization from JSON.
   * @param {Object} data 
   * @returns {BeliefState}
   */
  static fromJSON(data) {
    return new BeliefState({
      states: data.states,
      probabilities: data.probabilities,
    });
  }
}

// ---------------------------------------------------------------------------
// 2. BellmanValueEstimator (POMDP Value Iteration & Policy Solving)
// ---------------------------------------------------------------------------

/**
 * Solves finite-horizon POMDP value iteration:
 * 
 * V*(b) = max_a [ R(b, a) + gamma * sum_o P(o | b, a) * V*(b_o^a) ]
 * 
 * Selects optimal action a* that maximizes expected cumulative utility.
 */
export class BellmanValueEstimator {
  /**
   * @param {Object} config
   * @param {string[]} config.states - Discrete states S
   * @param {string[]} config.actions - Discrete actions A
   * @param {string[]} config.observations - Discrete observation set Omega
   * @param {Function|Record<string, any>} config.transitionMatrix - T(s' | s, a)
   * @param {Function|Record<string, any>} config.observationModel - O(o | s', a)
   * @param {Function|Record<string, any>} config.rewardModel - R(s, a)
   * @param {number} [config.discount=0.95] - Temporal discount factor gamma in [0, 1)
   */
  constructor(config) {
    if (!config || !Array.isArray(config.states) || !Array.isArray(config.actions)) {
      throw new Error('BellmanValueEstimator requires states and actions arrays');
    }

    this.states = config.states;
    this.actions = config.actions;
    this.observations = Array.isArray(config.observations) && config.observations.length > 0
      ? config.observations
      : ['o0', 'o1'];

    this.transitionMatrix = config.transitionMatrix;
    this.observationModel = config.observationModel;
    this.rewardModel = config.rewardModel;
    this.discount = Math.max(0.0, Math.min(1.0, config.discount ?? 0.95));

    /** @type {Map<string, number>} Memoization cache for value tree */
    this.memoCache = new Map();
  }

  /**
   * Compute transition probability T(s' | s, a).
   * 
   * @param {string} sPrime 
   * @param {string} s 
   * @param {string} a 
   * @returns {number}
   */
  getT(sPrime, s, a) {
    if (typeof this.transitionMatrix === 'function') {
      return this.transitionMatrix(sPrime, s, a);
    }
    if (this.transitionMatrix && this.transitionMatrix[a]) {
      const fromMap = this.transitionMatrix[a][s];
      if (fromMap && typeof fromMap[sPrime] === 'number') {
        return fromMap[sPrime];
      }
    }
    return 1.0 / this.states.length;
  }

  /**
   * Compute observation likelihood O(o | s', a).
   * 
   * @param {string} o 
   * @param {string} sPrime 
   * @param {string} a 
   * @returns {number}
   */
  getO(o, sPrime, a) {
    if (typeof this.observationModel === 'function') {
      return this.observationModel(o, sPrime, a);
    }
    if (this.observationModel) {
      if (this.observationModel[a] && this.observationModel[a][sPrime] && typeof this.observationModel[a][sPrime][o] === 'number') {
        return this.observationModel[a][sPrime][o];
      }
      if (this.observationModel[sPrime] && typeof this.observationModel[sPrime][o] === 'number') {
        return this.observationModel[sPrime][o];
      }
    }
    return 1.0 / this.observations.length;
  }

  /**
   * Compute immediate state reward R(s, a).
   * 
   * @param {string} s 
   * @param {string} a 
   * @returns {number}
   */
  getR(s, a) {
    if (typeof this.rewardModel === 'function') {
      return this.rewardModel(s, a);
    }
    if (this.rewardModel) {
      // Try rewardModel[a][s]
      if (this.rewardModel[a] && typeof this.rewardModel[a][s] === 'number') {
        return this.rewardModel[a][s];
      }
      // Try rewardModel[s][a]
      if (this.rewardModel[s] && typeof this.rewardModel[s][a] === 'number') {
        return this.rewardModel[s][a];
      }
    }
    return 0.0;
  }

  /**
   * Compute expected immediate reward R(b, a) for belief state b:
   * R(b, a) = sum_s b(s) * R(s, a)
   * 
   * @param {BeliefState} belief 
   * @param {string} action 
   * @returns {number}
   */
  expectedReward(belief, action) {
    let r = 0.0;
    for (const s of this.states) {
      const p = belief.probabilityOf(s);
      if (p > 1e-15) {
        r += p * this.getR(s, action);
      }
    }
    return r;
  }

  /**
   * Compute total marginal probability of observation o:
   * P(o | b, a) = sum_{s'} O(o | s', a) * sum_s [ T(s' | s, a) * b(s) ]
   * 
   * @param {BeliefState} belief 
   * @param {string} action 
   * @param {string} observation 
   * @returns {number} Probability P(o | b, a) in [0, 1]
   */
  observationProbability(belief, action, observation) {
    let totalP = 0.0;

    for (const sPrime of this.states) {
      let sumOverS = 0.0;
      for (const s of this.states) {
        const b_s = belief.probabilityOf(s);
        if (b_s > 1e-15) {
          sumOverS += this.getT(sPrime, s, action) * b_s;
        }
      }

      const obsLikelihood = this.getO(observation, sPrime, action);
      totalP += obsLikelihood * sumOverS;
    }

    return totalP;
  }

  /**
   * Generate cache key for memoizing belief state value at given horizon.
   * 
   * @private
   * @param {BeliefState} belief 
   * @param {number} horizon 
   * @returns {string}
   */
  _getCacheKey(belief, horizon) {
    // Discretize belief vector to 3 decimal places
    const serialized = belief.states.map(s => `${s}:${belief.probabilityOf(s).toFixed(3)}`).join('|');
    return `${horizon}#${serialized}`;
  }

  /**
   * Evaluate the expected cumulative value V*(b) recursively for a finite horizon H.
   * 
   * @param {BeliefState} belief - Current belief state b
   * @param {number} [horizon=2] - Remaining decision steps H >= 0
   * @returns {number} Expected value V*(b)
   */
  evaluateBeliefValue(belief, horizon = 2) {
    if (horizon <= 0) {
      // Base case: Immediate reward under best static action
      let maxImmediate = -Infinity;
      for (const a of this.actions) {
        const r = this.expectedReward(belief, a);
        if (r > maxImmediate) maxImmediate = r;
      }
      return maxImmediate;
    }

    const cacheKey = this._getCacheKey(belief, horizon);
    if (this.memoCache.has(cacheKey)) {
      return this.memoCache.get(cacheKey);
    }

    let maxQ = -Infinity;

    for (const a of this.actions) {
      const q = this.evaluateAction(belief, a, horizon);
      if (q > maxQ) {
        maxQ = q;
      }
    }

    this.memoCache.set(cacheKey, maxQ);
    return maxQ;
  }

  /**
   * Evaluates Q(b, a): Expected cumulative return of executing action a from belief state b:
   * 
   * Q(b, a) = R(b, a) + gamma * sum_o [ P(o | b, a) * V*(b_o^a, horizon - 1) ]
   * 
   * @param {BeliefState} belief - Current belief state b
   * @param {string} action - Action a to evaluate
   * @param {number} [horizon=2] - Lookahead horizon
   * @returns {number} Expected action-value Q(b, a)
   */
  evaluateAction(belief, action, horizon = 2) {
    const immediateR = this.expectedReward(belief, action);

    if (horizon <= 1) {
      return immediateR;
    }

    let expectedFuture = 0.0;

    for (const o of this.observations) {
      const p_o = this.observationProbability(belief, action, o);

      // Only explore probable observation branches
      if (p_o > 1e-12) {
        const updatedBelief = belief.bayesianUpdate(
          action,
          o,
          this.transitionMatrix,
          this.observationModel
        );

        const vFuture = this.evaluateBeliefValue(updatedBelief, horizon - 1);
        expectedFuture += p_o * vFuture;
      }
    }

    return immediateR + this.discount * expectedFuture;
  }

  /**
   * Solves for the optimal action a* that maximizes expected utility V*(b).
   * 
   * @param {BeliefState} belief - Current belief state
   * @param {number} [horizon=2] - Planning horizon depth
   * @returns {{ bestAction: string, expectedValue: number, actionValues: Record<string, number>, belief: Record<string, number>, horizon: number }}
   */
  solve(belief, horizon = 2) {
    if (!(belief instanceof BeliefState)) {
      throw new TypeError('belief must be an instance of BeliefState');
    }

    let bestAction = this.actions[0];
    let maxQ = -Infinity;
    const actionValues = {};

    for (const a of this.actions) {
      const q = this.evaluateAction(belief, a, horizon);
      actionValues[a] = q;

      if (q > maxQ) {
        maxQ = q;
        bestAction = a;
      }
    }

    log.info(`[POMDP] Solved horizon=${horizon}. Optimal action: "${bestAction}" (Q=${maxQ.toFixed(4)})`);

    return {
      bestAction,
      expectedValue: maxQ,
      actionValues,
      belief: belief.toMap(),
      horizon,
    };
  }

  /**
   * Clear the memoization cache.
   */
  clearCache() {
    this.memoCache.clear();
  }
}
