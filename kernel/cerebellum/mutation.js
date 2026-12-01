/**
 * @file mutation.js
 * @description Cerebellum Self-Healing Mutation Engine
 * 
 * Neuroscience Metaphor:
 * Modeled after Cerebellar Long-Term Depression (LTD) and Sensorimotor Adaptation.
 * When the motor system encounters a sensory prediction error (e.g. an unexpected load
 * or data layout drift), climbing fibers convey error signals to Purkinje cells,
 * triggering synaptic depression (LTD) at parallel fiber synapses. This recalibrates
 * the procedural motor program autonomously without conscious cortical deliberation.
 * Reflexion memory models procedural experience consolidation; atomic rollback mirrors
 * cerebellar homeostatic stability preventing motor ataxia; cascading heals mirror
 * coordinated multi-muscle adaptation across coupled kinetic chains.
 * 
 * Research Basis:
 * - Reflexion (Shinn et al. 2023): Verbal reinforcement learning and reflective failure memory
 *   logs that guide iterative code repair and prevent repetitive failure loops.
 * - Atomic Rollback & Safety Transactions: State checkpointing before mutation guarantees
 *   zero downtime and prevents partially corrupted patches from persisting.
 * - Cascading Dependency Healing: Propagates interface mutations along the directed
 *   acyclic dependency graph (DAG) to automatically heal coupled downstream tools.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateCode } from '../../src/shared/codex.js';
import { executeInSandbox } from './sandbox.js';
import { redTeamVerifyTool } from './verifier.js';
import {
  loadRegistryIndex,
  saveRegistryIndex,
  getToolMetadata,
  getToolDependents,
  DEFAULT_TOOLS_DIR
} from './registry.js';
import { CAPABILITIES } from '../../src/security/capabilities.js';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('CEREBELLUM:MUTATION');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_EXPERIENCE_LOG = path.join(DEFAULT_TOOLS_DIR, 'experience_log.json');

/**
 * Retrieve past Reflexion experience logs.
 * 
 * @param {string} [toolName] - Optional tool filter
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {Array<{ toolName: string, version: number, errorReason: string, failurePattern: string, fixPattern: string, timestamp: string }>}
 */
export function getExperienceLogs(toolName, toolsDir = DEFAULT_TOOLS_DIR) {
  const logFile = path.join(toolsDir, 'experience_log.json');
  if (!fs.existsSync(logFile)) return [];

  try {
    const raw = JSON.parse(fs.readFileSync(logFile, 'utf8'));
    if (!Array.isArray(raw)) return [];
    if (toolName) {
      return raw.filter(entry => entry.toolName === toolName);
    }
    return raw;
  } catch (err) {
    log.warn(`Failed to read experience log: ${err.message}`);
    return [];
  }
}

/**
 * Append a healed experience entry to the Reflexion experience log.
 * 
 * @param {Object} entry
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 */
export function recordExperienceLog(entry, toolsDir = DEFAULT_TOOLS_DIR) {
  const logFile = path.join(toolsDir, 'experience_log.json');
  let logs = [];
  if (fs.existsSync(logFile)) {
    try {
      logs = JSON.parse(fs.readFileSync(logFile, 'utf8'));
      if (!Array.isArray(logs)) logs = [];
    } catch (_) {
      logs = [];
    }
  }

  logs.push({
    toolName: entry.toolName,
    version: entry.version,
    errorReason: entry.errorReason,
    failurePattern: entry.failurePattern || 'Unhandled edge case or layout drift',
    fixPattern: entry.fixPattern || 'Defensive guard and invariant verification',
    timestamp: new Date().toISOString()
  });

  try {
    fs.writeFileSync(logFile, JSON.stringify(logs, null, 2), 'utf8');
    log.info(`Recorded Reflexion experience log for tool "${entry.toolName}" (v${entry.version})`);
  } catch (err) {
    log.error(`Failed to record experience log: ${err.message}`);
  }
}

/**
 * Retrieve mutation lineage for a specific tool.
 * 
 * @param {string} toolName
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {Array<Object>}
 */
export function getMutationLineage(toolName, toolsDir = DEFAULT_TOOLS_DIR) {
  const meta = getToolMetadata(toolName, toolsDir);
  if (!meta || !Array.isArray(meta.history)) return [];
  return meta.history.map(h => ({
    version: h.version,
    compiledAt: h.compiledAt,
    mutationReason: h.mutationReason,
    lineage: h.lineage
  }));
}

