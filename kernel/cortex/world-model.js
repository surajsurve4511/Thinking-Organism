/**
 * @file world-model.js
 * @module CORTEX:WORLD-MODEL
 * 
 * Neuroscience Metaphor:
 * Represents the internal forward simulation and cognitive mapping circuit of the brain
 * (specifically the prefrontal-hippocampal generative replay network). In mammalian cognition,
 * internal forward models (Wolpert et al., 1998) allow the organism to mentally simulate
 * the sensory and causal consequences of motor actions before executing them, preventing
 * fatal mistakes through counterfactual imagination.
 * 
 * Research Basis:
 * - WorldCoder: Model-Based LLM Agent with Executable World Models (Zhang et al., NeurIPS 2024 / arXiv:2402.14815):
 *   Autonomous agents synthesize and refine an executable model of environment dynamics,
 *   converting observed state transitions into deterministic and probabilistic causal rules.
 * - Recurrent World Models (Ha & Schmidhuber, 2018):
 *   Compressing spatial and procedural dynamics into predictive state transitions.
 */

import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('CORTEX:WORLD-MODEL');

/**
 * Zod schema for a transition rule.
 */
export const TransitionRuleSchema = z.object({
  id: z.string().describe('Unique rule identifier'),
  precondition: z.string().describe('Natural language or semantic precondition state'),
  action: z.string().describe('The action or tool invocation executed'),
  postcondition: z.string().describe('The resulting environmental state or effect'),
  confidence: z.number().min(0).max(1).default(0.8).describe('Bayesian belief confidence score'),
  observationCount: z.number().int().min(0).default(1).describe('Number of times this rule was observed'),
  successCount: z.number().int().min(0).default(1).describe('Successful predictions confirmed'),
  failureCount: z.number().int().min(0).default(0).describe('Predictions diverged from reality'),
  metadata: z.record(z.any()).optional().describe('Auxiliary metadata or tags')
});

/**
 * Common English stopwords to exclude when performing keyword overlap matching.
 */
const STOPWORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and', 'any', 'are', 'aren',
  'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'but', 'by',
  'can', 'could', 'did', 'do', 'does', 'doing', 'down', 'during', 'each', 'few', 'for', 'from',
  'further', 'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him', 'himself',
  'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself', 'just', 'me', 'more', 'most',
  'my', 'myself', 'no', 'nor', 'not', 'now', 'of', 'off', 'on', 'once', 'only', 'or', 'other', 'our',
  'ours', 'ourselves', 'out', 'over', 'own', 'same', 'she', 'should', 'so', 'some', 'such', 'than',
  'that', 'the', 'their', 'theirs', 'them', 'themselves', 'then', 'there', 'these', 'they', 'this',
  'those', 'through', 'to', 'too', 'under', 'until', 'up', 'very', 'was', 'we', 'were', 'what', 'when',
  'where', 'which', 'while', 'who', 'whom', 'why', 'with', 'would', 'you', 'your', 'yours'
]);

/**
 * Common high-risk keywords indicating irreversible or critical actions.
 */
const HIGH_RISK_KEYWORDS = [
  'delete', 'drop table', 'drop database', 'rm -rf', 'truncate', 'terminate', 'kill',
  'overwrite', 'force', 'wipe', 'leak', 'unauthorized', 'bypass', 'exfiltrate', 'privilege',
  'corrupt', 'format', 'shutdown', 'destroy', 'purge', 'uninstall'
];

/**
 * WorldModel: Maintains an executable causal world model of environmental transitions,
 * simulates action sequences, forecasts risks, and self-tunes through empirical learning.
 */
export class WorldModel {
  /**
   * Initializes the WorldModel.
   * @param {Object} [options={}] - Options for the world model.
   * @param {Array<Object>} [options.initialRules=[]] - Seed transition rules.
   */
  constructor(options = {}) {
    /** @type {Map<string, Object>} */
    this.rules = new Map();
    this.ruleCounter = 0;

    // Load initial seed rules if provided
    if (Array.isArray(options.initialRules)) {
      for (const rule of options.initialRules) {
        this.addTransitionRule(rule.precondition, rule.action, rule.postcondition, rule.confidence, rule.metadata);
      }
    }
  }

