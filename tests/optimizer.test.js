import test from 'node:test';
import assert from 'node:assert/strict';
import {
  StrategyOptimizer,
  ResourceAllocator,
  ExplorationTracker,
  MultiObjectiveOptimizer,
  SequentialDecisionOptimizer,
  ProbabilitySchema,
  StrategyConfigSchema,
  StrategyOptimizerConfigSchema,
  ResourceActionSchema,
  ResourceAllocationConstraintsSchema,
  calculateKellyFraction,
  calculateTheoreticalOptimalExplorationRate,
  pearsonCorrelation,
  clamp,
} from '../kernel/math/optimizer.js';
import { BeliefState } from '../kernel/math/pomdp.js';

test('Numerical Utilities: clamp, calculateKellyFraction, calculateTheoreticalOptimalExplorationRate, pearsonCorrelation', () => {
  // clamp
  assert.equal(clamp(0.5, 0, 1), 0.5);
  assert.equal(clamp(-0.2, 0, 1), 0);
  assert.equal(clamp(1.5, 0, 1), 1);
  assert.equal(clamp(NaN, 0, 1), 0);
  assert.equal(clamp('invalid', 0, 1), 0);

  // calculateKellyFraction: f* = (p * b - q) / b
  // Fair coin with 2:1 odds: p = 0.5, b = 2.0 -> (0.5 * 2 - 0.5) / 2 = 0.5 / 2 = 0.25
  const k1 = calculateKellyFraction(0.5, 2.0);
  assert.ok(Math.abs(k1 - 0.25) < 1e-6);

  // Negative edge: p = 0.4, b = 1.0 -> p * b - q = 0.4 - 0.6 = -0.2 <= 0 -> 0.0
  const k2 = calculateKellyFraction(0.4, 1.0);
  assert.equal(k2, 0.0);

  // Sure win: p = 1.0, b = 1.0 -> 1.0
  const k3 = calculateKellyFraction(1.0, 1.0);
  assert.equal(k3, 1.0);

  // calculateTheoreticalOptimalExplorationRate (Auer / Lai-Robbins)
  // For t = 0, K = 2 -> 1.0 (must explore all options)
  assert.equal(calculateTheoreticalOptimalExplorationRate(0, 2), 1.0);
  assert.equal(calculateTheoreticalOptimalExplorationRate(1, 2), 1.0);
  // For large t, rate decays toward 0
  const r100 = calculateTheoreticalOptimalExplorationRate(100, 3);
  const r1000 = calculateTheoreticalOptimalExplorationRate(1000, 3);
  assert.ok(r100 > r1000);
  assert.ok(r1000 > 0 && r1000 < 1);

  // K = 1 -> no exploration needed
  assert.equal(calculateTheoreticalOptimalExplorationRate(10, 1), 0.0);

  // pearsonCorrelation
  const x = [1, 2, 3, 4, 5];
  const y = [2, 4, 6, 8, 10]; // Perfect positive
  assert.ok(Math.abs(pearsonCorrelation(x, y) - 1.0) < 1e-6);

  const z = [10, 8, 6, 4, 2]; // Perfect negative
  assert.ok(Math.abs(pearsonCorrelation(x, z) - (-1.0)) < 1e-6);

  // Zero variance vector
  assert.equal(pearsonCorrelation([5, 5, 5], [1, 2, 3]), 0.0);
});

