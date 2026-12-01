/**
 * Thinking Organism 2.0 — Mathematical Substrate: Hoare Logic & Invariant Checker
 * 
 * Formal Predicate Verification & Non-Divergence Analyzer
 * 
 * Neuroscience Metaphor:
 * Modeled after the prefrontal-anterior cingulate (ACC) metacognitive monitoring
 * network and cerebellar predictive cross-checking (Carter et al., 1998; Ito, 2008).
 * In biological motor planning, before an efference command C is released to peripheral
 * effectors, internal forward models evaluate preconditions {P} against somatic state
 * and verify that planned motor trajectories satisfy physical safety invariants and
 * expected sensory postconditions {Q}. The ACC acts as an error detection and conflict
 * gating circuit: if any invariant is violated or non-divergence cannot be guaranteed,
 * a swift inhibitory veto arrests execution.
 * 
 * Research Basis:
 * - Hoare, C. A. R. (1969). An Axiomatic Basis for Computer Programming.
 *   Communications of the ACM, 12(10), 576-580. ({P} C {Q} Hoare Triples)
 * - Dijkstra, E. W. (1976). A Discipline of Programming. Prentice-Hall.
 *   (Weakest Precondition Calculus wp(C, Q))
 * - Floyd, R. W. (1967). Assigning Meanings to Programs. Mathematical Aspects of Computer Science.
 *   (Well-founded relations & loop ranking functions for termination proofs)
 * - Meyer, B. (1992). Applying "Design by Contract". IEEE Computer, 25(10), 40-51.
 */

import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('MATH:INVARIANTS');

// ---------------------------------------------------------------------------
// 1. Predicate System & Formal Contract Specifications
// ---------------------------------------------------------------------------

/**
 * Formal predicate representing a verifiable condition in Hoare logic.
 */
export class HoarePredicate {
  /**
   * @param {Object} spec
   * @param {string} spec.name - Identifier for the predicate / invariant
   * @param {string} [spec.description] - Mathematical or logical description
   * @param {Function|z.ZodSchema} spec.evaluator - Validator function (data, ctx) => boolean|Object or Zod schema
   */
  constructor(spec) {
    if (!spec || !spec.name) {
      throw new Error('HoarePredicate requires a name');
    }
    this.name = spec.name;
    this.description = spec.description || spec.name;
    this.evaluator = spec.evaluator;
  }

  /**
   * Evaluates predicate against target data and optional context.
   * 
   * @param {any} data - Data to validate (input, output, or state)
   * @param {any} [context] - Contextual data (e.g. initial input for relational postconditions)
   * @returns {{ valid: boolean, predicate: string, error?: string }}
   */
  evaluate(data, context) {
    try {
      // 1. If evaluator is a Zod schema
      if (this.evaluator && typeof this.evaluator.safeParse === 'function') {
        const result = this.evaluator.safeParse(data);
        if (result.success) {
          return { valid: true, predicate: this.name };
        }
        const issues = result.error.issues.map(i => `${i.path.join('.') || 'root'}: ${i.message}`).join(', ');
        return {
          valid: false,
          predicate: this.name,
          error: `Schema violation: ${issues}`,
        };
      }

      // 2. If evaluator is a validator function
      if (typeof this.evaluator === 'function') {
        const res = this.evaluator(data, context);
        if (typeof res === 'boolean') {
          return {
            valid: res,
            predicate: this.name,
            error: res ? undefined : `Predicate "${this.name}" evaluated to false.`,
          };
        }
        if (res && typeof res === 'object') {
          return {
            valid: Boolean(res.valid),
            predicate: this.name,
            error: res.valid ? undefined : (res.error || `Predicate "${this.name}" failed.`),
          };
        }
      }

      return {
        valid: false,
        predicate: this.name,
        error: `Invalid evaluator for predicate "${this.name}".`,
      };
    } catch (err) {
      return {
        valid: false,
        predicate: this.name,
        error: `Exception evaluating predicate "${this.name}": ${err.message}`,
      };
    }
  }
}

/**
 * Creates a predicate backed by a Zod schema.
 * 
 * @param {string} name 
 * @param {z.ZodSchema} schema 
 * @param {string} [description]
 * @returns {HoarePredicate}
 */
export function createSchemaPredicate(name, schema, description) {
  return new HoarePredicate({
    name,
    description: description || `Schema validation for ${name}`,
    evaluator: schema,
  });
}

