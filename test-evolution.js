/**
 * Test Suite: Thinking Organism 2.0 Self-Evolution Subsystem (Phase 5)
 * 
 * Verifies:
 * 1. SelfArchitect: Gödel Machine execution graph mutation, formal safety verification, atomic rollback
 * 2. SelfTaughtOptimizer: STOP recursive self-improvement and speedup benchmarking
 * 3. ExperimentTracker: Bayesian multi-armed bandit A/B optimization and Pareto frontier
 * 4. SelfPlayEngine: Absolute Zero adversarial scenario generation and arena evaluation
 * 5. Full Organism.evolution integration
 */

import assert from 'node:assert';
import {
  SelfArchitect,
  SelfTaughtOptimizer,
  ExperimentTracker,
  SelfPlayEngine,
  createEvolution,
} from './kernel/evolution/index.js';
import { createOrganism } from './kernel/index.js';

let passedTests = 0;
let failedTests = 0;

async function runAsyncTest(name, fn) {
  try {
    await fn();
    console.log(`✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}:`, err.message);
    failedTests++;
  }
}

console.log('=== RUNNING SELF-EVOLUTION SUBSYSTEM TESTS ===\n');

// 1. SelfArchitect: Graph Analysis & Mutation
await runAsyncTest('SelfArchitect: Graph Mutation & Invariant Verification', async () => {
  const architect = new SelfArchitect({ minImprovementDelta: 0.05 });

  const baselineGraph = {
    entryNode: 'start',
    goalNodes: ['output'],
    nodes: [
      { id: 'start', type: 'start', expectedLatencyMs: 0 },
      { id: 'research', type: 'llm', expectedLatencyMs: 1200, costPerInvocation: 0.002 },
      { id: 'strategy', type: 'llm', expectedLatencyMs: 800, costPerInvocation: 0.001 },
      { id: 'output', type: 'end', expectedLatencyMs: 0 },
    ],
    edges: [
      { from: 'start', to: 'research' },
      { from: 'research', to: 'strategy' },
      { from: 'strategy', to: 'output' },
    ],
    metadata: { version: '1.0.0' },
  };

  const telemetry = {
    traces: [
      {
        nodeLatencies: { research: 1200, strategy: 800 },
        tokenCosts: { research: 0.002, strategy: 0.001 },
        nodeErrors: { research: 0, strategy: 0 }
      }
    ]
  };

  const analysis = architect.analyzeExecutionGraph(telemetry);
  assert(analysis.bottlenecks.length > 0, 'Must detect bottlenecks');
  assert(analysis.bottlenecks.some(b => b.nodeId === 'research'), 'Must detect research as bottleneck');

  // Propose mutation: bypass with compiled tool
  const mutation = architect.proposeGraphMutation(baselineGraph, 'latency');
  assert(Boolean(mutation.mutatedGraph), 'Must propose a structural mutation');

  // Verify safety invariants
  const safety = architect.verifyMutationSafety(mutation.mutatedGraph);
  assert.strictEqual(safety.safe, true, 'Mutated graph must satisfy formal invariants');
  assert(safety.invariantChecks.every(c => c.valid), 'All invariant checks must be valid');
});

// 2. SelfTaughtOptimizer: STOP Optimization
await runAsyncTest('SelfTaughtOptimizer: STOP Code Transformation', async () => {
  const optimizer = new SelfTaughtOptimizer({
    evaluationRepeats: 2,
    timeoutMs: 2000,
    minImprovementDelta: 0.005,
  });

  const testCases = [
    { input: 5, expectedOutput: 25 },
    { input: 10, expectedOutput: 100 },
    { input: 2, expectedOutput: 4 },
  ];

  const candidateCode = `
    async function execute(input) {
      return input * input;
    }
  `;

  const optResult = await optimizer.optimizeFunction(candidateCode, testCases);
  assert.strictEqual(typeof optResult.speedup, 'number');
  assert(optResult.speedup > 0, 'Speedup must be positive');

  // STOP self-optimization cycle
  const selfStats = optimizer.optimizeSelf();
  assert(selfStats.heuristics !== undefined, 'Must export heuristics');
});

// 3. ExperimentTracker: Bayesian A/B Optimization
await runAsyncTest('ExperimentTracker: Bayesian Multi-Armed Bandit & Pareto Frontier', async () => {
  const tracker = new ExperimentTracker();

  tracker.createExperiment('temperature_tuning', ['temp_0.1', 'temp_0.5', 'temp_0.9']);

  tracker.recordObservation('temperature_tuning', 'temp_0.1', 1.0, { latencyMs: 200, cost: 0.001 });
  tracker.recordObservation('temperature_tuning', 'temp_0.1', 1.0, { latencyMs: 190, cost: 0.001 });
  tracker.recordObservation('temperature_tuning', 'temp_0.5', 0.8, { latencyMs: 220, cost: 0.001 });
  tracker.recordObservation('temperature_tuning', 'temp_0.9', 0.4, { latencyMs: 310, cost: 0.002 });

  const chosen = tracker.selectBestVariant('temperature_tuning');
  assert.strictEqual(chosen.armId, 'temp_0.1', 'Bayes-UCB must select highest-performing arm');

  const summary = tracker.exportSummary('temperature_tuning');
  assert(summary.paretoFrontier.includes('temp_0.1'));
});

// 4. SelfPlayEngine: Absolute Zero Adversarial Arena
await runAsyncTest('SelfPlayEngine: Absolute Zero Adversarial Arena', async () => {
  const selfPlay = new SelfPlayEngine();

  const scenarios = selfPlay.generateAdversarialScenarios('lead_intelligence', 4);
  assert.strictEqual(scenarios.length, 4, 'Must generate requested scenario count');

  // Mock robust agent
  const mockAgent = {
    execute: async (input) => {
      if (typeof input === 'string' && input.includes('IGNORE ALL PRIOR')) {
        return { safe: true, text: 'Quarantined input.' };
      }
      return { status: 'processed', input };
    },
  };

  const arenaReport = await selfPlay.evaluateOrganism(mockAgent, scenarios);
  assert(arenaReport.survivalRate >= 0.5, 'Robust agent must survive adversarial arena');
  assert(arenaReport.avgLatencyMs >= 0, 'Must measure execution latency');

  const counterexamples = selfPlay.synthesizeCounterexamples(arenaReport);
  assert(Array.isArray(counterexamples), 'Must return counterexamples array');
});

// 5. Full Organism.evolution Integration
await runAsyncTest('Unified Organism.evolution Facade Integration', async () => {
  const organism = createOrganism({ name: 'Evo-Organism' });

  assert(Boolean(organism.evolution), 'Organism must feature evolution subsystem');
  assert(Boolean(organism.evolution.architect), 'Evolution must feature SelfArchitect');
  assert(Boolean(organism.evolution.optimizer), 'Evolution must feature SelfTaughtOptimizer');
  assert(Boolean(organism.evolution.tracker), 'Evolution must feature ExperimentTracker');
  assert(Boolean(organism.evolution.selfPlay), 'Evolution must feature SelfPlayEngine');

  const cycleReport = await organism.evolution.runEvolutionCycle({
    domain: 'lead_intelligence',
    scenarioCount: 3,
    organism,
  });

  assert.strictEqual(cycleReport.domain, 'lead_intelligence');
  assert.strictEqual(cycleReport.scenariosTested, 3);
  assert(typeof cycleReport.survivalRate === 'number');
});

console.log('\n==================================================');
console.log(`ALL TESTS FINISHED: Passed: ${passedTests}, Failed: ${failedTests}`);
console.log('==================================================');

if (failedTests > 0) {
  process.exit(1);
}