test('ExplorationTracker: record, rates, regret tracking, shouldExplore', () => {
  const tracker = new ExplorationTracker({ maxHistorySize: 100 });

  assert.equal(tracker.getExplorationRate(), 0.0);

  // Record 3 explorations and 7 exploitations
  tracker.record('strategy_A', true);
  tracker.record('strategy_A', false);
  tracker.record('strategy_B', true);
  tracker.record('strategy_A', false);
  tracker.record('strategy_B', false);
  tracker.record('strategy_A', false);
  tracker.record('strategy_C', true);
  tracker.record('strategy_A', false);
  tracker.record('strategy_A', false);
  tracker.record('strategy_A', false);

  assert.equal(tracker.totalCount, 10);
  assert.equal(tracker.exploreCount, 3);
  assert.equal(tracker.exploitCount, 7);
  assert.equal(tracker.getExplorationRate(), 0.3);

  // Sliding window rate (last 4 events: false, true, false, false, false -> 1 explore in 4 items = 0.25)
  const windowRate = tracker.getExplorationRate(4);
  assert.equal(windowRate, 0.25);

  // Regret tracking
  const reg1 = tracker.getRegret(0.9, 0.7);
  assert.ok(Math.abs(reg1 - 0.2) < 1e-6);
  assert.ok(Math.abs(tracker.cumulativeRegret - 0.2) < 1e-6);

  const reg2 = tracker.getRegret(0.8, 0.85); // Actual better than optimal benchmark -> 0 regret
  assert.equal(reg2, 0.0);
  assert.ok(Math.abs(tracker.cumulativeRegret - 0.2) < 1e-6);

  const regretStats = tracker.getCumulativeRegret();
  assert.equal(regretStats.totalSteps, 2);
  assert.ok(Math.abs(regretStats.averageRegret - 0.1) < 1e-6);

  // shouldExplore with deterministic 0 or 1
  assert.equal(tracker.shouldExplore(0.0), false);
  assert.equal(tracker.shouldExplore(1.0), true);

  // Reset
  tracker.reset();
  assert.equal(tracker.totalCount, 0);
  assert.equal(tracker.cumulativeRegret, 0.0);
});

test('StrategyOptimizer: registration, Thompson, Bayes-UCB, Softmax, Epsilon-greedy, Recommendation', () => {
  const optimizer = new StrategyOptimizer({
    name: 'TestOptimizer',
    selectionMethod: 'thompson',
    epsilon: 0.2,
    temperature: 0.5,
  });

  // Register strategies
  optimizer.addStrategy('fast_draft', { priorAlpha: 3, priorBeta: 1, cost: 5 });
  optimizer.addStrategy('deep_thought', { priorAlpha: 1, priorBeta: 1, cost: 20 });
  optimizer.addStrategy('web_search', { priorAlpha: 2, priorBeta: 2, cost: 10 });

  // Select strategy with Thompson
  const thompsonChoice = optimizer.selectStrategy({ method: 'thompson' });
  assert.ok(['fast_draft', 'deep_thought', 'web_search'].includes(thompsonChoice.strategy));
  assert.equal(thompsonChoice.method, 'thompson');
  assert.ok(typeof thompsonChoice.isExploration === 'boolean');
  assert.ok(thompsonChoice.expectedReward >= 0 && thompsonChoice.expectedReward <= 1);
  assert.ok(thompsonChoice.confidenceInterval[0] <= thompsonChoice.confidenceInterval[1]);

  // Select with Bayes-UCB
  const ucbChoice = optimizer.selectStrategy({ method: 'bayes_ucb', ucbQuantile: 0.95 });
  assert.ok(['fast_draft', 'deep_thought', 'web_search'].includes(ucbChoice.strategy));
  assert.equal(ucbChoice.method, 'bayes_ucb');

  // Select with Softmax
  const softmaxChoice = optimizer.selectStrategy({ method: 'softmax', temperature: 0.1 });
  assert.ok(['fast_draft', 'deep_thought', 'web_search'].includes(softmaxChoice.strategy));
  assert.equal(softmaxChoice.method, 'softmax');

  // Select with Epsilon-Greedy
  const greedyChoice = optimizer.selectStrategy({ method: 'epsilon_greedy', epsilon: 0.0 });
  // fast_draft has alpha=3, beta=1 -> mean = 0.75, highest among priors
  assert.equal(greedyChoice.strategy, 'fast_draft');
  assert.equal(greedyChoice.isExploration, false);

  // Record outcomes
  optimizer.recordOutcome('fast_draft', 1.0, { latencyMs: 150, cost: 5 });
  optimizer.recordOutcome('fast_draft', 1.0, { latencyMs: 140, cost: 5 });
  optimizer.recordOutcome('deep_thought', 0.2, { latencyMs: 500, cost: 20 });

  // Get Recommendation
  const rec = optimizer.getRecommendation();
  assert.equal(rec.recommendedStrategy, 'fast_draft');
  assert.ok(rec.expectedReward > 0.7);
  assert.ok(rec.confidence > 0 && rec.confidence <= 1);
  assert.equal(rec.allStrategies.length, 3);

  // Exploration stats
  const stats = optimizer.getExplorationStats();
  assert.ok(stats.totalPulls >= 3);
  assert.ok(stats.strategyEntropyBits >= 0);
  assert.ok(stats.normalizedEntropy >= 0 && stats.normalizedEntropy <= 1);
  assert.ok(stats.strategyDistribution['fast_draft'] > 0);
});

