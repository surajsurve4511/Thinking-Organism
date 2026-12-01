/**
 * Morphic JIT Tool Compiler
 * 
 * Takes an empirical task, observed input/output examples, and
 * synthesizes a deterministic, zero-token native executable tool.
 */

import { generateCode } from '../shared/codex.js';
import { executeInSandbox } from './sandbox.js';
import { redTeamVerifyTool } from './verifier.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('MORPHIC:COMPILER');

/**
 * Distills a cognitive task into a native deterministic tool.
 * 
 * @param {Object} options
 * @param {string} options.toolName - Unique identifier for the compiled tool
 * @param {string} options.taskDescription - Human readable purpose
 * @param {Array<{ input: any, expectedOutput: any }>} options.examples - Known good input/output pairs
 * @param {number} [options.maxAttempts=3] - Self-correction attempts
 * @returns {Promise<{ success: boolean, code: string, error?: string }>}
 */
export async function compileTool({ toolName, taskDescription, examples, maxAttempts = 3 }) {
  log.info(`Initiating JIT compilation for tool: ${toolName}`);

  let lastError = null;
  let codeCandidate = '';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    log.info(`Compilation attempt ${attempt}/${maxAttempts} for ${toolName}`);

    const systemPrompt = `You are the Morphic JIT Compiler. Your job is to convert recurring cognitive tasks into high-performance, deterministic JavaScript modules.
Rules:
1. Provide ONLY pure JavaScript code. No markdown fences, no explanations.
2. Must define an 'async function execute(input)' that takes 'input' and returns the result.
3. Code must be completely self-contained, fast, and not use external dependencies unless standard Node.js built-ins.
4. Must handle edge cases, null/undefined inputs gracefully.`;

    const userPrompt = `
Task: ${taskDescription}
Tool Name: ${toolName}

Input/Output Examples to satisfy:
${JSON.stringify(examples, null, 2)}

${lastError ? `Previous attempt failed with error:\n${lastError}\nPlease fix this bug and ensure all examples pass.` : ''}

Write the 'async function execute(input)' now.`;

    try {
      codeCandidate = await generateCode({ systemPrompt, userPrompt, temperature: 0.1 });
      
      // Sandbox validation
      const sandboxResult = await executeInSandbox({
        code: codeCandidate,
        testCases: examples,
        timeoutMs: 4000
      });

      if (sandboxResult.success) {
        log.info(`Tool ${toolName} passed functional tests on attempt ${attempt}. Running Red-Team verification...`);
        const redTeamResult = await redTeamVerifyTool({
          toolName,
          taskDescription,
          code: codeCandidate
        });

        if (redTeamResult.passed) {
          log.info(`Tool ${toolName} passed BOTH functional AND red-team verification on attempt ${attempt}!`);
          return {
            success: true,
            toolName,
            code: codeCandidate,
            attempts: attempt,
            testResults: sandboxResult.results,
            passedFuzzCount: redTeamResult.passedFuzzCount
          };
        } else {
          lastError = `Security/Adversarial verification failed: ${redTeamResult.reason}`;
          log.warn(`Red-Team verification rejected attempt ${attempt}: ${lastError}`);
        }
      } else {
        lastError = sandboxResult.error || `Failed test cases: ${JSON.stringify(sandboxResult.results)}`;
        log.warn(`Sandbox validation failed on attempt ${attempt}: ${lastError}`);
      }
    } catch (err) {
      lastError = err.message;
      log.error(`Compilation error on attempt ${attempt}: ${err.message}`);
    }
  }

  return {
    success: false,
    toolName,
    error: `Failed to compile tool after ${maxAttempts} attempts. Last error: ${lastError}`,
    code: codeCandidate
  };
}
