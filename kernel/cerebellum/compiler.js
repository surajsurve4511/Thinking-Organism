/**
 * @file compiler.js
 * @description Cerebellum Generalized JIT Tool Compiler
 * 
 * Neuroscience Metaphor:
 * Modeled after the Corticopontocerebellar Pathway and Motor Program Compilation.
 * The cerebral cortex conceptualizes intentional actions and cognitive goals,
 * which are relayed via pontine nuclei to the cerebellum. The cerebellum compiles
 * these high-level, token-heavy cognitive intents into compact, high-velocity,
 * zero-token native motor programs. Once compiled, execution is automatic, ballistic,
 * and consumes zero conscious cognitive capacity.
 * 
 * Research Basis:
 * - Program Synthesis via Input/Output Inductive Specification: Given empirical examples,
 *   synthesizes verifiable deterministic code modules.
 * - DSPy-Style Prompt Optimization: Implements multi-armed bandit (UCB1) optimization across
 *   diverse prompt instruction architectures, continuously reinforcing prompt variants
 *   with the highest empirical compilation pass rates.
 * - Formal Contracts (Design by Contract): Enforces precondition validation and postcondition
 *   guarantees to ensure mathematical correctness and safety across all inputs.
 * - Multi-Language Compilation Targets: Abstracted target architecture (JavaScript, Python, Shell).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateCode } from '../../src/shared/codex.js';
import { executeInSandbox } from './sandbox.js';
import { redTeamVerifyTool } from './verifier.js';
import { registerTool, DEFAULT_TOOLS_DIR } from './registry.js';
import { CAPABILITIES } from '../../src/security/capabilities.js';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('CEREBELLUM:COMPILER');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STATS_FILE = path.join(DEFAULT_TOOLS_DIR, 'prompt_optimizer_stats.json');

/**
 * Catalog of DSPy prompt variants for JIT tool synthesis.
 */
export const PROMPT_VARIANTS = {
  variant_standard: {
    id: 'variant_standard',
    name: 'Standard Morphic JIT',
    description: 'Concise direct synthesis with graceful edge-case handling.',
    getSystemPrompt: (lang = 'javascript') => `You are the Cerebellum JIT Compiler. Convert recurring cognitive tasks into high-performance, deterministic ${lang} modules.
Rules:
1. Provide ONLY pure executable ${lang} code. No markdown fences, no explanatory comments or preamble.
2. For JavaScript: define an 'async function execute(input)' that takes 'input' and returns the result.
3. Code must be completely self-contained, fast, and free of external non-standard dependencies.
4. Must handle edge cases, null/undefined inputs gracefully without crashing.`
  },

  variant_defensive: {
    id: 'variant_defensive',
    name: 'Defensive Invariant Hardening',
    description: 'Prioritizes extreme null-safety, boundary checks, and robust fallbacks.',
    getSystemPrompt: (lang = 'javascript') => `You are the Cerebellum Defensive JIT Compiler. Your goal is to synthesize bulletproof, resilient code.
Rules:
1. Provide ONLY pure executable ${lang} code. No markdown fences, no conversational text.
2. Must define an 'async function execute(input)' that returns the deterministic result.
3. DEFENSIVE CODING: Check types, handle empty arrays, empty objects, unexpected types, and deeply nested nulls.
4. Ensure 100% pure execution with zero side-effects and no mutation of input arguments.`
  },

  variant_contract: {
    id: 'variant_contract',
    name: 'Contract-Driven Verification',
    description: 'Enforces Hoare-logic preconditions and postcondition assertions.',
    getSystemPrompt: (lang = 'javascript') => `You are the Cerebellum Contract-Driven Compiler. Your mission is to write mathematically sound code satisfying formal specifications.
Rules:
1. Output ONLY pure ${lang} code without markdown or explanations.
2. Must export 'async function execute(input)'.
3. Validate all specified PRECONDITIONS at function entry.
4. Verify all specified POSTCONDITIONS before returning the result.
5. Never throw unhandled exceptions on invalid inputs; return structured default/error fallback objects.`
  },

  variant_functional: {
    id: 'variant_functional',
    name: 'Pure Functional Transformation',
    description: 'Enforces pure immutable transformations and declarative structures.',
    getSystemPrompt: (lang = 'javascript') => `You are the Cerebellum Functional JIT Compiler. Synthesize pure, stateless, deterministic transformation routines.
Rules:
1. Output ONLY pure ${lang} code. No markdown fences.
2. Must export 'async function execute(input)'.
3. Implement pure transformations without mutable global variables or state accumulation.
4. Ensure predictable, reproducible output for identical inputs.`
  }
};

/**
 * Load prompt optimizer stats from disk or initialize default bandit state.
 * 
 * @returns {Record<string, { attempts: number, successes: number, failures: number, winRate: number }>}
 */