/**
 * Creates a predicate enforcing numeric bounds on a specified property.
 * 
 * @param {string} name 
 * @param {Object} options
 * @param {string} [options.field] - Nested or root property name
 * @param {number} [options.min] - Minimum permissible value (inclusive)
 * @param {number} [options.max] - Maximum permissible value (inclusive)
 * @param {boolean} [options.integer=false] - Requires value to be an integer
 * @param {boolean} [options.finite=true] - Requires value to be finite (not NaN, not Infinity)
 * @returns {HoarePredicate}
 */
export function createNumericBoundPredicate(name, options) {
  const { field, min = -Infinity, max = Infinity, integer = false, finite = true } = options;

  return new HoarePredicate({
    name,
    description: `Bound check on ${field || 'value'}: [${min}, ${max}]`,
    evaluator: (data) => {
      const val = field && data && typeof data === 'object' ? data[field] : data;

      if (typeof val !== 'number') {
        return { valid: false, error: `Expected number for ${field || 'value'}, received ${typeof val}` };
      }
      if (finite && !Number.isFinite(val)) {
        return { valid: false, error: `Value for ${field || 'value'} must be finite, received ${val}` };
      }
      if (integer && !Number.isInteger(val)) {
        return { valid: false, error: `Value for ${field || 'value'} must be integer, received ${val}` };
      }
      if (val < min) {
        return { valid: false, error: `Value ${val} for ${field || 'value'} is less than minimum ${min}` };
      }
      if (val > max) {
        return { valid: false, error: `Value ${val} for ${field || 'value'} exceeds maximum ${max}` };
      }

      return { valid: true };
    },
  });
}

/**
 * Creates a relational predicate between pre-execution input and post-execution output.
 * e.g., output.balance === input.balance - transaction.amount
 * 
 * @param {string} name 
 * @param {Function} relationFn - (output, input, context) => boolean|{ valid: boolean, error?: string }
 * @param {string} [description]
 * @returns {HoarePredicate}
 */
export function createRelationalPredicate(name, relationFn, description) {
  return new HoarePredicate({
    name,
    description: description || `Relational invariant: ${name}`,
    evaluator: (output, inputContext) => {
      const input = inputContext?.input;
      const context = inputContext?.context;
      return relationFn(output, input, context);
    },
  });
}

// ---------------------------------------------------------------------------
// 2. Hoare Triple Evaluator: {P} C {Q}
// ---------------------------------------------------------------------------

/**
 * Evaluates formal Hoare Triples: {P} C {Q}
 * - P: Preconditions on input and initial state
 * - C: Command / Program execution
 * - Q: Postconditions on output schema, bounds, and relational state
 */
export class HoareTriple {
  /**
   * @param {Object} spec
   * @param {string} [spec.name='HoareTriple'] - Triple identifier
   * @param {Array<HoarePredicate|Function|z.ZodSchema>} [spec.preconditions=[]] - P
   * @param {Function} spec.command - C: async (input, context) => output
   * @param {Array<HoarePredicate|Function|z.ZodSchema>} [spec.postconditions=[]] - Q
   * @param {number} [spec.timeoutMs=5000] - Execution timeout
   */
  constructor(spec) {
    if (!spec || typeof spec.command !== 'function') {
      throw new Error('HoareTriple requires an executable command function C');
    }

    this.name = spec.name || 'HoareTriple';
    this.command = spec.command;
    this.timeoutMs = spec.timeoutMs || 5000;

    this.preconditions = (spec.preconditions || []).map((p, idx) => {
      if (p instanceof HoarePredicate) return p;
      return new HoarePredicate({ name: `Precondition_${idx + 1}`, evaluator: p });
    });

    this.postconditions = (spec.postconditions || []).map((q, idx) => {
      if (q instanceof HoarePredicate) return q;
      return new HoarePredicate({ name: `Postcondition_${idx + 1}`, evaluator: q });
    });
  }

