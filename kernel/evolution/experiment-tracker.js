/**
 * Thinking Organism 2.0 — Self-Evolution Subsystem: Bayesian Experiment Tracker
 * 
 * Neuroscience Metaphor:
 * Modeled after the locus coeruleus - norepinephrine (LC-NE) system and orbitofrontal cortex (OFC)
 * value updating (Aston-Jones & Cohen, 2005; Rushworth & Behrens, 2008).
 * 
 * Research Basis:
 * - Multi-Armed Bandits with Bayesian Upper Confidence Bound (Kaufmann et al., 2012).
 * - Multi-Objective Pareto Optimization & Scalarization (Deb et al., 2002).
 */

import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';
import {
  BayesianBandit,
  computeParetoFrontier,
  scalarizeMultiObjective,
} from '../math/bandit.js';

const log = createLogger('EVOLUTION:EXPERIMENT_TRACKER');

export const ExperimentConfigSchema = z.object({
  name: z.string(),
  variants: z.array(z.string()).min(2),
  priorAlpha: z.number().positive().default(1.0),
  priorBeta: z.number().positive().default(1.0),
  objectives: z.array(z.string()).default(['accuracy', 'cost', 'latency']),
  explorationPolicy: z.enum(['bayes_ucb', 'thompson']).default('bayes_ucb'),
});

export class ExperimentTracker {
  constructor(options = {}) {
    this.experiments = new Map();
    log.info('Initialized Bayesian Experiment Tracker.');
  }

  createExperiment(name, variants, options = {}) {
    if (this.experiments.has(name)) {
      log.warn(`Experiment "${name}" already exists. Returning existing instance.`);
      return this.experiments.get(name);
    }

    const config = ExperimentConfigSchema.parse({
      name,
      variants,
      ...options,
    });

    const bandit = new BayesianBandit({
      arms: variants,
      priorAlpha: config.priorAlpha,
      priorBeta: config.priorBeta,
    });

    const record = {
      config,
      bandit,
      observations: [],
      createdAt: Date.now(),
      status: 'active',
    };

    this.experiments.set(name, record);
    log.info(`Created Bayesian experiment "${name}" with variants: [${variants.join(', ')}]`);
    return record;
  }

  recordObservation(experimentName, variantId, outcome, telemetry = {}) {
    const exp = this.experiments.get(experimentName);
    if (!exp) {
      throw new Error(`Experiment "${experimentName}" not found.`);
    }

    const reward = typeof outcome === 'number' ? outcome : (outcome ? 1.0 : 0.0);
    exp.bandit.update(variantId, reward, telemetry);

    const obs = {
      variantId,
      reward,
      telemetry,
      timestamp: Date.now(),
    };
    exp.observations.push(obs);

    log.info(`[${experimentName}] Recorded observation on "${variantId}": reward=${reward.toFixed(2)}, latency=${telemetry.latencyMs || 0}ms`);
    return obs;
  }

  selectBestVariant(experimentName, policy = null) {
    const exp = this.experiments.get(experimentName);
    if (!exp) {
      throw new Error(`Experiment "${experimentName}" not found.`);
    }

    const chosenPolicy = policy || exp.config.explorationPolicy;
    let selected;

    if (chosenPolicy === 'thompson') {
      selected = exp.bandit.selectThompson();
    } else {
      selected = exp.bandit.selectBayesUCB(0.95);
    }

    log.info(`[${experimentName}] Selected variant "${selected.armId}" via ${chosenPolicy.toUpperCase()} (score: ${selected.score?.toFixed(3) || selected.sampledValue?.toFixed(3)})`);
    return selected;
  }

  getParetoFrontier(experimentName) {
    const exp = this.experiments.get(experimentName);
    if (!exp) {
      throw new Error(`Experiment "${experimentName}" not found.`);
    }

    const summary = exp.bandit.getDistributionSummary();
    const candidates = summary.map(arm => ({
      id: arm.id,
      accuracy: arm.mean,
      cost: arm.totalCost / Math.max(1, arm.pulls),
      latency: arm.avgLatencyMs || 50,
    }));

    const result = computeParetoFrontier(candidates);
    log.info(`[${experimentName}] Computed Pareto frontier: ${result.frontier.map(f => f.id).join(', ')}`);
    return result;
  }

  exportSummary(experimentName) {
    const exp = this.experiments.get(experimentName);
    if (!exp) {
      throw new Error(`Experiment "${experimentName}" not found.`);
    }

    const summary = exp.bandit.getDistributionSummary();
    const pareto = this.getParetoFrontier(experimentName);

    return {
      name: experimentName,
      status: exp.status,
      totalObservations: exp.observations.length,
      variants: summary,
      paretoFrontier: pareto.frontier.map(f => f.id),
      dominated: pareto.dominated.map(d => d.id),
      createdAt: exp.createdAt,
    };
  }
}

export default ExperimentTracker;
