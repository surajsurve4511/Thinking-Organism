/**
 * @file index.js
 * @description Cerebellum Subsystem Entry Point — Thinking Organism 2.0 AgentOS Kernel
 * 
 * Neuroscience Metaphor:
 * The Cerebellum contains over 50% of all neurons in the human brain despite occupying
 * only 10% of total brain volume. It coordinates voluntary motor commands, procedural
 * motor learning, error-driven plasticity (sensorimotor adaptation via climbing fibers),
 * and forward internal simulations (efference copy).
 * In the AgentOS kernel, the Cerebellum module automates cognitive operations into
 * hardened, deterministic zero-token native tools, verifies them adversarially,
 * maintains their execution registry, and heals them autonomously when runtime errors occur.
 * 
 * Subsystem Components:
 * - Compiler (compiler.js): JIT tool synthesis, contracts, multi-language, DSPy prompt optimization.
 * - Mutation (mutation.js): Self-healing engine, Reflexion experience logs, atomic rollback, cascading repair.
 * - Verifier (verifier.js): Dual-brain adversarial red-teaming, property-based testing, formal invariants, Agent-as-a-Judge.
 * - Sandbox (sandbox.js): Dual-mode (process/VM) isolated runtime, resource limits, telemetry, typed errors.
 * - Registry (registry.js): Persistent tool catalog, semantic TF-IDF search, version history, dependency DAG, usage statistics.
 */

// 1. Compiler
export {
  compileTool,
  compileAndRegister,
  getPromptOptimizerStats,
  resetPromptOptimizer,
  selectBestPromptVariant,
  PROMPT_VARIANTS
} from './compiler.js';

// 2. Mutation
export {
  healTool,
  getExperienceLogs,
  recordExperienceLog,
  getMutationLineage
} from './mutation.js';

// 3. Verifier
export {
  redTeamVerifyTool,
  formalVerify,
  generatePropertyInputs,
  runPropertyBasedTests,
  runAgentJudge,
  BASELINE_FUZZ_VECTORS
} from './verifier.js';

// 4. Sandbox
export {
  executeInSandbox,
  categorizeError,
  createCategorizedError
} from './sandbox.js';

// 5. Registry
export {
  hasTool,
  getTool,
  getToolMetadata,
  getToolHistory,
  listTools,
  getToolDependencies,
  getToolDependents,
  getDependencyGraph,
  updateToolUsage,
  executeTool,
  registerTool,
  unregisterTool,
  findToolByDescription,
  loadRegistryIndex,
  saveRegistryIndex,
  DEFAULT_TOOLS_DIR
} from './registry.js';

import * as compiler from './compiler.js';
import * as mutation from './mutation.js';
import * as verifier from './verifier.js';
import * as sandbox from './sandbox.js';
import * as registry from './registry.js';

/**
 * Unified Cerebellum Subsystem Facade
 */
export const Cerebellum = {
  // Compiler
  compileTool: compiler.compileTool,
  compileAndRegister: compiler.compileAndRegister,
  getPromptOptimizerStats: compiler.getPromptOptimizerStats,
  resetPromptOptimizer: compiler.resetPromptOptimizer,
  selectBestPromptVariant: compiler.selectBestPromptVariant,
  PROMPT_VARIANTS: compiler.PROMPT_VARIANTS,

  // Mutation & Self-Healing
  healTool: mutation.healTool,
  getExperienceLogs: mutation.getExperienceLogs,
  recordExperienceLog: mutation.recordExperienceLog,
  getMutationLineage: mutation.getMutationLineage,

  // Verifier & Security
  redTeamVerifyTool: verifier.redTeamVerifyTool,
  formalVerify: verifier.formalVerify,
  generatePropertyInputs: verifier.generatePropertyInputs,
  runPropertyBasedTests: verifier.runPropertyBasedTests,
  runAgentJudge: verifier.runAgentJudge,
  BASELINE_FUZZ_VECTORS: verifier.BASELINE_FUZZ_VECTORS,

  // Sandbox & Execution Isolation
  executeInSandbox: sandbox.executeInSandbox,
  categorizeError: sandbox.categorizeError,
  createCategorizedError: sandbox.createCategorizedError,

  // Tool Registry & Catalog
  hasTool: registry.hasTool,
  getTool: registry.getTool,
  getToolMetadata: registry.getToolMetadata,
  getToolHistory: registry.getToolHistory,
  listTools: registry.listTools,
  getToolDependencies: registry.getToolDependencies,
  getToolDependents: registry.getToolDependents,
  getDependencyGraph: registry.getDependencyGraph,
  updateToolUsage: registry.updateToolUsage,
  executeTool: registry.executeTool,
  registerTool: registry.registerTool,
  unregisterTool: registry.unregisterTool,
  findToolByDescription: registry.findToolByDescription,
  loadRegistryIndex: registry.loadRegistryIndex,
  saveRegistryIndex: registry.saveRegistryIndex,
  DEFAULT_TOOLS_DIR: registry.DEFAULT_TOOLS_DIR
};

export default Cerebellum;
