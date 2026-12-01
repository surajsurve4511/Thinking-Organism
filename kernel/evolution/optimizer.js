/**
 * Thinking Organism 2.0 — Self-Evolution Subsystem: Self-Taught Optimizer (STOP)
 * 
 * Neuroscience Metaphor:
 * Modeled after synaptic plasticity and Long-Term Potentiation (LTP) / Long-Term Depression (LTD)
 * in cortical and hippocampal pyramidal circuits (Bliss & Lømo, 1973; Hebb, 1949).
 * 
 * Research Basis:
 * - Zelikman, E., et al. (2024). "Self-Taught Optimizer (STOP): Recursively Self-Improving Code Generation."
 *   Proceedings of the Conference on Language Modeling (COLM 2024) / arXiv:2310.02304.
 */

import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';
import { executeInSandbox } from '../cerebellum/sandbox.js';
import { generateCode } from '../../src/shared/codex.js';

const log = createLogger('EVOLUTION:OPTIMIZER');

export const TestCaseSchema = z.object({
  input: z.any(),
  expectedOutput: z.any().optional(),
});

export const OptimizationOptionsSchema = z.object({
  name: z.string().optional().default('SelfTaughtOptimizer'),
  minImprovementDelta: z.number().optional().default(0.01),
  timeoutMs: z.number().optional().default(4000),
  isolation: z.enum(['vm', 'process']).optional().default('vm'),
  enableLLM: z.boolean().optional().default(false),
  maxCandidates: z.number().optional().default(6),
  evaluationRepeats: z.number().optional().default(3),
});

export class SelfTaughtOptimizer {
  constructor(options = {}) {
    const parsed = OptimizationOptionsSchema.safeParse(options);
    this.options = parsed.success ? parsed.data : OptimizationOptionsSchema.parse({});
    this.name = this.options.name;
    this.optimizationHistory = [];
    this.heuristics = {
      memoizationEnabled: true,
      loopUnrollingEnabled: true,
      earlyExitEnabled: true,
    };

    log.info(`[${this.name}] Initialized STOP (Self-Taught Optimizer) engine.`);
  }

  generateLocalCandidates(sourceCode) {
    const candidates = [];

    if (this.heuristics.memoizationEnabled && !sourceCode.includes('__memoCache')) {
      const memoCandidate = [
        'const __memoCache = new Map();',
        sourceCode,
        'const __origExecute = typeof execute === "function" ? execute : null;',
        'if (__origExecute) {',
        '  execute = async function(input) {',
        '    const key = typeof input === "object" ? JSON.stringify(input) : String(input);',
        '    if (__memoCache.has(key)) return __memoCache.get(key);',
        '    const res = await __origExecute(input);',
        '    __memoCache.set(key, res);',
        '    return res;',
        '  };',
        '}'
      ].join('\n');
      candidates.push(memoCandidate);
    }

    if (this.heuristics.earlyExitEnabled && !sourceCode.includes('if (input === null')) {
      const guardCandidate = sourceCode.replace(
        /(async\s+function\s+execute\s*\([^)]*\)\s*\{)/,
        '$1\n  if (input === null || input === undefined) return null;'
      );
      if (guardCandidate !== sourceCode) {
        candidates.push(guardCandidate);
      }
    }

    return candidates;
  }

  async evaluateCandidate(code, testCases) {
    const repeats = this.options.evaluationRepeats;
    let totalLatency = 0;

    for (let r = 0; r < repeats; r++) {
      const res = await executeInSandbox({
        code,
        testCases,
        timeoutMs: this.options.timeoutMs,
        isolation: this.options.isolation,
      });

      if (!res.success) {
        return { valid: false, avgLatencyMs: Infinity, error: res.error || 'Test failure' };
      }

      const caseLatencies = (res.results || []).map(c => c.latencyMs || 0);
      const runSum = caseLatencies.reduce((a, b) => a + b, 0);
      totalLatency += runSum;
    }

    return {
      valid: true,
      avgLatencyMs: totalLatency / (repeats * Math.max(1, testCases.length)),
    };
  }