/**
 * Autonomously heals a compiled tool that failed an edge-case or schema drift.
 * Implements atomic rollback, Reflexion experience learning, lineage recording,
 * and cascading dependency healing.
 * 
 * @param {Object} options
 * @param {string} options.toolName - Tool to heal
 * @param {any} options.failedInput - The input that triggered the failure
 * @param {string} options.errorReason - The failure message or stack trace
 * @param {Record<string, string[]>} [options.dependencyGraph] - Optional explicit dependency DAG
 * @param {number} [options.maxCascadeDepth=3] - Maximum depth of recursive cascading heals
 * @param {number} [options.currentCascadeDepth=0] - Internal recursion depth tracker
 * @param {'self_heal'|'cascading_heal'} [options.mutationType='self_heal'] - Mutation origin
 * @param {string[]} [options.allowedCapabilities] - Permitted execution capabilities
 * @param {boolean} [options.useAgentJudge=false] - Whether to spawn Agent-as-a-Judge on patch
 * @param {'process'|'vm'} [options.isolation='process'] - Execution sandbox mode
 * @param {string} [options.toolsDir=DEFAULT_TOOLS_DIR] - Tools directory
 * @returns {Promise<{
 *   healed: boolean,
 *   version: number,
 *   toolName: string,
 *   rolledBack?: boolean,
 *   error?: string,
 *   cascadedHeals?: Array<any>
 * }>}
 */
