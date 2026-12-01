/**
 * @file sandbox.js
 * @description Cerebellum Speculative Execution Sandbox
 * 
 * Neuroscience Metaphor:
 * Modeled after cerebellar internal forward models (efference copy simulation).
 * Purkinje cell networks in the cerebellar cortex simulate the sensory consequences
 * of motor commands prior to physical execution. The sandbox acts as this forward
 * model, running synthesized tools in isolated environments to predict behavior,
 * verify contracts, and catch failures before execution in production.
 * 
 * Research Basis:
 * - Dual-mode isolation: Process isolation (via child_process) for untrusted code execution
 *   and V8 isolate context (via vm.createContext) for low-latency in-process evaluation.
 * - Resource bounding: Hard memory caps (--max-old-space-size) and CPU timeouts prevent ReDoS,
 *   infinite recursion, and memory exhaustion attacks.
 * - Structured telemetry: Detailed CPU time, peak memory usage, and typed error taxonomy
 *   ('timeout' | 'runtime' | 'assertion' | 'resource_limit').
 */

import { execFile } from 'node:child_process';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('CEREBELLUM:SANDBOX');

/**
 * Standard categorized error constructor.
 * Provides both structured fields { type, message } and custom toString() for backward compatibility.
 * 
 * @param {'timeout' | 'runtime' | 'assertion' | 'resource_limit'} type
 * @param {string} message
 * @returns {{ type: string, message: string, toString(): string }}
 */
export function createCategorizedError(type, message) {
  return {
    type,
    message: String(message),
    toString() {
      return `[${this.type}] ${this.message}`;
    }
  };
}

/**
 * Categorize a raw error or message into a structured error object.
 * 
 * @param {Error|string} err
 * @param {Object} [context={}]
 * @returns {{ type: 'timeout' | 'runtime' | 'assertion' | 'resource_limit', message: string, toString(): string }}
 */
export function categorizeError(err, context = {}) {
  const msg = err?.message || String(err || 'Unknown error');
  const code = err?.code;
  const signal = context.signal || err?.signal;
  const stderr = context.stderr || '';

  // Timeout checks
  if (
    code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ||
    code === 'ETIMEDOUT' ||
    signal === 'SIGTERM' ||
    context.timedOut ||
    /timed?\s*out/i.test(msg) ||
    /execution timed out/i.test(msg)
  ) {
    return createCategorizedError('timeout', msg || 'Execution timed out exceeding allocated CPU threshold.');
  }

  // Resource limit checks (OOM, Heap limit, SIGKILL)
  if (
    signal === 'SIGKILL' ||
    /heap out of memory/i.test(msg) ||
    /heap out of memory/i.test(stderr) ||
    /allocation failed/i.test(msg) ||
    /resource limit/i.test(msg) ||
    /maximum call stack size exceeded/i.test(msg) ||
    context.memoryExceeded
  ) {
    return createCategorizedError('resource_limit', msg || 'Execution exceeded allowable memory or stack limits.');
  }

  // Assertion & Contract failures
  if (
    /assertion/i.test(msg) ||
    /precondition/i.test(msg) ||
    /postcondition/i.test(msg) ||
    /expected output/i.test(msg) ||
    /contract failed/i.test(msg) ||
    context.assertionFailed
  ) {
    return createCategorizedError('assertion', msg);
  }

  // General runtime error
  return createCategorizedError('runtime', msg);
}

/**
 * In-process V8 VM sandbox runner.
 * Used for fast in-process execution when isolation is set to 'vm'.
 * 
 * @private
 */
