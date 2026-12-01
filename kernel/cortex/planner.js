/**
 * @file planner.js
 * @module CORTEX:PLANNER
 * 
 * Neuroscience Metaphor:
 * Represents the Prefrontal Cortex (specifically the dorsolateral prefrontal cortex, dlPFC),
 * which governs executive function, hierarchical goal decomposition, working memory manipulation,
 * and counterfactual future planning. Just as the dlPFC orchestrates motor and cognitive routines
 * across the brain, the Planner converts abstract objectives into dependency-ordered sub-plans.
 * 
 * Research Basis:
 * - Language Agent Tree Search (LATS) (Zhou et al., ICML 2024 / arXiv:2310.04406):
 *   Synergizes Monte Carlo Tree Search (MCTS), language model generation, and external value evaluation
 *   to explore multi-step decision spaces with reflection and backpropagation.
 * - Plan-and-Solve Prompting (Wang et al., ACL 2023):
 *   Mitigates cognitive drift by explicitly separating strategy formulation from task execution.
 * - Dynamic Causal Replanning:
 *   Sub-graph rewiring when a node fails, retaining unaffected completed sub-plans.
 */

import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';
import { generateCode } from '../../src/shared/codex.js';

const log = createLogger('CORTEX:PLANNER');

/**
 * Zod schema for an individual subgoal.
 */
export const SubgoalSchema = z.object({
  id: z.string().describe('Unique identifier for the subgoal step'),
  description: z.string().describe('Precise natural language description of what to execute'),
  dependencies: z.array(z.string()).default([]).describe('IDs of antecedent subgoals required before this step'),
  estimatedComplexity: z.enum(['low', 'medium', 'high']).default('medium').describe('Estimated cognitive/compute complexity'),
  actionHint: z.string().optional().describe('Suggested tool, capability, or procedure'),
  expectedOutcome: z.string().optional().describe('Expected verifiable postcondition')
});

/**
 * Zod schema for a structured plan.
 */
export const PlanSchema = z.object({
  planId: z.string().describe('Unique ID for the plan'),
  goal: z.string().describe('The primary objective'),
  context: z.record(z.any()).default({}).describe('Environment context or parameters'),
  subgoals: z.array(SubgoalSchema).describe('Ordered array of subgoals'),
  createdAt: z.string().describe('ISO timestamp of plan creation'),
  metadata: z.record(z.any()).optional().describe('Optional planning metadata')
});

/**
 * Zod schema for plan evaluation.
 */
export const PlanEvaluationSchema = z.object({
  score: z.number().min(0).max(1).describe('Feasibility score between 0 and 1'),
  risks: z.array(z.string()).default([]).describe('Identified risks or potential points of failure'),
  confidence: z.number().min(0).max(1).describe('Confidence in evaluation between 0 and 1'),
  reasoning: z.string().optional().describe('Critical analysis explanation')
});

/**
 * Planner: Decomposes complex goals, evaluates candidate paths, searches action trees using LATS,
 * and dynamically replans upon execution failure.
 */
export class Planner {
  /**
   * Initializes the Planner instance.
   * @param {Object} [options={}] - Configuration options.
   * @param {Function} [options.codexFn] - Function to invoke LLM code/text generation.
   * @param {Object} [options.worldModel] - Optional WorldModel instance for internal simulation.
   * @param {number} [options.temperature=0.2] - Sampling temperature for planning.
   */
  constructor(options = {}) {
    this.codexFn = options.codexFn || generateCode;
    this.worldModel = options.worldModel || null;
    this.temperature = options.temperature ?? 0.2;
    this.activePlans = new Map();
  }