test('ResourceAllocator: Fractional Knapsack, Constraints, and Water-Filling', () => {
  const allocator = new ResourceAllocator();

  const actions = [
    { id: 'act_1', cost: 50, expectedUtility: 100, minAllocation: 10, maxAllocation: 50 }, // eff = 2.0
    { id: 'act_2', cost: 40, expectedUtility: 60, minAllocation: 0, maxAllocation: 40 },   // eff = 1.5
    { id: 'act_3', cost: 100, expectedUtility: 80, minAllocation: 0, maxAllocation: 100 }, // eff = 0.8
  ];

  // Budget = 70.
  // Phase 1: minAllocation for act_1 is 10. Remaining budget = 60.
  // Phase 2: act_1 has highest efficiency (2.0), takes remaining capacity (40) -> total 50. Remaining budget = 20.
  // act_2 is next highest (1.5), takes 20 out of 40 capacity.
  // act_3 gets 0.
  const result = allocator.allocate(actions, 70, { method: 'fractional_knapsack' });

  assert.equal(result.totalAllocated, 70);
  assert.equal(result.unallocatedBudget, 0);
  assert.equal(result.allocations['act_1'], 50);
  assert.equal(result.allocations['act_2'], 20);
  assert.equal(result.allocations['act_3'], 0);
  assert.ok(result.expectedTotalUtility > 100);

  // Test budget deficit for minimums
  const deficitResult = allocator.allocate(actions, 5, { method: 'fractional_knapsack' });
  // act_1 had min 10, but only 5 available -> scaled to 5
  assert.equal(deficitResult.totalAllocated, 5);
  assert.equal(deficitResult.allocations['act_1'], 5);

  // Test dependency constraint
  const dependentActions = [
    { id: 'step_A', cost: 30, expectedUtility: 40, minAllocation: 10 },
    { id: 'step_B', cost: 30, expectedUtility: 80, minAllocation: 10, dependencies: ['step_A'] },
    { id: 'step_C', cost: 20, expectedUtility: 50, dependencies: ['missing_parent'] },
  ];

  const depResult = allocator.allocate(dependentActions, 50, { method: 'fractional_knapsack' });
  // step_C depends on missing_parent -> must receive 0
  assert.equal(depResult.allocations['step_C'], 0);
  // step_A and step_B get funded
  assert.ok(depResult.allocations['step_A'] > 0);
  assert.ok(depResult.allocations['step_B'] > 0);
});

test('ResourceAllocator: Kelly Criterion Sizing Mode', () => {
  const allocator = new ResourceAllocator();

  const actions = [
    // p = 0.7, b = 2.0 -> Kelly fraction = (0.7 * 2 - 0.3) / 2 = 1.1 / 2 = 0.55
    { id: 'high_edge', cost: 100, probability: 0.7, payoutOdds: 2.0 },
    // p = 0.4, b = 1.0 -> negative edge -> Kelly fraction = 0
    { id: 'negative_edge', cost: 100, probability: 0.4, payoutOdds: 1.0 },
    // p = 0.6, b = 1.5 -> (0.6 * 1.5 - 0.4) / 1.5 = 0.5 / 1.5 = 0.333
    { id: 'moderate_edge', cost: 100, probability: 0.6, payoutOdds: 1.5 },
  ];

  const result = allocator.allocate(actions, 100, { method: 'kelly', kellyScale: 0.5 });

  assert.equal(result.allocations['negative_edge'], 0);
  assert.ok(result.allocations['high_edge'] > result.allocations['moderate_edge']);
  assert.ok(result.totalAllocated <= 100);
});