async function runVmSandbox({
  code,
  testCases = [],
  timeoutMs = 5000,
  maxMemoryMB = 128,
  preconditions = [],
  postconditions = []
}) {
  const startTime = Date.now();
  const startCpu = process.cpuUsage();
  const startMem = process.memoryUsage().heapUsed;

  const results = [];
  let peakMemory = startMem;

  // Create isolated sandbox context with safe primitives only
  const sandboxContext = vm.createContext({
    console: {
      log: () => {},
      warn: () => {},
      error: () => {},
      info: () => {}
    },
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    Math,
    Date,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    TypeError,
    RangeError,
    SyntaxError,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Buffer
  });

  let targetFn;
  try {
    // Compile and extract execute function inside VM
    const wrappedScript = `
      ${code}
      ; (typeof execute === 'function' ? execute : (typeof main === 'function' ? main : null));
    `;
    const script = new vm.Script(wrappedScript, { filename: 'morphic-vm-runner.js' });
    targetFn = script.runInContext(sandboxContext, { timeout: timeoutMs });

    if (typeof targetFn !== 'function') {
      const err = createCategorizedError('runtime', 'No executable "execute" or "main" function exported or defined in module.');
      return {
        success: false,
        results: [],
        telemetry: { peakMemoryBytes: peakMemory, cpuTimeMs: 0 },
        error: err
      };
    }
  } catch (compilationErr) {
    const categorized = categorizeError(compilationErr);
    return {
      success: false,
      results: [],
      telemetry: { peakMemoryBytes: peakMemory, cpuTimeMs: 0 },
      error: categorized
    };
  }

  for (let i = 0; i < testCases.length; i++) {
    const { input, expectedOutput } = testCases[i];
    const caseStartTime = Date.now();

    try {
      // 1. Evaluate Preconditions
      for (const pre of preconditions) {
        if (typeof pre === 'function') {
          const preValid = await pre(input);
          if (!preValid) {
            throw new Error(`Precondition assertion failed: ${pre.name || 'custom condition'}`);
          }
        } else if (typeof pre === 'object' && pre.check) {
          const checkFn = new Function('input', `"use strict"; return Boolean(${pre.check});`);
          if (!checkFn(input)) {
            throw new Error(`Precondition assertion failed: ${pre.name || pre.check}`);
          }
        } else if (typeof pre === 'string') {
          const checkFn = new Function('input', `"use strict"; return Boolean(${pre});`);
          if (!checkFn(input)) {
            throw new Error(`Precondition assertion failed: ${pre}`);
          }
        }
      }

      // 2. Execute with async timeout race
      const execPromise = Promise.resolve(targetFn(input));
      let timer;
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error(`Execution timed out after ${timeoutMs}ms`);
          timeoutErr.code = 'ERR_SCRIPT_EXECUTION_TIMEOUT';
          reject(timeoutErr);
        }, timeoutMs);
      });

      let output;
      try {
        output = await Promise.race([execPromise, timeoutPromise]);
      } finally {
        clearTimeout(timer);
      }

      const caseLatency = Date.now() - caseStartTime;
      const currentMem = process.memoryUsage().heapUsed;
      if (currentMem > peakMemory) peakMemory = currentMem;

      // Check memory cap
      const maxBytes = maxMemoryMB * 1024 * 1024;
      if (currentMem - startMem > maxBytes) {
        throw new Error(`Memory limit exceeded: delta ${(currentMem - startMem) / 1024 / 1024}MB exceeds ${maxMemoryMB}MB limit`);
      }

      // 3. Evaluate Postconditions
      for (const post of postconditions) {
        if (typeof post === 'function') {
          const postValid = await post(output, input);
          if (!postValid) {
            throw new Error(`Postcondition assertion failed: ${post.name || 'custom condition'}`);
          }
        } else if (typeof post === 'object' && post.check) {
          const checkFn = new Function('output', 'input', `"use strict"; return Boolean(${post.check});`);
          if (!checkFn(output, input)) {
            throw new Error(`Postcondition assertion failed: ${post.name || post.check}`);
          }
        } else if (typeof post === 'string') {
          const checkFn = new Function('output', 'input', `"use strict"; return Boolean(${post});`);
          if (!checkFn(output, input)) {
            throw new Error(`Postcondition assertion failed: ${post}`);
          }
        }
      }

      // 4. Validate Expected Output if defined
      let passed = true;
      if (expectedOutput !== undefined) {
        passed = JSON.stringify(output) === JSON.stringify(expectedOutput);
        if (!passed) {
          const err = createCategorizedError('assertion', `Expected ${JSON.stringify(expectedOutput)} but received ${JSON.stringify(output)}`);
          results.push({
            testIndex: i,
            passed: false,
            output,
            expected: expectedOutput,
            latencyMs: caseLatency,
            error: err
          });
          continue;
        }
      }

      results.push({
        testIndex: i,
        passed: true,
        output,
        expected: expectedOutput,
        latencyMs: caseLatency
      });
    } catch (err) {
      const latencyMs = Date.now() - caseStartTime;
      const categorized = categorizeError(err);
      results.push({
        testIndex: i,
        passed: false,
        error: categorized,
        latencyMs
      });
    }
  }

  const cpuDiff = process.cpuUsage(startCpu);
  const cpuTimeMs = Math.round((cpuDiff.user + cpuDiff.system) / 1000);
  const allPassed = results.length > 0 ? results.every(r => r.passed) : true;
  const firstError = results.find(r => r.error)?.error || null;

  return {
    success: allPassed,
    results,
    telemetry: {
      peakMemoryBytes: peakMemory,
      cpuTimeMs
    },
    error: allPassed ? null : firstError
  };
}

