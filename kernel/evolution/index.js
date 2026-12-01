/**
 * Thinking Organism 2.0 — Self-Evolution Subsystem Entry Point & Facade
 * 
 * Neuroscience Metaphor:
 * Modeled after neuroplasticity, cortical reorganization, synaptic consolidation,
 * and adaptive learning throughout the neocortical-hippocampal-striatal networks.
 * 
 * Subsystem Architecture:
 * 1. SelfArchitect (self-architect.js): Gödel Machine graph-rewriting with formal invariant proofs.
 * 2. SelfTaughtOptimizer (optimizer.js): STOP recursive self-improvement on code and heuristics.
 * 3. ExperimentTracker (experiment-tracker.js): Bayesian multi-armed bandit A/B experimentation and Pareto frontier tracking.
 * 4. SelfPlayEngine (self-play.js): Absolute Zero adversarial scenario generation and arena evaluation.
 */

import { SelfArchitect, ExecutionGraphSchema, GraphNodeSchema, GraphEdgeSchema } from './self-architect.js';
import { SelfTaughtOptimizer } from './optimizer.js';
import { ExperimentTracker } from './experiment-tracker.js';
import { SelfPlayEngine } from './self-play.js';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('EVOLUTION:FACADE');

export {
  SelfArchitect,
  ExecutionGraphSchema,
  GraphNodeSchema,
  GraphEdgeSchema,
  SelfTaughtOptimizer,
  ExperimentTracker,
  SelfPlayEngine,
};

export class Evolution {
  constructor(options = {}) {
    this.architect = new SelfArchitect(options.architectConfig || {});
    this.optimizer = new SelfTaughtOptimizer(options.optimizerConfig || {});
    this.tracker = new ExperimentTracker(options.trackerConfig || {});
    this.selfPlay = new SelfPlayEngine(options.selfPlayConfig || {});

    log.info('Evolution Subsystem fully instantiated across all 4 evolutionary pillars.');
  }

  async runEvolutionCycle(options = {}) {
    log.info('Initiating unified Self-Evolution Cycle...');
    const domain = options.domain || 'lead_intelligence';

    // 1. Generate adversarial scenarios via Absolute Zero self-play
    const scenarios = this.selfPlay.generateAdversarialScenarios(domain, options.scenarioCount || 3);

    // 2. Run arena evaluation
    const arenaReport = await this.selfPlay.evaluateOrganism(options.organism || {}, scenarios);

    // 3. Synthesize counterexamples from failures
    const counterexamples = this.selfPlay.synthesizeCounterexamples(arenaReport);

    // 4. STOP optimization on heuristics
    const optimizerSelfStats = this.optimizer.optimizeSelf();

    log.info(`Self-Evolution cycle complete: Survival rate ${(arenaReport.survivalRate * 100).toFixed(1)}%, Counterexamples: ${counterexamples.length}`);

    return {
      domain,
      survivalRate: arenaReport.survivalRate,
      scenariosTested: scenarios.length,
      counterexamplesSynthesized: counterexamples.length,
      counterexamples,
      optimizerStats: optimizerSelfStats,
    };
  }
}

export function createEvolution(options = {}) {
  return new Evolution(options);
}

export default {
  SelfArchitect,
  SelfTaughtOptimizer,
  ExperimentTracker,
  SelfPlayEngine,
  Evolution,
  createEvolution,
};
