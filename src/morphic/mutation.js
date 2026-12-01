/**
 * Morphic Self-Healing Tool Mutation Engine
 * 
 * Automatically intercepts runtime tool failures or layout drift,
 * prompts Codex to patch the tool while preserving backward compatibility,
 * and subjects the patch to Gemini Red-Team verification before redeployment.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { generateCode } from '../shared/codex.js';
import { executeInSandbox } from './sandbox.js';
import { redTeamVerifyTool } from './verifier.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('MORPHIC:MUTATION');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TOOLS_DIR = path.resolve(__dirname, '../../tools/compiled');
const REGISTRY_FILE = path.join(TOOLS_DIR, 'registry.json');

/**
 * Autonomously heals a compiled tool that failed an edge-case.
 * 
 * @param {Object} options
 * @param {string} options.toolName
 * @param {any} options.failedInput
 * @param {string} options.errorReason
 * @returns {Promise<{ healed: boolean, version: number, error?: string }>}
 */
export async function healTool({ toolName, failedInput, errorReason }) {
  log.info(`🧬 Initiating Self-Healing Mutation for "${toolName}"`);
  log.info(`Root cause: ${errorReason}`);

  const toolFilePath = path.join(TOOLS_DIR, `${toolName}.js`);
  if (!fs.existsSync(toolFilePath)) {
    throw new Error(`Cannot heal non-existent tool "${toolName}"`);
  }

  const existingCode = fs.readFileSync(toolFilePath, 'utf8');
  const registry = fs.existsSync(REGISTRY_FILE) ? JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8')) : {};
  const toolMeta = registry[toolName] || {};
  const currentVersion = toolMeta.version || 1;

  const systemPrompt = `You are the Morphic Self-Healing Engine. A production tool encountered an unhandled edge-case or data drift.
Rules:
1. Provide ONLY pure JavaScript code. No markdown fences, no explanations.
2. Must define an 'async function execute(input)' that takes 'input' and returns the result.
3. Fix the unhandled edge case without breaking existing behavior.
4. Must be completely resilient against null, undefined, unexpected types, and malformed structures.`;

  const userPrompt = `
Tool Name: ${toolName}
Existing Code:
${existingCode}

Failure Report:
Input that caused the failure:
${JSON.stringify(failedInput, null, 2)}
Error observed:
${errorReason}

Patch the code to handle this input safely while maintaining full backward compatibility.`;

  try {
    const patchedCode = await generateCode({ systemPrompt, userPrompt, temperature: 0.1 });

    // Step 1: Sandbox verification on the failed input
    const testCases = [
      { input: failedInput },
      { input: null },
      { input: '' }
    ];
    const sandboxCheck = await executeInSandbox({
      code: patchedCode,
      testCases,
      timeoutMs: 4000
    });

    if (!sandboxCheck.success) {
      log.warn(`Patched candidate failed sandbox verification: ${sandboxCheck.error}`);
      return { healed: false, version: currentVersion, error: sandboxCheck.error };
    }

    // Step 2: Adversarial Red-Team Verification
    log.info(`Running Red-Team verification on mutated candidate...`);
    const redTeamCheck = await redTeamVerifyTool({
      toolName,
      taskDescription: toolMeta.description || 'Self-healed tool',
      code: patchedCode
    });

    if (!redTeamCheck.passed) {
      log.warn(`Mutated candidate rejected by Red-Team: ${redTeamCheck.reason}`);
      return { healed: false, version: currentVersion, error: redTeamCheck.reason };
    }

    // Step 3: Atomic overwrite and version increment
    const newVersion = currentVersion + 1;
    const wrappedModule = `
// Auto-compiled by Morphic Engine (Mutated / Self-Healed)
// Tool: ${toolName}
// Version: ${newVersion}
// Last Healed: ${new Date().toISOString()}

${patchedCode}

export { execute };
`.trim();

    fs.writeFileSync(toolFilePath, wrappedModule, 'utf8');

    // Update registry
    registry[toolName] = {
      ...toolMeta,
      version: newVersion,
      mutationCount: (toolMeta.mutationCount || 0) + 1,
      lastHealedAt: new Date().toISOString()
    };
    fs.writeFileSync(REGISTRY_FILE, JSON.stringify(registry, null, 2), 'utf8');

    log.info(`✅ Successfully self-healed "${toolName}" to version ${newVersion}!`);
    return { healed: true, version: newVersion };
  } catch (err) {
    log.error(`Self-healing failed: ${err.message}`);
    return { healed: false, version: currentVersion, error: err.message };
  }
}