  async optimizeFunction(sourceCode, testCases = [], options = {}) {
    log.info(`[${this.name}] Starting STOP optimization on code candidate (${testCases.length} test cases)...`);

    const baseline = await this.evaluateCandidate(sourceCode, testCases);
    const baselineLatency = baseline.valid ? baseline.avgLatencyMs : 1000;
    let bestCode = sourceCode;
    let bestLatency = baselineLatency;
    let improved = false;

    const localCandidates = this.generateLocalCandidates(sourceCode);
    for (let i = 0; i < localCandidates.length; i++) {
      const candidateCode = localCandidates[i];
      const evalRes = await this.evaluateCandidate(candidateCode, testCases);

      if (evalRes.valid) {
        const speedup = baselineLatency / Math.max(0.001, evalRes.avgLatencyMs);
        if (evalRes.avgLatencyMs < bestLatency * (1.0 - this.options.minImprovementDelta)) {
          log.info(`[${this.name}] Found improved candidate #${i + 1}: ${evalRes.avgLatencyMs.toFixed(2)}ms vs baseline ${baselineLatency.toFixed(2)}ms (${speedup.toFixed(2)}x speedup)`);
          bestLatency = evalRes.avgLatencyMs;
          bestCode = candidateCode;
          improved = true;
        }
      }
    }

    if (!improved && (options.enableLLM || this.options.enableLLM)) {
      log.info(`[${this.name}] Invoking free cognitive optimization fallback...`);
      try {
        const prompt = `You are an expert compiler optimizing JavaScript code for speed.\nRules:\n1. Return ONLY pure executable JavaScript code.\n2. Must export or define an execute(input) function.\n3. Must satisfy all test cases: ${JSON.stringify(testCases)}\n\nSource code:\n${sourceCode}`;
        const llmCandidate = await generateCode({
          systemPrompt: 'You are an optimizing JIT compiler.',
          userPrompt: prompt,
          temperature: 0.1,
        });

        if (llmCandidate) {
          const llmEval = await this.evaluateCandidate(llmCandidate, testCases);
          if (llmEval.valid && llmEval.avgLatencyMs < bestLatency) {
            bestLatency = llmEval.avgLatencyMs;
            bestCode = llmCandidate;
            improved = true;
          }
        }
      } catch (err) {
        log.warn(`[${this.name}] LLM fallback skipped: ${err.message}`);
      }
    }

    const finalSpeedup = baselineLatency > 0 
      ? Math.max(1.0, baselineLatency / Math.max(0.001, bestLatency))
      : 1.0;
    const result = {
      optimized: improved,
      code: bestCode,
      speedup: finalSpeedup,
      baselineLatency,
      optimizedLatency: bestLatency,
    };

    this.optimizationHistory.push({
      timestamp: Date.now(),
      baselineLatency,
      optimizedLatency: bestLatency,
      speedup: finalSpeedup,
      improved,
    });

    return result;
  }

  async recursiveImprove(targetFnCode, testCases = [], maxIterations = 3) {
    let currentCode = targetFnCode;
    let initialLatency = null;
    let finalLatency = null;

    for (let iter = 1; iter <= maxIterations; iter++) {
      const stepRes = await this.optimizeFunction(currentCode, testCases);
      if (initialLatency === null) initialLatency = stepRes.baselineLatency;
      finalLatency = stepRes.optimizedLatency;

      if (!stepRes.optimized) {
        log.info(`[${this.name}] STOP converged at generation ${iter}.`);
        return {
          iterations: iter,
          code: currentCode,
          totalSpeedup: (initialLatency || 1) / Math.max(0.001, finalLatency || 1),
        };
      }

      currentCode = stepRes.code;
    }

    return {
      iterations: maxIterations,
      code: currentCode,
      totalSpeedup: (initialLatency || 1) / Math.max(0.001, finalLatency || 1),
    };
  }

  optimizeSelf() {
    log.info(`[${this.name}] Running STOP self-optimization cycle on heuristics...`);
    const successfulOptimizations = this.optimizationHistory.filter(h => h.improved).length;
    const totalRuns = Math.max(1, this.optimizationHistory.length);
    const successRatio = successfulOptimizations / totalRuns;

    if (successRatio > 0.6) {
      this.options.minImprovementDelta = Math.max(0.005, this.options.minImprovementDelta * 0.9);
    } else {
      this.heuristics.memoizationEnabled = true;
      this.heuristics.earlyExitEnabled = true;
    }

    return {
      successRatio,
      heuristics: { ...this.heuristics },
      options: { ...this.options },
    };
  }
}

export default SelfTaughtOptimizer;