test('MultiObjectiveOptimizer: Pareto Frontier, Scalarization, and Trade-off Analysis', () => {
  const mo = new MultiObjectiveOptimizer({
    objectives: { accuracy: 'max', cost: 'min', latency: 'min' },
    weights: { accuracy: 0.6, cost: 0.2, latency: 0.2 },
  });

  // Candidate A: High accuracy, high cost, high latency
  mo.addCandidate('model_flagship', { accuracy: 0.95, cost: 0.05, latency: 800 });
  // Candidate B: Fast, low cost, moderate accuracy
  mo.addCandidate('model_fast', { accuracy: 0.85, cost: 0.005, latency: 100 });
  // Candidate C: Dominated by B (worse in all metrics)
  mo.addCandidate('model_inferior', { accuracy: 0.80, cost: 0.01, latency: 200 });
  // Candidate D: Balanced
  mo.addCandidate('model_balanced', { accuracy: 0.90, cost: 0.02, latency: 300 });

  // 1. Pareto Frontier
  const { frontier, dominated } = mo.getParetoFrontier();
  const frontierNames = frontier.map(c => c.name);
  const dominatedNames = dominated.map(c => c.name);

  assert.ok(frontierNames.includes('model_flagship'));
  assert.ok(frontierNames.includes('model_fast'));
  assert.ok(frontierNames.includes('model_balanced'));
  assert.ok(dominatedNames.includes('model_inferior'));

  // 2. Scalarization Optimization
  const optResult = mo.optimize();
  assert.ok(optResult.bestCandidate);
  assert.equal(optResult.rankedCandidates.length, 4);
  assert.ok(optResult.rankedCandidates[0].score >= optResult.rankedCandidates[1].score);

  // 3. Trade-off Analysis
  const tradeoff = mo.getTradeoffAnalysis();
  assert.ok(tradeoff.kneePoint);
  assert.ok(tradeoff.pairwiseTradeoffs.length > 0);
  assert.ok(tradeoff.conflictMatrix['accuracy']);
  assert.ok(tradeoff.conflictMatrix['cost']);
});

test('SequentialDecisionOptimizer: POMDP Planning, Bayesian Belief Updates, and Value of Information', () => {
  // Simple 2-state diagnostic problem:
  // States: 'healthy', 'infected'
  // Actions: 'inspect' (information gathering), 'treat' (curative), 'wait' (idle)
  // Observations: 'pos' (symptom detected), 'neg' (clean)
  const optimizer = new SequentialDecisionOptimizer({
    states: ['healthy', 'infected'],
    actions: ['inspect', 'treat', 'wait'],
    observations: ['pos', 'neg'],
    transitionMatrix: {
      inspect: { healthy: { healthy: 1.0, infected: 0.0 }, infected: { healthy: 0.0, infected: 1.0 } },
      treat: { healthy: { healthy: 1.0, infected: 0.0 }, infected: { healthy: 0.9, infected: 0.1 } },
      wait: { healthy: { healthy: 0.95, infected: 0.05 }, infected: { healthy: 0.0, infected: 1.0 } },
    },
    observationModel: {
      inspect: { healthy: { pos: 0.05, neg: 0.95 }, infected: { pos: 0.90, neg: 0.10 } },
      treat: { healthy: { pos: 0.1, neg: 0.9 }, infected: { pos: 0.5, neg: 0.5 } },
      wait: { healthy: { pos: 0.1, neg: 0.9 }, infected: { pos: 0.8, neg: 0.2 } },
    },
    rewardModel: {
      inspect: { healthy: -2, infected: -2 },
      treat: { healthy: -5, infected: 10 },
      wait: { healthy: 5, infected: -20 },
    },
    discount: 0.9,
  });

  // Initial belief: 50% healthy, 50% infected (maximum entropy = 1.0 bit)
  const initialBelief = new BeliefState({
    states: ['healthy', 'infected'],
    probabilities: { healthy: 0.5, infected: 0.5 },
  });

  // 1. Information Gain for 'inspect' vs 'wait'
  const infoInspect = optimizer.getInfoGain('inspect', initialBelief);
  const infoWait = optimizer.getInfoGain('wait', initialBelief);

  assert.ok(infoInspect.priorEntropy > 0.99); // ~1.0 bit
  assert.ok(infoInspect.informationGain > 0.3); // High informative value
  assert.ok(infoInspect.informationGain > infoWait.informationGain);

  // 2. Value of Information (VOI)
  const voi = optimizer.getValueOfInformation(['inspect', 'treat', 'wait'], initialBelief);
  assert.equal(voi.mostInformativeAction, 'inspect');
  assert.ok(voi.actionAnalysis.length === 3);

  // 3. Plan lookahead
  const plan = optimizer.plan(initialBelief, 2);
  assert.ok(plan.bestAction);
  assert.ok(plan.contingencyPlan.length > 0);

  // 4. Update Belief
  const updatedBelief = optimizer.updateBelief('inspect', 'pos');
  assert.ok(updatedBelief.probabilityOf('infected') > 0.85); // High posterior infection probability
});