  /**
   * Evaluates the Hoare triple on concrete inputs.
   * 
   * @param {Object} [executionArgs={}]
   * @param {any} [executionArgs.input] - Input arguments
   * @param {any} [executionArgs.context] - Surrounding environment / state context
   * @returns {Promise<{ verified: boolean, phase: string, error?: string, result?: any, executionTimeMs: number, preEvaluation: Array<any>, postEvaluation: Array<any> }>}
   */
  async verify({ input, context = {} } = {}) {
    const startTime = Date.now();
    const preEvaluation = [];
    const postEvaluation = [];

    // Phase 1: Validate Preconditions P
    for (const p of this.preconditions) {
      const evalResult = p.evaluate(input, context);
      preEvaluation.push(evalResult);

      if (!evalResult.valid) {
        log.warn(`[HOARE:P] Precondition violation in "${this.name}": ${evalResult.error}`);
        return {
          verified: false,
          phase: 'precondition',
          error: `Precondition "${p.name}" violated: ${evalResult.error}`,
          failedPredicate: p.name,
          preEvaluation,
          postEvaluation: [],
          executionTimeMs: Date.now() - startTime,
        };
      }
    }

    // Phase 2: Execute Command C under strict timeout
    let output;
    try {
      const executionPromise = Promise.resolve(this.command(input, context));
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`Command timed out after ${this.timeoutMs}ms`)), this.timeoutMs)
      );

      output = await Promise.race([executionPromise, timeoutPromise]);
    } catch (err) {
      log.error(`[HOARE:C] Command failure in "${this.name}":`, err.message);
      return {
        verified: false,
        phase: 'command',
        error: `Command execution failed: ${err.message}`,
        preEvaluation,
        postEvaluation: [],
        executionTimeMs: Date.now() - startTime,
      };
    }

    const execTime = Date.now() - startTime;

    // Phase 3: Validate Postconditions Q
    const inputContext = { input, context };
    for (const q of this.postconditions) {
      const evalResult = q.evaluate(output, inputContext);
      postEvaluation.push(evalResult);

      if (!evalResult.valid) {
        log.warn(`[HOARE:Q] Postcondition violation in "${this.name}": ${evalResult.error}`);
        return {
          verified: false,
          phase: 'postcondition',
          error: `Postcondition "${q.name}" violated: ${evalResult.error}`,
          failedPredicate: q.name,
          result: output,
          preEvaluation,
          postEvaluation,
          executionTimeMs: execTime,
        };
      }
    }

    log.info(`[HOARE] Triple "${this.name}" successfully verified in ${execTime}ms.`);
    return {
      verified: true,
      phase: 'complete',
      result: output,
      executionTimeMs: execTime,
      preEvaluation,
      postEvaluation,
    };
  }
}

/**
 * Functional helper to evaluate a Hoare Triple {P} C {Q}.
 * 
 * @param {Object} spec 
 * @returns {Promise<Object>}
 */
export async function evaluateHoareTriple(spec) {
  const triple = new HoareTriple(spec);
  return triple.verify({ input: spec.input, context: spec.context });
}

// ---------------------------------------------------------------------------
// 3. Static Loop Termination & Non-Divergence Analyzer
// ---------------------------------------------------------------------------

/**
 * Result structure for loop termination verification
 * @typedef {Object} TerminationResult
 * @property {boolean} terminates - True if code is statically proven or highly likely to terminate
 * @property {number} nonDivergenceScore - Confidence score in [0, 1]
 * @property {Array<Object>} loopsFound - Detected loop structures and variants
 * @property {Array<Object>} recursiveFunctions - Detected recursive functions and base cases
 * @property {string[]} violations - Critical non-termination errors (e.g. infinite loop)
 * @property {string[]} warnings - Subtle divergence risks (e.g. step in wrong direction)
 */

/**
 * Verifies code termination and non-divergence via AST/lexical inspection of loop invariants,
 * ranking functions, and recursive base-case guards.
 * 
 * Research Basis:
 * - Floyd (1967) well-founded ranking functions: A loop terminates if there exists a function
 *   V: State -> N such that for every iteration, V(s_{t+1}) < V(s_t).
 * 
 * @param {string} code - JavaScript / ESM source code to inspect
 * @param {Object} [options={}] - Verification parameters
 * @param {number} [options.maxAllowedLoops=50] - Maximum permissible loops in single routine
 * @returns {TerminationResult}
 */