export function getPromptOptimizerStats() {
  if (fs.existsSync(STATS_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'));
    } catch (_) {}
  }

  const defaultStats = {};
  for (const key of Object.keys(PROMPT_VARIANTS)) {
    defaultStats[key] = { attempts: 0, successes: 0, failures: 0, winRate: 1.0 };
  }
  return defaultStats;
}

/**
 * Persist optimizer stats.
 * 
 * @param {Record<string, Object>} stats
 */
function savePromptOptimizerStats(stats) {
  try {
    fs.writeFileSync(STATS_FILE, JSON.stringify(stats, null, 2), 'utf8');
  } catch (err) {
    log.warn(`Failed to save prompt optimizer stats: ${err.message}`);
  }
}

/**
 * Reset prompt optimizer statistics.
 */
export function resetPromptOptimizer() {
  const defaultStats = {};
  for (const key of Object.keys(PROMPT_VARIANTS)) {
    defaultStats[key] = { attempts: 0, successes: 0, failures: 0, winRate: 1.0 };
  }
  savePromptOptimizerStats(defaultStats);
  return defaultStats;
}

/**
 * Select the best prompt variant using UCB1 Multi-Armed Bandit algorithm.
 * 
 * @param {string} [preferredVariant] - Optional explicit override
 * @returns {string} Selected variant ID
 */
export function selectBestPromptVariant(preferredVariant) {
  if (preferredVariant && PROMPT_VARIANTS[preferredVariant]) {
    return preferredVariant;
  }

  const stats = getPromptOptimizerStats();
  const variantKeys = Object.keys(PROMPT_VARIANTS);

  // 1. Exploration phase: try any variant with 0 attempts
  for (const key of variantKeys) {
    if (!stats[key] || stats[key].attempts === 0) {
      return key;
    }
  }

  // 2. Exploitation with UCB1 exploration bonus
  const totalAttempts = variantKeys.reduce((acc, k) => acc + (stats[k]?.attempts || 0), 0);
  const explorationWeight = 1.414; // sqrt(2) standard UCB constant

  let bestVariant = variantKeys[0];
  let bestScore = -Infinity;

  for (const key of variantKeys) {
    const s = stats[key];
    const winRate = s.successes / s.attempts;
    const ucbBonus = explorationWeight * Math.sqrt(Math.log(totalAttempts) / s.attempts);
    const score = winRate + ucbBonus;

    if (score > bestScore) {
      bestScore = score;
      bestVariant = key;
    }
  }

  return bestVariant;
}

/**
 * Record outcome of a prompt variant trial in the bandit optimizer.
 * 
 * @param {string} variantId
 * @param {boolean} success
 */
function recordVariantOutcome(variantId, success) {
  const stats = getPromptOptimizerStats();
  if (!stats[variantId]) {
    stats[variantId] = { attempts: 0, successes: 0, failures: 0, winRate: 0 };
  }

  stats[variantId].attempts += 1;
  if (success) {
    stats[variantId].successes += 1;
  } else {
    stats[variantId].failures += 1;
  }
  stats[variantId].winRate = Number((stats[variantId].successes / stats[variantId].attempts).toFixed(4));

  savePromptOptimizerStats(stats);
  log.info(`Updated DSPy Prompt Optimizer: [${variantId}] winRate=${(stats[variantId].winRate * 100).toFixed(1)}% (${stats[variantId].successes}/${stats[variantId].attempts})`);
}

/**
 * Distills a cognitive task into a native deterministic tool.
 * 
 * @param {Object} options
 * @param {string} options.toolName - Unique identifier for the compiled tool
 * @param {string} options.taskDescription - Human readable purpose
 * @param {Array<{ input: any, expectedOutput?: any }>} options.examples - Known input/output pairs
 * @param {Array<string|{ name: string, check: string }>} [options.preconditions=[]] - Formal preconditions
 * @param {Array<string|{ name: string, check: string }>} [options.postconditions=[]] - Formal postconditions
 * @param {'javascript'|'python'|'shell'} [options.language='javascript'] - Target language
 * @param {number} [options.maxAttempts=3] - Self-correction attempts
 * @param {string[]} [options.allowedCapabilities] - Firewall capability limits
 * @param {any} [options.inputSchema] - Optional input schema for property-based testing
 * @param {any} [options.outputSchema] - Optional output schema for property-based testing
 * @param {Object} [options.constraints] - Static verification constraints
 * @param {boolean} [options.useAgentJudge=false] - Whether to spawn Agent-as-a-Judge
 * @param {string} [options.promptVariant] - Override specific prompt variant
 * @param {'process'|'vm'} [options.isolation='process'] - Execution sandbox isolation mode
 * @param {boolean} [options.autoRegister=false] - Automatically register in tool registry on success
 * @param {string[]} [options.dependsOn=[]] - Declared tool dependencies
 * @param {string} [options.toolsDir] - Compiled tools storage directory
 * @returns {Promise<{
 *   success: boolean,
 *   toolName: string,
 *   code: string,
 *   language: string,
 *   attempts: number,
 *   promptVariant: string,
 *   error?: string,
 *   registration?: any
 * }>}
 */
