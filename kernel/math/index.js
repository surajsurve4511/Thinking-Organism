/**
 * Thinking Organism 2.0 — Mathematical Substrate
 * 
 * Formal mathematical foundations of the AgentOS kernel:
 * 1. Multi-Armed Bandit (Basal Ganglia / Locus Coeruleus):
 *    - BayesianBandit, Bayes-UCB, Thompson sampling, Marsaglia-Tsang Gamma generator,
 *      Pareto frontier computation, and multi-objective scalarization.
 * 2. POMDP Engine (Thalamus & Bayesian Brain / Active Inference):
 *    - BeliefState, exact Bayesian belief updating, Shannon entropy,
 *      and BellmanValueEstimator for finite horizon planning under observation ambiguity.
 * 3. Hoare Logic & Invariant Checker (Cerebellum & ACC Metacognition):
 *    - HoareTriple, formal precondition/postcondition predicates,
 *      and AST/lexical loop termination and non-divergence analyzer.
 */

// 1. Multi-Armed Bandit & Pareto Optimization
export {
  BayesianBandit,
  ArmTelemetrySchema,
  logGamma,
  logBeta,
  regularizedIncompleteBeta,
  betaPdf,
  betaQuantile,
  sampleStandardNormal,
  sampleGamma,
  sampleBeta,
  dominates,
  computeParetoFrontier,
  scalarizeMultiObjective,
} from './bandit.js';

// 2. POMDP Engine & Belief States
export {
  BeliefState,
  BeliefDistributionSchema,
  BellmanValueEstimator,
} from './pomdp.js';

// 3. Hoare Logic, Invariants & Loop Termination
export {
  HoareTriple,
  HoarePredicate,
  createSchemaPredicate,
  createNumericBoundPredicate,
  createRelationalPredicate,
  evaluateHoareTriple,
  verifyTermination,
} from './invariants.js';

// 4. Continuous Calibration Tracker (aPFC Reality Monitoring)
export {
  Calibrator,
  PredictionSchema,
  RecordPredictionInputSchema,
  CalibrationBinSchema,
  ReliabilityDiagramSchema,
  DriftReportSchema,
  CalibrationStatusSchema,
  CalibrationReportSchema,
  CalibratorStateSchema,
  computeBrierScore,
  computeLogLoss,
  computeCalibrationBins,
  computeBrierDecomposition,
  computeKolmogorovSmirnov2Sample,
  computeCusumDrift,
  computeEwmaDrift,
} from './calibrator.js';

// 5. Mathematical Prover & Action Verifier (ACC / Cerebellar Comparator)
export {
  ActionProver,
  builtinPreconditions,
  builtinPostconditions,
  invariantTemplates,
  isConverging,
  convergenceRate,
  hasConverged,
  ProverSpec,
  ProverSpecSchema,
  VerificationResultSchema,
  VerificationItemResultSchema,
  InvariantItemResultSchema,
  BoundCheckResultSchema,
  ConvergenceCheckResultSchema,
  stableSum,
  clamp,
} from './prover.js';

// 6. Mathematical Action Ledger & Audit Substrate (Hippocampal / vmPFC Episodic Trace)
export {
  ActionLedger,
  LedgerEntrySchema,
  createLedgerEntry,
  generateUUID,
  deepFreeze,
  deepClone,
  RiskMetricsSchema,
  PreEvaluationSchema,
  GateThresholdsSchema,
  GateDecisionSchema,
  ExecutionResultSchema,
  PostVerificationSchema,
  CalibrationTrackingSchema,
  LedgerQueryFilterSchema,
} from './ledger.js';

// 7. Pre-Action Mathematical Evaluator (vmPFC Action Valuation Circuit)
export {
  ActionEvaluator,
  EvaluationSchema,
  EvaluatorConfigSchema,
  EstimateSchema,
  evaluate,
  calculateExpectedUtility,
  calculateRiskMetrics,
  calculateInformationValue,
  calculateShannonEntropy,
  calculateUncertainty,
  calculateSensitivity,
  calculateKellyCriterion,
  extractBetaParameters,
} from './evaluator.js';

// 8. Real-Time Action Monitor (ACC Vigilance & Concept Drift Sentinel)
export {
  ActionMonitor,
  WelfordAccumulator,
  MonitorConfig,
  AnomalySchema,
  DriftResult,
  CusumDetector,
  EwmaDetector,
  PageHinkleyDetector,
  RollingWindow,
} from './monitor.js';
export * as Monitor from './monitor.js';

// 9. Mathematical Optimizer & Resource Arbitrator (dlPFC / OFC Goal Allocation Loop)
export {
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
  ExplorationRecordSchema,
  CandidateMetricsSchema,
  MultiObjectiveOptionsSchema,
  SequentialDecisionConfigSchema,
  calculateKellyFraction,
  calculateTheoreticalOptimalExplorationRate,
  pearsonCorrelation,
} from './optimizer.js';

// 10. Go/No-Go Mathematical Decision Gate (Basal Ganglia Striatal Gating)
export {
  DecisionGate,
  GateConfigSchema,
  GateResultSchema,
  GateResultRuleSchema,
  GatePolicyEnum,
  GATE_POLICIES,
  CONSERVATIVE_GATE,
  MODERATE_GATE,
  PERMISSIVE_GATE,
  BudgetGate,
  RiskGate,
  ConfidenceGate,
  UtilityGate,
  CalibrationGate,
  EscalationGate,
  RateLimitGate,
  createBudgetGate,
  createRiskGate,
  createConfidenceGate,
  createUtilityGate,
  createCalibrationGate,
  createEscalationGate,
  createRateLimitGate,
  createRuleFromSpec,
} from './gate.js';

// Default export combining all mathematical modules
import * as Bandit from './bandit.js';
import * as POMDP from './pomdp.js';
import * as Invariants from './invariants.js';
import * as CalibratorModule from './calibrator.js';
import * as ProverModule from './prover.js';
import * as LedgerModule from './ledger.js';
import * as EvaluatorModule from './evaluator.js';
import * as MonitorModule from './monitor.js';
import * as OptimizerModule from './optimizer.js';
import * as GateModule from './gate.js';

export default {
  Bandit,
  POMDP,
  Invariants,
  Calibrator: CalibratorModule,
  Prover: ProverModule,
  Ledger: LedgerModule,
  Evaluator: EvaluatorModule,
  Monitor: MonitorModule,
  Optimizer: OptimizerModule,
  Gate: GateModule,
};