export function verifyTermination(code, options = {}) {
  const violations = [];
  const warnings = [];
  const loopsFound = [];
  const recursiveFunctions = [];

  if (typeof code !== 'string' || code.trim().length === 0) {
    return {
      terminates: false,
      nonDivergenceScore: 0.0,
      loopsFound: [],
      recursiveFunctions: [],
      violations: ['Code is empty or not a string.'],
      warnings: [],
    };
  }

  // Strip comments and string literals to prevent false positives in regex parsing
  const sanitizedCode = code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')       // remove block comments
    .replace(/\/\/[^\n]*/g, ' ')              // remove line comments
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")      // normalize single-quoted strings
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')      // normalize double-quoted strings
    .replace(/`(?:[^`\\]|\\.)*`/g, '``');     // normalize template literals

  // -------------------------------------------------------------------------
  // 1. Blatant Infinite Loop Patterns: while(true), while(1), for(;;) without exits
  // -------------------------------------------------------------------------
  const whileTrueRegex = /while\s*\(\s*(true|1|!0)\s*\)\s*\{([^}]*)\}/gi;
  let match;
  while ((match = whileTrueRegex.exec(sanitizedCode)) !== null) {
    const loopBody = match[2];
    const hasExit = /\b(break|return|throw|process\.exit)\b/.test(loopBody);
    loopsFound.push({
      type: 'while_unconditional',
      condition: match[1],
      hasExitStatement: hasExit,
      guaranteedTerminates: hasExit,
    });

    if (!hasExit) {
      violations.push(`Unbounded infinite loop: while(${match[1]}) lacks exit statement (break, return, throw).`);
    } else {
      warnings.push(`while(${match[1]}) relies on internal conditional break/return.`);
    }
  }

  const forInfiniteRegex = /for\s*\(\s*;\s*;\s*\)\s*\{([^}]*)\}/gi;
  while ((match = forInfiniteRegex.exec(sanitizedCode)) !== null) {
    const loopBody = match[1];
    const hasExit = /\b(break|return|throw|process\.exit)\b/.test(loopBody);
    loopsFound.push({
      type: 'for_unconditional',
      hasExitStatement: hasExit,
      guaranteedTerminates: hasExit,
    });

    if (!hasExit) {
      violations.push('Unbounded infinite loop: for(;;) lacks exit statement (break, return, throw).');
    }
  }

  // -------------------------------------------------------------------------
  // 2. Numeric For-Loops & Ranking Function (Loop Variant) Verification
  // Matches: for (let/var i = start; i < bound; i++) or i--
  // -------------------------------------------------------------------------
  const forNumericRegex = /for\s*\(\s*(?:let|var|const)?\s*([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=\s*([^;]+);\s*\1\s*(<|<=|>|>=|!=)\s*([^;]+);\s*([^)]+)\)\s*\{([^}]*)\}/gi;
  while ((match = forNumericRegex.exec(sanitizedCode)) !== null) {
    const varName = match[1];
    const startVal = match[2].trim();
    const comparator = match[3];
    const boundVal = match[4].trim();
    const updateExpr = match[5].trim();
    const loopBody = match[6];

    let stepDirection = 0; // +1 = incrementing, -1 = decrementing
    if (updateExpr.includes(`${varName}++`) || updateExpr.includes(`++${varName}`) || updateExpr.includes(`${varName} +=`) || updateExpr.includes(`${varName} = ${varName} +`)) {
      stepDirection = 1;
    } else if (updateExpr.includes(`${varName}--`) || updateExpr.includes(`--${varName}`) || updateExpr.includes(`${varName} -=`) || updateExpr.includes(`${varName} = ${varName} -`)) {
      stepDirection = -1;
    }

    // Determine ranking function monotonic decrease
    let terminates = true;
    let rankingFunction = null;

    if (comparator === '<' || comparator === '<=') {
      // Expect loop variable to increase towards bound
      if (stepDirection === 1) {
        rankingFunction = `V(${varName}) = (${boundVal}) - ${varName} >= 0`;
      } else if (stepDirection === -1) {
        terminates = false;
        violations.push(`Divergent loop counter: Variable "${varName}" decrements while bound condition is "${varName} ${comparator} ${boundVal}".`);
      }
    } else if (comparator === '>' || comparator === '>=') {
      // Expect loop variable to decrease towards bound
      if (stepDirection === -1) {
        rankingFunction = `V(${varName}) = ${varName} - (${boundVal}) >= 0`;
      } else if (stepDirection === 1) {
        terminates = false;
        violations.push(`Divergent loop counter: Variable "${varName}" increments while bound condition is "${varName} ${comparator} ${boundVal}".`);
      }
    }

    // Check if loop body mutates counter in contradictory manner
    const bodyMutatesCounter = new RegExp(`\\b${varName}\\s*(=|\\+=|-=)`, 'g').test(loopBody);
    if (bodyMutatesCounter) {
      warnings.push(`Loop counter "${varName}" is mutated directly within loop body; verify monotonic convergence.`);
    }

    loopsFound.push({
      type: 'for_numeric',
      variable: varName,
      comparator,
      startVal,
      boundVal,
      stepDirection: stepDirection === 1 ? 'increment' : (stepDirection === -1 ? 'decrement' : 'unknown'),
      rankingFunction,
      terminates,
    });
  }

  // -------------------------------------------------------------------------
  // 3. Conditional While-Loops & Progress Invariant Verification
  // Matches: while (x > 0) or while (x < limit)
  // -------------------------------------------------------------------------
  const whileCondRegex = /while\s*\(\s*([a-zA-Z_$][a-zA-Z0-9_$]*)\s*(>|<|>=|<=|!=)\s*([^)]+)\)\s*\{([^}]*)\}/gi;
  while ((match = whileCondRegex.exec(sanitizedCode)) !== null) {
    const varName = match[1];
    const comparator = match[2];
    const bound = match[3].trim();
    const loopBody = match[4];

    // Check whether varName is modified within the loop body
    const bodyModifiesVar = new RegExp(`\\b${varName}\\b\\s*(\\+\\+|--|\\+=|-=|\\*=|\\/=|=[^=])`).test(loopBody);
    const hasExit = /\b(break|return|throw|process\.exit)\b/.test(loopBody);

    if (!bodyModifiesVar && !hasExit) {
      violations.push(`While loop condition variable "${varName}" is never updated inside loop body and lacks break/return.`);
    }

    loopsFound.push({
      type: 'while_conditional',
      variable: varName,
      comparator,
      bound,
      bodyModifiesVar,
      hasExit,
      terminates: bodyModifiesVar || hasExit,
    });
  }

  // -------------------------------------------------------------------------
  // 4. Collection Traversal Loops (for..of, for..in)
  // These naturally terminate over finite iterable collections unless modified during iteration
  // -------------------------------------------------------------------------
  const forOfInRegex = /for\s*\(\s*(?:let|var|const)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s+(of|in)\s+([^)]+)\)/gi;
  while ((match = forOfInRegex.exec(sanitizedCode)) !== null) {
    loopsFound.push({
      type: `for_${match[2]}`,
      variable: match[1],
      collection: match[3].trim(),
      terminates: true,
      rankingFunction: `V(iter) = collection.length - index >= 0`,
    });
  }

  // -------------------------------------------------------------------------
  // 5. Recursion & Base-Case Verification
  // Detects named function declarations or expressions that call themselves
  // -------------------------------------------------------------------------
  const funcDeclRegex = /(?:async\s+)?function\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(([^)]*)\)\s*\{([\s\S]*?)\}/gi;
  while ((match = funcDeclRegex.exec(sanitizedCode)) !== null) {
    const fnName = match[1];
    const fnParams = match[2];
    const fnBody = match[3];

    // Check if body contains recursive call to fnName
    const selfCallRegex = new RegExp(`\\b${fnName}\\s*\\(`, 'g');
    const callCount = (fnBody.match(selfCallRegex) || []).length;

    if (callCount > 0) {
      // Look for base-case conditional guards: if, switch, ternary operator
      const hasBaseCaseGuard = /\b(if|switch)\s*\(|\?/.test(fnBody);
      const hasReturnOrThrow = /\b(return|throw)\b/.test(fnBody);

      const guarded = hasBaseCaseGuard && hasReturnOrThrow;

      if (!guarded) {
        violations.push(`Direct recursion in function "${fnName}()" lacks conditional base-case guard (if/switch/ternary with return).`);
      }

      recursiveFunctions.push({
        name: fnName,
        params: fnParams.trim(),
        recursiveCallsCount: callCount,
        hasBaseCaseGuard,
        guaranteedTerminates: guarded,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 6. Non-Divergence Scoring
  // -------------------------------------------------------------------------
  let nonDivergenceScore = 1.0;

  if (violations.length > 0) {
    nonDivergenceScore = Math.max(0.0, 1.0 - violations.length * 0.4);
  } else if (warnings.length > 0) {
    nonDivergenceScore = Math.max(0.6, 1.0 - warnings.length * 0.1);
  }

  const terminates = violations.length === 0;

  return {
    terminates,
    nonDivergenceScore: Number(nonDivergenceScore.toFixed(3)),
    loopsFound,
    recursiveFunctions,
    violations,
    warnings,
  };
}