export async function compileTool({
  toolName,
  taskDescription,
  examples,
  preconditions = [],
  postconditions = [],
  language = 'javascript',
  maxAttempts = 3,
  allowedCapabilities = [CAPABILITIES.PURE_COMPUTE],
  inputSchema,
  outputSchema,
  constraints = {},
  useAgentJudge = false,
  promptVariant,
  isolation = 'process',
  autoRegister = false,
  dependsOn = [],
  toolsDir
}) {
  log.info(`Initiating Cerebellar JIT compilation for tool: "${toolName}" (target: ${language})`);

  const activeVariantId = selectBestPromptVariant(promptVariant);
  const variant = PROMPT_VARIANTS[activeVariantId] || PROMPT_VARIANTS.variant_standard;
  log.info(`Using DSPy Prompt Optimizer Variant: [${variant.id}] - ${variant.name}`);

  let lastError = null;
  let codeCandidate = '';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    log.info(`Compilation attempt ${attempt}/${maxAttempts} for "${toolName}"`);

    const systemPrompt = variant.getSystemPrompt(language);

    // Format formal contract specifications for prompt
    const contractNotice = (preconditions.length > 0 || postconditions.length > 0)
      ? `\nFormal Contracts to Enforce:\nPreconditions: ${JSON.stringify(preconditions, null, 2)}\nPostconditions: ${JSON.stringify(postconditions, null, 2)}`
      : '';

    const userPrompt = `
Task: ${taskDescription}
Tool Name: ${toolName}
Target Language: ${language}
${contractNotice}

Input/Output Examples to satisfy:
${JSON.stringify(examples, null, 2)}

${lastError ? `Previous attempt failed with error:\n${lastError}\nPlease fix this bug, address all contract violations, and ensure all examples pass.` : ''}

Write the pure ${language} execute module now.`;

    try {
      codeCandidate = await generateCode({ systemPrompt, userPrompt, temperature: 0.1 });

      // Step 1: Sandbox functional validation (with contracts)
      const sandboxResult = await executeInSandbox({
        code: codeCandidate,
        testCases: examples,
        preconditions,
        postconditions,
        timeoutMs: 4000,
        isolation
      });

      if (sandboxResult.success) {
        log.info(`Tool "${toolName}" passed functional and contract tests on attempt ${attempt}. Running Cerebellar verification...`);

        // Step 2: Comprehensive Red-Team Verification
        const redTeamResult = await redTeamVerifyTool({
          toolName,
          taskDescription,
          code: codeCandidate,
          allowedCapabilities,
          inputSchema,
          outputSchema,
          constraints,
          useAgentJudge,
          isolation
        });

        if (redTeamResult.passed) {
          log.info(`🎉 Tool "${toolName}" passed ALL functional, contract, and adversarial checks on attempt ${attempt}!`);
          recordVariantOutcome(activeVariantId, true);

          let registration = null;
          if (autoRegister) {
            registration = await registerTool({
              toolName,
              description: taskDescription,
              code: codeCandidate,
              language,
              dependsOn,
              preconditions,
              postconditions,
              compilationMetadata: {
                successRate: 1.0,
                attempts: attempt,
                promptVariant: activeVariantId,
                passedFuzzCount: redTeamResult.passedFuzzCount
              },
              toolsDir
            });
          }

          return {
            success: true,
            toolName,
            language,
            code: codeCandidate,
            attempts: attempt,
            promptVariant: activeVariantId,
            testResults: sandboxResult.results,
            passedFuzzCount: redTeamResult.passedFuzzCount,
            registration
          };
        } else {
          lastError = `Security / Verification failed: ${redTeamResult.reason}`;
          log.warn(`Adversarial verification rejected attempt ${attempt}: ${lastError}`);
        }
      } else {
        lastError = sandboxResult.error?.message || `Failed test cases: ${JSON.stringify(sandboxResult.results)}`;
        log.warn(`Sandbox validation failed on attempt ${attempt}: ${lastError}`);
      }
    } catch (err) {
      lastError = err.message;
      log.error(`Compilation error on attempt ${attempt}: ${err.message}`);
    }
  }

  // Record failure in prompt optimizer
  recordVariantOutcome(activeVariantId, false);

  return {
    success: false,
    toolName,
    language,
    promptVariant: activeVariantId,
    error: `Failed to compile tool after ${maxAttempts} attempts. Last error: ${lastError}`,
    code: codeCandidate
  };
}

/**
 * Convenience method to compile a tool and automatically register it.
 * 
 * @param {Object} options
 * @returns {Promise<Object>}
 */
export async function compileAndRegister(options) {
  return await compileTool({ ...options, autoRegister: true });
}

export default {
  compileTool,
  compileAndRegister,
  getPromptOptimizerStats,
  resetPromptOptimizer,
  selectBestPromptVariant,
  PROMPT_VARIANTS
};
