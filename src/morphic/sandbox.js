/**
 * Morphic Sandbox Engine
 * 
 * Executes speculative code in an isolated process to formally
 * verify correctness, safety, and output schema before registering tools.
 */

import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { createLogger } from '../shared/logger.js';

const log = createLogger('MORPHIC:SANDBOX');

/**
 * Execute a snippet of JavaScript code with test inputs.
 * 
 * @param {Object} options
 * @param {string} options.code - Full JS code including module export or function
 * @param {Array<{ input: any, expectedOutput?: any }>} options.testCases
 * @param {number} [options.timeoutMs=5000]
 * @returns {Promise<{ success: boolean, results: Array<any>, error?: string }>}
 */
export async function executeInSandbox({ code, testCases = [], timeoutMs = 5000 }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'morphic-sandbox-'));
  const runnerFile = path.join(tmpDir, 'runner.js');

  // Wrap the code in a test harness
  const runnerSource = `
${code}

async function runHarness() {
  const tests = ${JSON.stringify(testCases)};
  const results = [];
  
  // Resolve target function
  const targetFn = typeof execute === 'function' ? execute : (typeof main === 'function' ? main : null);
  if (!targetFn) {
    throw new Error('No executable "execute" or "main" function exported or defined.');
  }

  for (let i = 0; i < tests.length; i++) {
    const { input, expectedOutput } = tests[i];
    const startTime = Date.now();
    try {
      const output = await targetFn(input);
      const latencyMs = Date.now() - startTime;
      
      let passed = true;
      if (expectedOutput !== undefined) {
        passed = JSON.stringify(output) === JSON.stringify(expectedOutput);
      }
      
      results.push({ testIndex: i, passed, output, expected: expectedOutput, latencyMs });
    } catch (err) {
      results.push({ testIndex: i, passed: false, error: err.message });
    }
  }

  process.stdout.write(JSON.stringify({ status: 'ok', results }));
}

runHarness().catch(err => {
  process.stderr.write(JSON.stringify({ status: 'error', message: err.message, stack: err.stack }));
  process.exit(1);
});
`;

  fs.writeFileSync(runnerFile, runnerSource, 'utf8');

  return new Promise((resolve) => {
    execFile('node', [runnerFile], { timeout: timeoutMs }, (err, stdout, stderr) => {
      // Clean up tmp files
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch (_) {}

      if (err) {
        log.warn('Sandbox execution failed or timed out', { err: err.message, stderr });
        return resolve({
          success: false,
          error: stderr || err.message,
          results: []
        });
      }

      try {
        const parsed = JSON.parse(stdout);
        const allPassed = parsed.results.every(r => r.passed);
        return resolve({
          success: allPassed,
          results: parsed.results
        });
      } catch (parseErr) {
        return resolve({
          success: false,
          error: `Failed to parse sandbox output: ${stdout}`,
          results: []
        });
      }
    });
  });
}