  /**
   * Decomposes a high-level goal into an ordered sequence of executable sub-goals.
   * 
   * @param {string} goal - The high-level objective to achieve.
   * @param {Object} [context={}] - Environmental context, capabilities, and constraints.
   * @returns {Promise<{success: boolean, planId: string, goal: string, subgoals: Array<Object>, error?: string}>}
   */
  async decompose(goal, context = {}) {
    log.info(`Decomposing goal: "${goal}"`);
    const planId = `plan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const systemPrompt = `You are the Prefrontal Cortex of Thinking Organism 2.0, an autonomous agent operating system.
Decompose the following user goal into an ordered sequence of executable subgoals with explicit dependencies.
Output ONLY a strict, valid JSON object matching this structure:
{
  "subgoals": [
    {
      "id": "step_1",
      "description": "Clear description of action",
      "dependencies": [],
      "estimatedComplexity": "low" | "medium" | "high",
      "actionHint": "tool_or_function_to_call",
      "expectedOutcome": "Verifiable postcondition"
    }
  ]
}
Do not include markdown fences, comments, or preamble. Return ONLY the JSON object.`;

    const userPrompt = `Goal: ${goal}
Context: ${JSON.stringify(context, null, 2)}`;

    try {
      const rawResponse = await this.codexFn({
        systemPrompt,
        userPrompt,
        temperature: this.temperature
      });

      const parsed = this._extractJson(rawResponse);
      const subgoalsRaw = Array.isArray(parsed?.subgoals) ? parsed.subgoals : [];

      // Validate and normalize subgoals
      const subgoals = subgoalsRaw.map((sg, index) => {
        return {
          id: sg.id || `step_${index + 1}`,
          description: sg.description || String(sg),
          dependencies: Array.isArray(sg.dependencies) ? sg.dependencies : (index > 0 ? [`step_${index}`] : []),
          estimatedComplexity: ['low', 'medium', 'high'].includes(sg.estimatedComplexity) ? sg.estimatedComplexity : 'medium',
          actionHint: sg.actionHint || '',
          expectedOutcome: sg.expectedOutcome || ''
        };
      });

      if (subgoals.length === 0) {
        throw new Error('LLM generated zero subgoals');
      }

      const planRecord = {
        planId,
        goal,
        context,
        subgoals,
        createdAt: new Date().toISOString()
      };

      this.activePlans.set(planId, planRecord);
      log.info(`Goal successfully decomposed into ${subgoals.length} subgoals [${planId}]`);

      return {
        success: true,
        planId,
        goal,
        subgoals,
        createdAt: planRecord.createdAt
      };
    } catch (err) {
      log.warn(`LLM decomposition failed or returned invalid format: ${err.message}. Applying heuristic fallback.`);
      
      // Fallback heuristic plan so we never throw unhandled
      const fallbackSubgoals = [
        {
          id: 'step_1',
          description: `Analyze and prepare prerequisites for: ${goal}`,
          dependencies: [],
          estimatedComplexity: 'low',
          actionHint: 'inspect_context',
          expectedOutcome: 'Prerequisites verified'
        },
        {
          id: 'step_2',
          description: `Execute core workflow for: ${goal}`,
          dependencies: ['step_1'],
          estimatedComplexity: 'high',
          actionHint: 'execute_workflow',
          expectedOutcome: 'Goal achieved'
        },
        {
          id: 'step_3',
          description: `Verify and validate results of: ${goal}`,
          dependencies: ['step_2'],
          estimatedComplexity: 'low',
          actionHint: 'verify_outcome',
          expectedOutcome: 'Verification passed'
        }
      ];

      const fallbackPlan = {
        planId,
        goal,
        context,
        subgoals: fallbackSubgoals,
        createdAt: new Date().toISOString(),
        fallback: true,
        error: err.message
      };

      this.activePlans.set(planId, fallbackPlan);
      return {
        success: true,
        planId,
        goal,
        subgoals: fallbackSubgoals,
        createdAt: fallbackPlan.createdAt,
        fallback: true
      };
    }
  }

  /**
   * Evaluates a plan on feasibility, risks, and confidence using LLM criticism
   * and/or internal World Model causal simulation.
   * 
   * @param {Object} plan - The plan object to evaluate.
   * @param {Object} [worldModel] - Optional WorldModel override.
   * @returns {Promise<{score: number, risks: Array<string>, confidence: number, reasoning?: string}>}
   */
  async evaluatePlan(plan, worldModel = null) {
    const wm = worldModel || this.worldModel;
    const subgoals = plan?.subgoals || [];

    if (!Array.isArray(subgoals) || subgoals.length === 0) {
      return {
        score: 0.0,
        risks: ['Plan has no subgoals or invalid structure'],
        confidence: 0.9,
        reasoning: 'Plan contains no executable steps.'
      };
    }

    log.info(`Evaluating plan feasibility for goal: "${plan.goal || 'unnamed'}" (${subgoals.length} steps)`);

    let wmRisks = [];
    let wmConfidence = 0.8;
    let wmScore = 1.0;

    // 1. World Model Causal Evaluation (if available)
    if (wm && typeof wm.evaluateRisk === 'function') {
      try {
        let currentState = plan.context?.state || 'initial_state';
        for (const sg of subgoals) {
          const riskEval = await wm.evaluateRisk(currentState, sg.description);
          if (riskEval.isRisky) {
            wmRisks.push(...(riskEval.risks || [`Risk in step ${sg.id}: ${sg.description}`]));
            wmScore -= (riskEval.riskScore || 0.2);
          }
          if (typeof wm.predictOutcome === 'function') {
            const pred = await wm.predictOutcome(currentState, sg.description);
            currentState = pred.predictedState || currentState;
            wmConfidence = Math.min(wmConfidence, pred.confidence || 0.7);
          }
        }
        wmScore = Math.max(0.1, Math.min(1.0, wmScore));
      } catch (wmErr) {
        log.warn(`World model simulation encountered an issue: ${wmErr.message}`);
      }
    }

    // 2. LLM Critic Evaluation
    try {
      const systemPrompt = `You are an adversarial plan evaluator and critic for an autonomous agent.
Analyze the following plan for feasibility, hidden dependencies, failure modes, security risks, and completeness.
Output ONLY a strict, valid JSON object matching:
{
  "score": 0.85,
  "risks": ["Risk 1", "Risk 2"],
  "confidence": 0.9,
  "reasoning": "Concise critical evaluation summary"
}
Score must be a float between 0.0 (completely impossible) and 1.0 (guaranteed success).
Do not include markdown fences or preamble.`;

      const userPrompt = `Goal: ${plan.goal}
Context: ${JSON.stringify(plan.context || {}, null, 2)}
Subgoals:
${subgoals.map(s => `- [${s.id}] ${s.description} (deps: ${s.dependencies.join(', ') || 'none'}, complexity: ${s.estimatedComplexity})`).join('\n')}`;

      const rawResponse = await this.codexFn({
        systemPrompt,
        userPrompt,
        temperature: 0.1
      });

      const parsed = this._extractJson(rawResponse);
      const llmScore = typeof parsed?.score === 'number' ? Math.max(0, Math.min(1, parsed.score)) : 0.75;
      const llmRisks = Array.isArray(parsed?.risks) ? parsed.risks : [];
      const llmConfidence = typeof parsed?.confidence === 'number' ? Math.max(0, Math.min(1, parsed.confidence)) : 0.8;
      const reasoning = parsed?.reasoning || 'Evaluated via cognitive critic';

      // Combine LLM score and World Model score
      const combinedScore = wm ? (llmScore * 0.6 + wmScore * 0.4) : llmScore;
      const combinedConfidence = wm ? (llmConfidence * 0.6 + wmConfidence * 0.4) : llmConfidence;
      const combinedRisks = Array.from(new Set([...wmRisks, ...llmRisks]));

      return {
        score: parseFloat(combinedScore.toFixed(3)),
        risks: combinedRisks,
        confidence: parseFloat(combinedConfidence.toFixed(3)),
        reasoning
      };
    } catch (err) {
      log.warn(`LLM evaluation fallback triggered: ${err.message}`);
      // Rule-based fallback evaluation
      const dependencyIds = new Set(subgoals.map(s => s.id));
      const missingDeps = [];
      for (const sg of subgoals) {
        for (const dep of sg.dependencies) {
          if (!dependencyIds.has(dep)) {
            missingDeps.push(`Step ${sg.id} depends on missing step ${dep}`);
          }
        }
      }

      const score = missingDeps.length > 0 ? 0.4 : (wm ? wmScore : 0.75);
      return {
        score: parseFloat(score.toFixed(3)),
        risks: [...wmRisks, ...missingDeps],
        confidence: 0.6,
        reasoning: missingDeps.length > 0 ? 'Plan has unresolved dependencies' : 'Heuristic evaluation passed'
      };
    }
  }

  /**
   * Given multiple candidate plans, evaluates and selects the highest-scoring candidate.
   * 
   * @param {Array<Object>} candidates - List of candidate plans.
   * @returns {Promise<{bestPlan: Object|null, bestScore: number, bestEvaluation: Object|null, rankedCandidates: Array<Object>}>}
   */
  async selectBestPlan(candidates) {
    if (!Array.isArray(candidates) || candidates.length === 0) {
      return {
        bestPlan: null,
        bestScore: 0,
        bestEvaluation: null,
        rankedCandidates: []
      };
    }

    if (candidates.length === 1) {
      const evaluation = candidates[0].evaluation || await this.evaluatePlan(candidates[0]);
      return {
        bestPlan: candidates[0],
        bestScore: evaluation.score,
        bestEvaluation: evaluation,
        rankedCandidates: [{ plan: candidates[0], evaluation, score: evaluation.score }]
      };
    }

    log.info(`Selecting best plan from ${candidates.length} candidates`);

    const evaluated = await Promise.all(
      candidates.map(async (candidate) => {
        const evaluation = candidate.evaluation || await this.evaluatePlan(candidate);
        // Composite rank: score weighted with confidence
        const compositeRank = evaluation.score * 0.7 + evaluation.confidence * 0.3;
        return {
          plan: candidate,
          evaluation,
          score: evaluation.score,
          compositeRank
        };
      })
    );

    evaluated.sort((a, b) => b.compositeRank - a.compositeRank);

    return {
      bestPlan: evaluated[0].plan,
      bestScore: evaluated[0].score,
      bestEvaluation: evaluated[0].evaluation,
      rankedCandidates: evaluated
    };
  }

  /**
   * Re-plans an existing workflow when an execution step encounters failure.
   * Computes state deltas, retains unaffected prior work, and generates adapted workarounds.
   * 
   * @param {Object} originalPlan - The original plan object.
   * @param {string|Object} failedStep - The step identifier or step object that failed.
   * @param {Object|string} errorContext - Error message, stack trace, or environmental diagnosis.
   * @returns {Promise<{success: boolean, replanned: boolean, planId: string, subgoals: Array<Object>, originalPlanId: string, failedStepId: string}>}
   */
  async replan(originalPlan, failedStep, errorContext) {
    const failedStepId = typeof failedStep === 'string' ? failedStep : (failedStep?.id || 'unknown_step');
    log.warn(`Replanning triggered for plan [${originalPlan?.planId}] at step [${failedStepId}]`);

    const subgoals = originalPlan?.subgoals || [];
    const failedIndex = subgoals.findIndex(s => s.id === failedStepId);
    const completedSteps = failedIndex >= 0 ? subgoals.slice(0, failedIndex) : [];
    const remainingSteps = failedIndex >= 0 ? subgoals.slice(failedIndex) : subgoals;

    const systemPrompt = `You are the Dynamic Causal Re-Planner of Thinking Organism 2.0.
A step in an active plan has failed. Your task is to generate an adapted plan that repairs or works around this failure.
CRITICAL RULES:
1. Preserve completed antecedent steps.
2. Replace or remediate the failed step with alternative actions (different tool, fallback method, or error recovery).
3. Update downstream dependencies so valid remaining work can resume.
4. Output ONLY valid JSON matching:
{
  "adaptedSubgoals": [
    {
      "id": "step_id",
      "description": "Clear action description",
      "dependencies": ["prior_step_id"],
      "estimatedComplexity": "low" | "medium" | "high",
      "actionHint": "suggested_tool",
      "expectedOutcome": "Outcome"
    }
  ]
}`;

    const userPrompt = `Goal: ${originalPlan?.goal}
Context: ${JSON.stringify(originalPlan?.context || {}, null, 2)}
Completed Steps:
${completedSteps.map(s => `- [${s.id}] ${s.description} (DONE)`).join('\n') || 'None'}

Failed Step: [${failedStepId}]
Error Context: ${typeof errorContext === 'object' ? JSON.stringify(errorContext) : String(errorContext)}

Remaining / Downstream Steps Originally Planned:
${remainingSteps.map(s => `- [${s.id}] ${s.description} (deps: ${s.dependencies.join(', ')})`).join('\n')}`;

    try {
      const rawResponse = await this.codexFn({
        systemPrompt,
        userPrompt,
        temperature: 0.2
      });

      const parsed = this._extractJson(rawResponse);
      const adaptedList = Array.isArray(parsed?.adaptedSubgoals) ? parsed.adaptedSubgoals : [];

      if (adaptedList.length === 0) {
        throw new Error('LLM did not return adapted subgoals');
      }

      // Merge completed steps with adapted steps
      const fullReplannedSubgoals = [
        ...completedSteps.map(s => ({ ...s, status: 'completed' })),
        ...adaptedList.map((s, idx) => ({
          id: s.id || `replan_${idx + 1}`,
          description: s.description || String(s),
          dependencies: Array.isArray(s.dependencies) ? s.dependencies : (completedSteps.length > 0 ? [completedSteps[completedSteps.length - 1].id] : []),
          estimatedComplexity: ['low', 'medium', 'high'].includes(s.estimatedComplexity) ? s.estimatedComplexity : 'medium',
          actionHint: s.actionHint || '',
          expectedOutcome: s.expectedOutcome || '',
          status: 'pending'
        }))
      ];

      const newPlanId = `plan_replan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const replannedRecord = {
        planId: newPlanId,
        originalPlanId: originalPlan?.planId || 'unknown',
        goal: originalPlan?.goal,
        context: originalPlan?.context || {},
        subgoals: fullReplannedSubgoals,
        failedStepId,
        replannedAt: new Date().toISOString()
      };

      this.activePlans.set(newPlanId, replannedRecord);
      log.info(`Replanning successful! New plan [${newPlanId}] has ${fullReplannedSubgoals.length} subgoals.`);

      return {
        success: true,
        replanned: true,
        planId: newPlanId,
        originalPlanId: originalPlan?.planId,
        failedStepId,
        subgoals: fullReplannedSubgoals
      };
    } catch (err) {
      log.warn(`LLM replanning failed: ${err.message}. Synthesizing deterministic workaround.`);
      
      const fallbackWorkaround = [
        ...completedSteps.map(s => ({ ...s, status: 'completed' })),
        {
          id: `${failedStepId}_workaround`,
          description: `Execute alternative fallback routine for failed step: ${failedStepId} (Error: ${String(errorContext).slice(0, 80)})`,
          dependencies: completedSteps.length > 0 ? [completedSteps[completedSteps.length - 1].id] : [],
          estimatedComplexity: 'high',
          actionHint: 'execute_fallback_action',
          expectedOutcome: 'Fallback recovery verified',
          status: 'pending'
        },
        ...remainingSteps.filter(s => s.id !== failedStepId).map(s => ({
          ...s,
          dependencies: s.dependencies.map(d => d === failedStepId ? `${failedStepId}_workaround` : d),
          status: 'pending'
        }))
      ];

      const fallbackPlanId = `plan_fallback_${Date.now()}`;
      return {
        success: true,
        replanned: true,
        planId: fallbackPlanId,
        originalPlanId: originalPlan?.planId,
        failedStepId,
        subgoals: fallbackWorkaround,
        fallback: true
      };
    }
  }

  /**
   * Language Agent Tree Search (LATS)-inspired tree expansion.
   * Generates `breadth` alternative branches from a node, evaluates each branch,
   * and expands the most promising paths up to `depth` levels.
   * 
   * @param {Object} node - The current root or branch node to expand.
   * @param {number} [depth=2] - Search depth limit.
   * @param {number} [breadth=2] - Number of candidate actions to generate per node.
   * @returns {Promise<{rootNode: Object, totalNodesExpanded: number, bestPath: Array<Object>, bestScore: number}>}
   */
  async expandTree(node, depth = 2, breadth = 2) {
    const root = {
      id: node.id || `node_root_${Date.now()}`,
      state: node.state || 'initial',
      goal: node.goal || 'unspecified_goal',
      planSoFar: node.planSoFar || [],
      action: node.action || null,
      score: node.score || 0.5,
      confidence: node.confidence || 0.5,
      children: [],
      depth: 0,
      parentId: null
    };

    let totalNodesExpanded = 0;
    log.info(`Expanding LATS tree from root [${root.id}] (depth=${depth}, breadth=${breadth})`);

    const expandRecursive = async (currentNode, currentDepth) => {
      if (currentDepth >= depth) return;

      totalNodesExpanded++;
      const candidates = await this._generateAlternativeActions(currentNode, breadth);

      for (const candidate of candidates) {
        const childId = `node_${currentDepth + 1}_${Math.random().toString(36).slice(2, 7)}`;
        
        // Evaluate candidate branch
        const candidatePlan = {
          goal: root.goal,
          subgoals: [...currentNode.planSoFar, candidate]
        };
        const evaluation = await this.evaluatePlan(candidatePlan);

        const childNode = {
          id: childId,
          state: candidate.expectedOutcome || `state_after_${candidate.id}`,
          goal: root.goal,
          planSoFar: [...currentNode.planSoFar, candidate],
          action: candidate,
          score: evaluation.score,
          confidence: evaluation.confidence,
          risks: evaluation.risks,
          children: [],
          depth: currentDepth + 1,
          parentId: currentNode.id
        };

        currentNode.children.push(childNode);

        // Recurse on promising children (score >= 0.4)
        if (childNode.score >= 0.4 && currentDepth + 1 < depth) {
          await expandRecursive(childNode, currentDepth + 1);
        }
      }

      // Backpropagate value: node's value is max of child values
      if (currentNode.children.length > 0) {
        const maxChildScore = Math.max(...currentNode.children.map(c => c.score));
        currentNode.score = Math.max(currentNode.score, maxChildScore);
      }
    };

    await expandRecursive(root, 0);

    // Find best trajectory
    const { path: bestPath, score: bestScore } = this._findBestPath(root);

    return {
      rootNode: root,
      totalNodesExpanded,
      bestPath,
      bestScore
    };
  }

  /**
   * Helper to generate alternative candidate actions for LATS expansion.
   * @private
   */
  async _generateAlternativeActions(node, breadth) {
    try {
      const systemPrompt = `You are generating alternative next tactical steps for an autonomous agent tree search (LATS).
Given the current goal and the sequence executed so far, generate exactly ${breadth} distinct, plausible next action alternatives.
Return ONLY valid JSON matching:
{
  "alternatives": [
    {
      "id": "action_step",
      "description": "Tactical action description",
      "dependencies": [],
      "estimatedComplexity": "low" | "medium" | "high",
      "actionHint": "tool_or_strategy",
      "expectedOutcome": "Anticipated postcondition"
    }
  ]
}`;

      const userPrompt = `Goal: ${node.goal}
State: ${node.state}
Plan so far:
${node.planSoFar.map(p => `- ${p.description}`).join('\n') || 'None'}`;

      const raw = await this.codexFn({
        systemPrompt,
        userPrompt,
        temperature: 0.4
      });

      const parsed = this._extractJson(raw);
      if (Array.isArray(parsed?.alternatives) && parsed.alternatives.length > 0) {
        return parsed.alternatives.slice(0, breadth).map((alt, idx) => ({
          id: alt.id || `alt_${node.depth + 1}_${idx + 1}`,
          description: alt.description || String(alt),
          dependencies: alt.dependencies || [],
          estimatedComplexity: alt.estimatedComplexity || 'medium',
          actionHint: alt.actionHint || '',
          expectedOutcome: alt.expectedOutcome || ''
        }));
      }
    } catch (_) {
      // Heuristic fallback branches
    }

    // Deterministic fallback alternatives
    const alts = [];
    for (let i = 1; i <= breadth; i++) {
      alts.push({
        id: `branch_${node.depth + 1}_option_${i}`,
        description: `Explore pathway ${i} towards ${node.goal}`,
        dependencies: node.planSoFar.length > 0 ? [node.planSoFar[node.planSoFar.length - 1].id] : [],
        estimatedComplexity: i === 1 ? 'low' : 'medium',
        actionHint: `pathway_strategy_${i}`,
        expectedOutcome: `Partial progress via branch ${i}`
      });
    }
    return alts;
  }

  /**
   * Finds the highest scoring path from root to leaf in an expanded tree.
   * @private
   */
  _findBestPath(root) {
    let bestScore = root.score;
    let bestPath = [root];

    const traverse = (node, currentPath) => {
      if (!node.children || node.children.length === 0) {
        const pathScore = node.score;
        if (pathScore > bestScore || (pathScore === bestScore && currentPath.length > bestPath.length)) {
          bestScore = pathScore;
          bestPath = [...currentPath];
        }
        return;
      }

      for (const child of node.children) {
        traverse(child, [...currentPath, child]);
      }
    };

    traverse(root, [root]);
    return { path: bestPath, score: bestScore };
  }

  /**
   * Robust JSON extractor that strips markdown fences, preambles, and handles common formatting bugs.
   * @private
   */
  _extractJson(text) {
    if (!text || typeof text !== 'string') return null;

    let clean = text.trim();
    // Remove markdown code fences if present
    clean = clean.replace(/^```[a-zA-Z0-9_-]*\n/gm, '').replace(/```$/gm, '').trim();

    // Try direct parse first
    try {
      return JSON.parse(clean);
    } catch (_) {}

    // Find first '{' and last '}'
    const firstBrace = clean.indexOf('{');
    const lastBrace = clean.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      const candidate = clean.slice(firstBrace, lastBrace + 1);
      try {
        return JSON.parse(candidate);
      } catch (_) {}
    }

    // Try finding array '[' and ']'
    const firstBracket = clean.indexOf('[');
    const lastBracket = clean.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket !== -1 && lastBracket > firstBracket) {
      const candidate = clean.slice(firstBracket, lastBracket + 1);
      try {
        return { subgoals: JSON.parse(candidate) };
      } catch (_) {}
    }

    return null;
  }

  /**
   * Serializes a plan to a JSON string for checkpointing.
   * @param {Object} plan 
   * @returns {string}
   */
  serializePlan(plan) {
    return JSON.stringify(plan, null, 2);
  }

  /**
   * Deserializes a plan JSON string into a structured plan object.
   * @param {string} jsonStr 
   * @returns {Object}
   */
  deserializePlan(jsonStr) {
    try {
      const parsed = JSON.parse(jsonStr);
      return parsed;
    } catch (err) {
      log.error(`Failed to deserialize plan: ${err.message}`);
      return null;
    }
  }
}

export default Planner;