export async function healTool({
  toolName,
  failedInput,
  errorReason,
  dependencyGraph,
  maxCascadeDepth = 3,
  currentCascadeDepth = 0,
  mutationType = 'self_heal',
  allowedCapabilities = [CAPABILITIES.PURE_COMPUTE],
  useAgentJudge = false,
  isolation = 'process',
  toolsDir = DEFAULT_TOOLS_DIR
}) {
  log.info(`🧬 Initiating Self-Healing Mutation for "${toolName}" [depth=${currentCascadeDepth}, type=${mutationType}]`);
  log.info(`Root cause: ${errorReason}`);

  const toolFilePath = path.join(toolsDir, `${toolName}.js`);
  if (!fs.existsSync(toolFilePath)) {
    return {
      healed: false,
      version: 0,
      toolName,
      error: `Cannot heal non-existent tool "${toolName}" at ${toolFilePath}`
    };
  }

  const existingCode = fs.readFileSync(toolFilePath, 'utf8');
  const registry = loadRegistryIndex(toolsDir);
  const toolMeta = registry[toolName] || {};
  const currentVersion = toolMeta.version || 1;
  const backupFilePath = path.join(toolsDir, `${toolName}.v${currentVersion}.bak`);

  // Step 0: Atomic Checkpoint — Create backup of current version
  fs.writeFileSync(backupFilePath, existingCode, 'utf8');

  // Step 1: Query Reflexion Experience Memory for relevant past fixes
  const pastExperiences = getExperienceLogs(toolName, toolsDir).slice(-3);
  const reflexionGuidance = pastExperiences.length > 0
    ? `\nReflexion Memory (Past Lessons Learned):\n${pastExperiences.map(e => `- Version ${e.version} fix: ${e.fixPattern} (after failure: "${e.errorReason}")`).join('\n')}`
    : '';

  const systemPrompt = `You are the Cerebellum Self-Healing Engine. A production tool encountered a runtime failure or schema drift.
Rules:
1. Provide ONLY pure JavaScript code. No markdown fences, no explanatory comments.
2. Must define an 'async function execute(input)' that takes 'input' and returns the result.
3. Fix the unhandled edge case without breaking existing behavior or invariants.
4. Must be completely resilient against null, undefined, unexpected types, and malformed inputs.
5. Do not use external libraries or unauthorized Node APIs.`;

  const userPrompt = `
Tool Name: ${toolName}
Existing Code:
${existingCode}

Failure Report:
Input that caused the failure:
${JSON.stringify(failedInput, null, 2)}
Error observed:
${errorReason}
${reflexionGuidance}

Patch the code to handle this input safely while maintaining full backward compatibility.`;

  let patchedCode = '';
  try {
    patchedCode = await generateCode({ systemPrompt, userPrompt, temperature: 0.1 });

    // Step 2: Sandbox functional validation on the failed input & edge cases
    const testCases = [
      { input: failedInput },
      { input: null },
      { input: '' },
      { input: {} },
      { input: [] }
    ];

    const sandboxCheck = await executeInSandbox({
      code: patchedCode,
      testCases,
      preconditions: toolMeta.preconditions || [],
      postconditions: toolMeta.postconditions || [],
      timeoutMs: 4000,
      isolation
    });

    if (!sandboxCheck.success) {
      log.warn(`Patched candidate failed sandbox verification: ${sandboxCheck.error?.message || sandboxCheck.error}`);
      // Atomic rollback
      if (fs.existsSync(backupFilePath)) fs.unlinkSync(backupFilePath);
      return {
        healed: false,
        version: currentVersion,
        toolName,
        rolledBack: true,
        error: `Sandbox check failed: ${sandboxCheck.error?.message || 'Failed test cases'}`
      };
    }

    // Step 3: Adversarial Red-Team Verification
    log.info(`Running Red-Team verification on mutated candidate...`);
    const redTeamCheck = await redTeamVerifyTool({
      toolName,
      taskDescription: toolMeta.description || 'Self-healed tool',
      code: patchedCode,
      allowedCapabilities,
      useAgentJudge,
      isolation
    });

    if (!redTeamCheck.passed) {
      log.warn(`Mutated candidate rejected by Red-Team: ${redTeamCheck.reason}`);
      // Atomic rollback
      if (fs.existsSync(backupFilePath)) fs.unlinkSync(backupFilePath);
      return {
        healed: false,
        version: currentVersion,
        toolName,
        rolledBack: true,
        error: `Red-Team rejected: ${redTeamCheck.reason}`
      };
    }

    // Step 4: Atomic Commit — Increment version, persist code & lineage
    const newVersion = currentVersion + 1;
    const wrappedModule = `
// Auto-compiled by Cerebellum Motor Engine (Mutated / Self-Healed)
// Tool: ${toolName}
// Version: ${newVersion}
// Mutation Type: ${mutationType}
// Last Healed: ${new Date().toISOString()}

${patchedCode}

export { execute };
`.trim();

    fs.writeFileSync(toolFilePath, wrappedModule, 'utf8');

    // Record lineage
    const lineage = {
      parentVersion: currentVersion,
      failureTrigger: {
        failedInput,
        errorReason,
        timestamp: new Date().toISOString()
      },
      mutationType,
      generation: (toolMeta.generation || 0) + 1
    };

    const history = toolMeta.history || [];
    history.push({
      version: newVersion,
      code: patchedCode,
      compiledAt: new Date().toISOString(),
      mutationReason: `Self-healed from failure: ${errorReason}`,
      lineage
    });

    registry[toolName] = {
      ...toolMeta,
      version: newVersion,
      generation: lineage.generation,
      mutationCount: (toolMeta.mutationCount || 0) + 1,
      lastHealedAt: new Date().toISOString(),
      history
    };
    saveRegistryIndex(registry, toolsDir);

    // Record Reflexion experience
    recordExperienceLog({
      toolName,
      version: newVersion,
      errorReason,
      failurePattern: `Input of type ${typeof failedInput}: ${JSON.stringify(failedInput).slice(0, 100)}`,
      fixPattern: 'Synthesized defensive guard and edge-case normalization'
    }, toolsDir);

    // Clean up temporary backup on verified commit
    if (fs.existsSync(backupFilePath)) {
      fs.unlinkSync(backupFilePath);
    }

    log.info(`✅ Successfully self-healed "${toolName}" to version ${newVersion}!`);

    // Step 5: Cascading Heal on Dependent Tools
    const cascadedHeals = [];
    if (currentCascadeDepth < maxCascadeDepth) {
      const dependents = (dependencyGraph && dependencyGraph[toolName])
        ? dependencyGraph[toolName]
        : getToolDependents(toolName, toolsDir);

      if (dependents.length > 0) {
        log.info(`Initiating cascading health check for dependent tools: [${dependents.join(', ')}]`);

        for (const depTool of dependents) {
          const depMeta = registry[depTool];
          if (!depMeta) continue;

          const depFilePath = path.join(toolsDir, `${depTool}.js`);
          if (!fs.existsSync(depFilePath)) continue;

          const depCode = fs.readFileSync(depFilePath, 'utf8');
          // Check if dependent tool still passes verification with updated dependency
          const checkRes = await executeInSandbox({
            code: depCode,
            testCases: depMeta.examples || [{ input: null }, { input: {} }],
            isolation
          });

          if (!checkRes.success) {
            log.warn(`Dependent tool "${depTool}" broken by mutation of "${toolName}". Triggering cascading heal...`);
            const cascadeRes = await healTool({
              toolName: depTool,
              failedInput: checkRes.results.find(r => !r.passed)?.input || null,
              errorReason: `Upstream dependency "${toolName}" mutated to v${newVersion}`,
              dependencyGraph,
              maxCascadeDepth,
              currentCascadeDepth: currentCascadeDepth + 1,
              mutationType: 'cascading_heal',
              allowedCapabilities,
              useAgentJudge,
              isolation,
              toolsDir
            });
            cascadedHeals.push(cascadeRes);
          }
        }
      }
    }

    return {
      healed: true,
      version: newVersion,
      toolName,
      cascadedHeals
    };
  } catch (err) {
    log.error(`Self-healing encountered fatal error: ${err.message}`);
    // Rollback from backup if error occurred mid-process
    if (fs.existsSync(backupFilePath)) {
      fs.copyFileSync(backupFilePath, toolFilePath);
      fs.unlinkSync(backupFilePath);
      log.info(`Restored "${toolName}" from backup due to mutation failure.`);
    }

    return {
      healed: false,
      version: currentVersion,
      toolName,
      rolledBack: true,
      error: err.message
    };
  }
}

export default {
  healTool,
  getExperienceLogs,
  recordExperienceLog,
  getMutationLineage
};
