/**
 * @file index.js
 * @module CORTEX
 * 
 * Neuroscience Metaphor:
 * The Cortex module represents the cerebral cortex—the seat of high-order executive function,
 * forward modeling, counterfactual deliberation, and cognitive decomposition in the human brain.
 * 
 * Modules:
 * - `planner.js`: Prefrontal cortex executive function, working memory, and LATS tree search.
 * - `world-model.js`: Prefrontal-hippocampal forward simulation, causal dynamics, and empirical risk assessment.
 */

import { Planner, SubgoalSchema, PlanSchema, PlanEvaluationSchema } from './planner.js';
import { WorldModel, TransitionRuleSchema } from './world-model.js';

export {
  Planner,
  SubgoalSchema,
  PlanSchema,
  PlanEvaluationSchema,
  WorldModel,
  TransitionRuleSchema
};

/**
 * Creates and initializes a integrated Cortex instance containing both
 * a Planner and a WorldModel wired together.
 * 
 * @param {Object} [options={}] - Options for Planner and WorldModel.
 * @returns {{planner: Planner, worldModel: WorldModel}}
 */
export function createCortex(options = {}) {
  const worldModel = new WorldModel(options.worldModelOptions || {});
  const planner = new Planner({
    ...options.plannerOptions,
    worldModel
  });

  return {
    planner,
    worldModel
  };
}

export default {
  Planner,
  WorldModel,
  createCortex,
  SubgoalSchema,
  PlanSchema,
  PlanEvaluationSchema,
  TransitionRuleSchema
};