/**
 * Child process sandbox runner.
 * Used for secure, out-of-process execution with process-level isolation.
 * 
 * @private
 */
async function runProcessSandbox({
  code,
  testCases = [],
  timeoutMs = 5000,
  maxMemoryMB = 128,
  preconditions = [],
  postconditions = []
}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'morphic-sandbox-proc-'));
  const runnerFile = path.join(tmpDir, 'runner.js');

  // Serialize preconditions and postconditions into runnable string checks
  const serializedPreconditions = preconditions.map((p, idx) => {
    if (typeof p === 'string') return { name: `pre_${idx}`, check: p };
    if (typeof p === 'object' && p.check) return { name: p.name || `pre_${idx}`, check: p.check };
    return null;
  }).filter(Boolean);

  const serializedPostconditions = postconditions.map((p, idx) => {
    if (typeof p === 'string') return { name: `post_${idx}`, check: p };
    if (typeof p === 'object' && p.check) return { name: p.name || `post_${idx}`, check: p.check };
    return null;
  }).filter(Boolean);

  // Wrap code into complete harness
  const runnerSource = `
"use strict";

${code}

async function runHarness() {
  const tests = ${JSON.stringify(testCases)};
  const preconditions = ${JSON.stringify(serializedPreconditions)};
  const postconditions = ${JSON.stringify(serializedPostconditions)};
  const results = [];
  
  const startCpu = process.cpuUsage();
  let peakMemory = process.memoryUsage().heapUsed;

  // Resolve target function
  const targetFn = typeof execute === 'function' ? execute : (typeof main === 'function' ? main : null);
  if (!targetFn) {
    process.stderr.write(JSON.stringify({
      status: 'error',
      type: 'runtime',
      message: 'No executable "execute" or "main" function exported or defined.'
    }));
    process.exit(1);
  }

  for (let i = 0; i < tests.length; i++) {
    const { input, expectedOutput } = tests[i];
    const caseStartTime = Date.now();

    try {
      // 1. Evaluate Preconditions
      for (const pre of preconditions) {
        const checkFn = new Function('input', '"use strict"; return Boolean(' + pre.check + ');');
        if (!checkFn(input)) {
          const err = new Error('Precondition assertion failed: ' + pre.name);
          err.type = 'assertion';
          throw err;
        }
      }

      // 2. Execute
      const output = await targetFn(input);
      const latencyMs = Date.now() - caseStartTime;

      const currentMem = process.memoryUsage().heapUsed;
      if (currentMem > peakMemory) peakMemory = currentMem;

      // 3. Evaluate Postconditions
      for (const post of postconditions) {
        const checkFn = new Function('output', 'input', '"use strict"; return Boolean(' + post.check + ');');
        if (!checkFn(output, input)) {
          const err = new Error('Postcondition assertion failed: ' + post.name);
          err.type = 'assertion';
          throw err;
        }
      }

      // 4. Check Expected Output
      let passed = true;
      if (expectedOutput !== undefined) {
        passed = JSON.stringify(output) === JSON.stringify(expectedOutput);
        if (!passed) {
          results.push({
            testIndex: i,
            passed: false,
            output,
            expected: expectedOutput,
            latencyMs,
            error: {
              type: 'assertion',
              message: 'Expected ' + JSON.stringify(expectedOutput) + ' but received ' + JSON.stringify(output)
            }
          });
          continue;
        }
      }

      results.push({ testIndex: i, passed: true, output, expected: expectedOutput, latencyMs });
    } catch (err) {
      const latencyMs = Date.now() - caseStartTime;
      const type = err.type || (/assertion/i.test(err.message) ? 'assertion' : 'runtime');
      results.push({
        testIndex: i,
        passed: false,
        latencyMs,
        error: {
          type,
          message: err.message
        }
      });
    }
  }

  const cpuDiff = process.cpuUsage(startCpu);
  const cpuTimeMs = Math.round((cpuDiff.user + cpuDiff.system) / 1000);

  process.stdout.write(JSON.stringify({
    status: 'ok',
    results,
    telemetry: {
      peakMemoryBytes: peakMemory,
      cpuTimeMs
    }
  }));
}

runHarness().catch(err => {
  process.stderr.write(JSON.stringify({
    status: 'error',
    type: 'runtime',
    message: err.message,
    stack: err.stack
  }));
  process.exit(1);
});
`;

  fs.writeFileSync(runnerFile, runnerSource, 'utf8');

  return new Promise((resolve) => {
    const nodeArgs = [
      `--max-old-space-size=${maxMemoryMB}`,
      runnerFile
    ];

    execFile('node', nodeArgs, { timeout: timeoutMs }, (err, stdout, stderr) => {
      // Clean up tmp directory
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch (_) {}

      if (err) {
        log.warn('Child process sandbox execution failed or timed out', { err: err.message, stderr });
        const categorized = categorizeError(err, {
          stderr,
          signal: err.signal,
          timedOut: err.killed && err.signal === 'SIGTERM'
        });

        return resolve({
          success: false,
          error: categorized,
          telemetry: {
            peakMemoryBytes: 0,
            cpuTimeMs: 0
          },
          results: testCases.map((_, i) => ({
            testIndex: i,
            passed: false,
            error: categorized,
            latencyMs: 0
          }))
        });
      }

      try {
        const parsed = JSON.parse(stdout);
        const mappedResults = (parsed.results || []).map(r => ({
          ...r,
          error: r.error ? createCategorizedError(r.error.type, r.error.message) : undefined
        }));

        const allPassed = mappedResults.length > 0 ? mappedResults.every(r => r.passed) : true;
        const firstError = mappedResults.find(r => r.error)?.error || null;

        return resolve({
          success: allPassed,
          results: mappedResults,
          telemetry: parsed.telemetry || { peakMemoryBytes: 0, cpuTimeMs: 0 },
          error: allPassed ? null : firstError
        });
      } catch (parseErr) {
        const errorObj = categorizeError(parseErr, { stderr });
        return resolve({
          success: false,
          error: createCategorizedError('runtime', `Failed to parse sandbox process output: ${stdout || stderr}`),
          telemetry: { peakMemoryBytes: 0, cpuTimeMs: 0 },
          results: []
        });
      }
    });
  });
}