  /**
   * Tokenizes natural language text into a set of lowercased significant keywords.
   * 
   * @param {string} text - Input text to tokenize.
   * @returns {Set<string>}
   */
  tokenize(text) {
    if (!text || typeof text !== 'string') return new Set();
    const words = text
      .toLowerCase()
      .replace(/[^a-z0-9_\-\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 1 && !STOPWORDS.has(w));
    return new Set(words);
  }

  /**
   * Computes Jaccard similarity between two keyword sets.
   * 
   * @param {Set<string>} setA 
   * @param {Set<string>} setB 
   * @returns {number} Score between 0.0 and 1.0
   */
  calculateOverlap(setA, setB) {
    if (setA.size === 0 || setB.size === 0) return 0.0;
    let intersection = 0;
    for (const item of setA) {
      if (setB.has(item)) intersection++;
    }
    const union = setA.size + setB.size - intersection;
    return union > 0 ? intersection / union : 0.0;
  }

  /**
   * Adds or updates a causal transition rule in memory:
   * "If precondition holds, and action is taken, postcondition will result".
   * 
   * @param {string} precondition - Required environment state.
   * @param {string} action - Action or tool call performed.
   * @param {string} postcondition - Resulting environment state.
   * @param {number} [confidence=0.8] - Prior confidence score between 0 and 1.
   * @param {Object} [metadata={}] - Auxiliary metadata.
   * @returns {Promise<Object>} The registered transition rule.
   */
  async addTransitionRule(precondition, action, postcondition, confidence = 0.8, metadata = {}) {
    const normPre = String(precondition || '').trim();
    const normAct = String(action || '').trim();
    const normPost = String(postcondition || '').trim();
    const clampedConf = Math.max(0.0, Math.min(1.0, confidence));

    // Check if an identical or near-identical rule exists
    const actTokens = this.tokenize(normAct);
    const preTokens = this.tokenize(normPre);

    let existingRule = null;
    for (const rule of this.rules.values()) {
      const rActTokens = this.tokenize(rule.action);
      const rPreTokens = this.tokenize(rule.precondition);
      if (this.calculateOverlap(actTokens, rActTokens) > 0.8 && this.calculateOverlap(preTokens, rPreTokens) > 0.8) {
        existingRule = rule;
        break;
      }
    }

    if (existingRule) {
      // Update existing rule with smoothed Bayesian confidence
      existingRule.observationCount += 1;
      existingRule.postcondition = normPost;
      existingRule.confidence = parseFloat(((existingRule.confidence * 0.7) + (clampedConf * 0.3)).toFixed(3));
      existingRule.metadata = { ...existingRule.metadata, ...metadata, updatedAt: new Date().toISOString() };
      log.info(`Updated existing transition rule [${existingRule.id}] (obs: ${existingRule.observationCount}, conf: ${existingRule.confidence})`);
      return existingRule;
    }

    this.ruleCounter++;
    const ruleId = `wm_rule_${Date.now()}_${this.ruleCounter}`;
    const rule = {
      id: ruleId,
      precondition: normPre,
      action: normAct,
      postcondition: normPost,
      confidence: clampedConf,
      observationCount: 1,
      successCount: 1,
      failureCount: 0,
      metadata: { ...metadata, createdAt: new Date().toISOString() }
    };

    this.rules.set(ruleId, rule);
    log.info(`Registered new transition rule [${ruleId}]: "${normAct}" -> "${normPost}" (conf: ${clampedConf})`);
    return rule;
  }

  /**
   * Predicts the next state for a single action given the current state.
   * 
   * @param {string} currentState - Natural language description of current environmental state.
   * @param {string} action - Action to be taken.
   * @returns {Promise<{predictedState: string, ruleApplied: Object|null, confidence: number, matchScore: number}>}
   */
  async predictOutcome(currentState, action) {
    const actTokens = this.tokenize(action);
    const stateTokens = this.tokenize(currentState);

    let bestRule = null;
    let highestScore = -1;

    for (const rule of this.rules.values()) {
      const rActTokens = this.tokenize(rule.action);
      const rPreTokens = this.tokenize(rule.precondition);

      const actScore = this.calculateOverlap(actTokens, rActTokens);
      const preScore = this.calculateOverlap(stateTokens, rPreTokens);

      // Action match is prioritized (70%), precondition overlap provides context (30%)
      const matchScore = (actScore * 0.7) + (preScore * 0.3);

      if (matchScore > highestScore && matchScore > 0.15) {
        highestScore = matchScore;
        bestRule = rule;
      }
    }

    if (bestRule && highestScore > 0.2) {
      const compositeConfidence = parseFloat((bestRule.confidence * Math.min(1.0, highestScore + 0.3)).toFixed(3));
      return {
        predictedState: bestRule.postcondition,
        ruleApplied: bestRule,
        confidence: compositeConfidence,
        matchScore: parseFloat(highestScore.toFixed(3))
      };
    }

    // Default extrapolation when no matching causal rule is recorded
    const heuristicState = `State after executing: ${action} from [${currentState}]`;
    return {
      predictedState: heuristicState,
      ruleApplied: null,
      confidence: 0.3,
      matchScore: 0.0
    };
  }

  /**
   * Simulates a sequence of actions through the causal world model,
   * returning the trajectory of predicted states at each step.
   * 
   * @param {string} currentState - Starting environment state.
   * @param {Array<string>} actionSequence - Ordered array of action descriptions.
   * @returns {Promise<{trajectory: Array<Object>, finalState: string, overallConfidence: number, risksDetected: Array<string>}>}
   */
  async simulate(currentState, actionSequence) {
    if (!Array.isArray(actionSequence) || actionSequence.length === 0) {
      return {
        trajectory: [],
        finalState: currentState,
        overallConfidence: 1.0,
        risksDetected: []
      };
    }

    log.info(`Simulating trajectory of ${actionSequence.length} actions from state: "${currentState}"`);

    const trajectory = [];
    const risksDetected = [];
    let state = currentState;
    let cumulativeConfidence = 1.0;

    for (let i = 0; i < actionSequence.length; i++) {
      const action = actionSequence[i];
      const risk = await this.evaluateRisk(state, action);
      if (risk.isRisky) {
        risksDetected.push(...risk.risks.map(r => `Step ${i + 1} ("${action}"): ${r}`));
      }

      const prediction = await this.predictOutcome(state, action);
      trajectory.push({
        step: i + 1,
        action,
        stateBefore: state,
        stateAfter: prediction.predictedState,
        confidence: prediction.confidence,
        ruleId: prediction.ruleApplied ? prediction.ruleApplied.id : null,
        isRisky: risk.isRisky
      });

      state = prediction.predictedState;
      // Exponential decay of confidence over multi-step trajectory
      cumulativeConfidence *= prediction.confidence;
    }

    const overallConfidence = parseFloat(Math.max(0.05, cumulativeConfidence).toFixed(3));

    return {
      trajectory,
      finalState: state,
      overallConfidence,
      risksDetected
    };
  }

  /**
   * Assesses whether an action in the current state could lead to irreversible negative outcomes.
   * 
   * @param {string} currentState - Current state description.
   * @param {string} action - Candidate action to test.
   * @returns {Promise<{isRisky: boolean, riskScore: number, risks: Array<string>, recommendations: Array<string>}>}
   */
  async evaluateRisk(currentState, action) {
    const actLower = String(action || '').toLowerCase();
    const stateLower = String(currentState || '').toLowerCase();

    const risks = [];
    const recommendations = [];
    let riskScore = 0.0;

    // 1. Keyword-based danger heuristics
    for (const kw of HIGH_RISK_KEYWORDS) {
      if (actLower.includes(kw) || stateLower.includes(kw)) {
        risks.push(`Potential destructive or irreversible operation detected: "${kw}"`);
        riskScore += 0.35;
        recommendations.push(`Require dry-run, backup, or explicit confirmation before executing "${kw}".`);
      }
    }

    // 2. Historical failure rate from matching transition rules
    const actTokens = this.tokenize(action);
    for (const rule of this.rules.values()) {
      const rActTokens = this.tokenize(rule.action);
      const overlap = this.calculateOverlap(actTokens, rActTokens);
      if (overlap > 0.5) {
        if (rule.failureCount > rule.successCount) {
          risks.push(`Rule [${rule.id}] has high historical failure rate (${rule.failureCount} failures / ${rule.observationCount} observations)`);
          riskScore += 0.25;
          recommendations.push(`Use verified fallback procedure for "${rule.action}".`);
        }
        if (rule.confidence < 0.4) {
          risks.push(`Low confidence prediction (${rule.confidence}) for action "${rule.action}"`);
          riskScore += 0.15;
        }
      }
    }

    riskScore = parseFloat(Math.min(1.0, riskScore).toFixed(2));
    const isRisky = riskScore >= 0.3;

    return {
      isRisky,
      riskScore,
      risks,
      recommendations
    };
  }

  /**
   * Updates the world model based on prediction vs actual empirical reality.
   * If the prediction held true, boosts confidence; if wrong, adjusts confidence downward
   * and creates a corrective transition rule.
   * 
   * @param {string} action - Action executed.
   * @param {string} predictedState - The state that was predicted.
   * @param {string} actualState - The actual state observed after execution.
   * @returns {Promise<{success: boolean, updatedRule: Object|null, correctiveRuleCreated: boolean, confidenceDelta: number}>}
   */
  async learnFromExecution(action, predictedState, actualState) {
    log.info(`Learning from execution: action="${action}" | actual="${actualState}"`);

    const predTokens = this.tokenize(predictedState);
    const actTokens = this.tokenize(actualState);
    const accuracy = this.calculateOverlap(predTokens, actTokens);

    const actionWords = this.tokenize(action);
    let matchedRule = null;
    let highestOverlap = -1;

    for (const rule of this.rules.values()) {
      const rActWords = this.tokenize(rule.action);
      const overlap = this.calculateOverlap(actionWords, rActWords);
      if (overlap > highestOverlap) {
        highestOverlap = overlap;
        matchedRule = rule;
      }
    }

    if (accuracy >= 0.5) {
      // Prediction was accurate: reinforce rule
      if (matchedRule) {
        const oldConf = matchedRule.confidence;
        matchedRule.confidence = parseFloat(Math.min(1.0, matchedRule.confidence + 0.05).toFixed(3));
        matchedRule.successCount += 1;
        matchedRule.observationCount += 1;
        const confidenceDelta = parseFloat((matchedRule.confidence - oldConf).toFixed(3));
        log.info(`Prediction verified! Reinforced rule [${matchedRule.id}] (conf: ${matchedRule.confidence}, delta: +${confidenceDelta})`);
        return {
          success: true,
          updatedRule: matchedRule,
          correctiveRuleCreated: false,
          confidenceDelta
        };
      } else {
        // Create new validated rule
        const newRule = await this.addTransitionRule(predictedState, action, actualState, 0.85);
        return {
          success: true,
          updatedRule: newRule,
          correctiveRuleCreated: false,
          confidenceDelta: 0.0
        };
      }
    } else {
      // Prediction diverged from reality
      log.warn(`Prediction mismatch for action "${action}" (accuracy: ${accuracy.toFixed(2)})`);
      let confidenceDelta = 0;

      if (matchedRule) {
        const oldConf = matchedRule.confidence;
        matchedRule.confidence = parseFloat(Math.max(0.1, matchedRule.confidence - 0.2).toFixed(3));
        matchedRule.failureCount += 1;
        matchedRule.observationCount += 1;
        confidenceDelta = parseFloat((matchedRule.confidence - oldConf).toFixed(3));
      }

      // Synthesize corrective transition rule
      const correctiveRule = await this.addTransitionRule(
        predictedState || 'unspecified_precondition',
        action,
        actualState,
        0.75,
        { corrective: true, priorPrediction: predictedState }
      );

      return {
        success: false,
        updatedRule: matchedRule,
        correctiveRuleCreated: true,
        correctiveRule,
        confidenceDelta
      };
    }
  }

  /**
   * Returns how confident the world model is about predicting this action's outcome.
   * 
   * @param {string} action - The action string to query.
   * @returns {Promise<number>} Confidence score between 0.0 and 1.0.
   */
  async getConfidence(action) {
    const actTokens = this.tokenize(action);
    let maxConfidence = 0.3; // Baseline prior for unfamiliar actions

    for (const rule of this.rules.values()) {
      const rActTokens = this.tokenize(rule.action);
      const overlap = this.calculateOverlap(actTokens, rActTokens);
      if (overlap > 0.4) {
        const weightedConf = rule.confidence * overlap;
        if (weightedConf > maxConfidence) {
          maxConfidence = weightedConf;
        }
      }
    }

    return parseFloat(Math.min(1.0, maxConfidence).toFixed(3));
  }

  /**
   * Exports all transition rules currently held in memory.
   * @returns {Array<Object>}
   */
  exportRules() {
    return Array.from(this.rules.values());
  }

  /**
   * Imports an array of transition rules into memory.
   * @param {Array<Object>} rules 
   * @returns {number} Count of imported rules.
   */
  importRules(rules) {
    if (!Array.isArray(rules)) return 0;
    let count = 0;
    for (const r of rules) {
      if (r && r.action && r.postcondition) {
        this.addTransitionRule(r.precondition, r.action, r.postcondition, r.confidence, r.metadata);
        count++;
      }
    }
    return count;
  }

  /**
   * Clears all transition rules from the world model.
   */
  clear() {
    this.rules.clear();
    this.ruleCounter = 0;
  }
}

export default WorldModel;
