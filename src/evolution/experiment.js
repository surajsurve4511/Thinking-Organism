/**
 * Experiment Designer — A/B Test Design & Analysis
 * 
 * When the Evolution Node identifies a suggestive pattern
 * lacking confidence, it designs a controlled experiment
 * to generate the data it needs.
 * 
 * The State Controller reads experiment parameters and
 * implements variant assignment — routing leads based on
 * the experiment spec without understanding the purpose.
 */

import { createExperiment, getActiveExperiments, updateExperiment } from './db-ops.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('EVO:EXPERIMENT');

/**
 * Design an A/B experiment from a recommendation.
 * 
 * @param {string} projectSlug
 * @param {Object} recommendation - From pillar analysis
 * @param {string} pillar - Which pillar generated this
 * @returns {Object} Experiment record
 */
export async function designExperiment(projectSlug, recommendation, pillar) {
  // Check for conflicting active experiments
  const active = await getActiveExperiments(projectSlug);
  const conflicting = active.filter(e => e.variable_tested === recommendation.type);

  if (conflicting.length > 0) {
    log.warn(`Active experiment already testing ${recommendation.type} — skipping`);
    return { designed: false, reason: 'conflicting_experiment', existing: conflicting[0].id };
  }

  const experiment = {
    project_slug: projectSlug,
    name: `${pillar}_${recommendation.type}_${Date.now()}`,
    hypothesis: recommendation.reasoning,
    pillar,
    variable_tested: recommendation.type,
    lead_profile_filter: recommendation.business_type
      ? { business_type: recommendation.business_type }
      : {},
    variants: buildVariants(recommendation),
    sample_split: 0.5,
    success_metric: recommendation.predicted_metric || 'reply_rate',
    duration_days: 28,
    status: 'PROPOSED',
  };

  const expId = await createExperiment(experiment);
  log.info(`Experiment designed: ${experiment.name}`, { id: expId });

  return { designed: true, id: expId, experiment };
}

/**
 * Build experiment variants from a recommendation.
 */
function buildVariants(recommendation) {
  switch (recommendation.type) {
    case 'channel_preference':
      return [
        { name: 'control', channel: recommendation.other_channel, description: 'Current channel' },
        { name: 'treatment', channel: recommendation.preferred_channel, description: 'Proposed preferred channel' },
      ];

    case 'optimize_send_hour':
      return [
        { name: 'control', send_hour: null, description: 'Current timing windows' },
        { name: 'treatment', send_hour: recommendation.best_hour_ist, description: `Weighted to IST ${recommendation.best_hour_ist}:00` },
      ];

    case 'increase_angle_priority':
      return [
        { name: 'control', angle_weight: 1.0, description: 'Current angle weights' },
        { name: 'treatment', angle_weight: 1.3, description: 'Boosted angle weight' },
      ];

    default:
      return [
        { name: 'control', config: 'current', description: 'No change' },
        { name: 'treatment', config: 'proposed', description: recommendation.reasoning },
      ];
  }
}

/**
 * Check if any active experiments have completed their duration.
 */
export async function evaluateCompletedExperiments(projectSlug) {
  const active = await getActiveExperiments(projectSlug);
  const results = [];

  for (const exp of active) {
    if (!exp.ends_at) continue;
    if (new Date(exp.ends_at) > new Date()) continue;

    log.info(`Experiment ${exp.name} has completed its duration — evaluation needed`);

    // Mark as completed — detailed analysis will happen in the next pillar run
    await updateExperiment(exp.id, {
      status: 'COMPLETED',
      results: { evaluation_pending: true, completed_at: new Date().toISOString() },
    });

    results.push({ id: exp.id, name: exp.name, status: 'COMPLETED' });
  }

  return results;
}

/**
 * Activate a proposed experiment (after human review window).
 */
export async function activateExperiment(experimentId) {
  const now = new Date();

  await updateExperiment(experimentId, {
    status: 'ACTIVE',
    started_at: now.toISOString(),
    ends_at: new Date(now.getTime() + 28 * 24 * 60 * 60 * 1000).toISOString(),
  });

  log.info(`Experiment ${experimentId} activated`);
}

export default { designExperiment, evaluateCompletedExperiments, activateExperiment };