/**
 * Execute a snippet of JavaScript code with test inputs under verified resource constraints.
 * 
 * @param {Object} options
 * @param {string} options.code - Full JS code including module export or function
 * @param {Array<{ input: any, expectedOutput?: any }>} [options.testCases=[]] - Test cases to evaluate
 * @param {number} [options.timeoutMs=5000] - Hard timeout in milliseconds (alias for maxCpuTimeMs)
 * @param {number} [options.maxCpuTimeMs] - Maximum allowed CPU time in milliseconds
 * @param {number} [options.maxMemoryMB=128] - Maximum allowable heap memory in megabytes
 * @param {'process' | 'vm'} [options.isolation='process'] - Isolation strategy ('process' = child_process, 'vm' = V8 isolate context)
 * @param {Array<Function|string|{ name: string, check: string }>} [options.preconditions=[]] - Formal preconditions
 * @param {Array<Function|string|{ name: string, check: string }>} [options.postconditions=[]] - Formal postconditions
 * @returns {Promise<{
 *   success: boolean,
 *   results: Array<{ testIndex: number, passed: boolean, output?: any, expected?: any, latencyMs?: number, error?: { type: string, message: string } }>,
 *   telemetry: { peakMemoryBytes: number, cpuTimeMs: number },
 *   error?: { type: string, message: string } | null
 * }>}
 */
export async function executeInSandbox({
  code,
  testCases = [],
  timeoutMs = 5000,
  maxCpuTimeMs,
  maxMemoryMB = 128,
  isolation = 'process',
  preconditions = [],
  postconditions = []
}) {
  const effectiveTimeout = maxCpuTimeMs || timeoutMs || 5000;

  if (isolation === 'vm') {
    return await runVmSandbox({
      code,
      testCases,
      timeoutMs: effectiveTimeout,
      maxMemoryMB,
      preconditions,
      postconditions
    });
  }

  return await runProcessSandbox({
    code,
    testCases,
    timeoutMs: effectiveTimeout,
    maxMemoryMB,
    preconditions,
    postconditions
  });
}

export default {
  executeInSandbox,
  categorizeError,
  createCategorizedError
};
