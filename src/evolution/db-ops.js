/**
 * Evolution Node Database Operations
 * 
 * Reads the complete historical record of every decision
 * every agent has ever made and every outcome produced.
 * Writes evolution runs, predictions, and config updates.
 */

import supabase from '../shared/supabase.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('EVO:DB');

// ═══════════════════════════════════════
// ANALYTICS QUERIES — Reading the System's Memory
// ═══════════════════════════════════════

/**
 * Get angle effectiveness data from the Phase 0 analytics view.
 */
export async function getAngleEffectiveness() {
  const { data, error } = await supabase.from('v_angle_effectiveness').select('*');
  if (error) { log.error('angle effectiveness query failed', error.message); return []; }
  return data || [];
}

/**
 * Get signal effectiveness data.
 */
export async function getSignalEffectiveness() {
  const { data, error } = await supabase.from('v_signal_effectiveness').select('*');
  if (error) { log.error('signal effectiveness query failed', error.message); return []; }
  return data || [];
}

/**
 * Get channel performance data.
 */
export async function getChannelPerformance() {
  const { data, error } = await supabase.from('v_channel_performance').select('*');
  if (error) { log.error('channel performance query failed', error.message); return []; }
  return data || [];
}

/**
 * Get funnel dropoff data.
 */
export async function getFunnelDropoff() {
  const { data, error } = await supabase.from('v_funnel_dropoff').select('*');
  if (error) { log.error('funnel dropoff query failed', error.message); return []; }
  return data || [];
}

/**
 * Get pipeline velocity data.
 */
export async function getPipelineVelocity() {
  const { data, error } = await supabase.from('v_pipeline_velocity').select('*');
  if (error) { log.error('pipeline velocity query failed', error.message); return []; }
  return data || [];
}

/**
 * Get system health data.
 */
export async function getSystemHealth() {
  const { data, error } = await supabase.from('v_system_health').select('*');
  if (error) { log.error('system health query failed', error.message); return []; }
  return data || [];
}

/**
 * Get discovery source ROI.
 */
export async function getDiscoverySourceROI() {
  const { data, error } = await supabase.from('v_discovery_source_roi').select('*');
  if (error) { log.error('discovery ROI query failed', error.message); return []; }
  return data || [];
}

/**
 * Get pipeline metrics for a time window.
 */
export async function getPipelineMetrics(projectSlug, since, until = null) {
  let query = supabase
    .from('pipeline_metrics')
    .select('*')
    .eq('project_slug', projectSlug)
    .gte('recorded_at', since)
    .order('recorded_at', { ascending: true });

  if (until) query = query.lte('recorded_at', until);

  const { data, error } = await query;
  if (error) { log.error('pipeline metrics query failed', error.message); return []; }
  return data || [];
}

/**
 * Get detailed message performance — messages with outcomes.
 */
export async function getMessagePerformance(projectSlug, since) {
  const { data, error } = await supabase
    .from('lead_messages')
    .select(`
      id, lead_id, touchpoint_number, channel, angle_type,
      human_authenticity_score, personalization_level,
      status, sent_at, delivered_at, scheduled_at,
      reply_received, quality_gate_passed, quality_gate_details,
      leads!inner(business_name, city, current_state, business_type)
    `)
    .eq('project_slug', projectSlug)
    .gte('created_at', since)
    .not('status', 'eq', 'QUEUED');

  if (error) { log.error('message performance query failed', error.message); return []; }
  return data || [];
}

/**
 * Get disqualification analysis.
 */
export async function getDisqualificationAnalysis() {
  const { data, error } = await supabase.from('v_disqualification_analysis').select('*');
  if (error) { log.error('disqualification analysis failed', error.message); return []; }
  return data || [];
}

/**
 * Count total leads that have reached at least CONTACTED state.
 */
export async function getContactedLeadCount(projectSlug) {
  const terminalStates = [
    'CONTACTED', 'FOLLOW_UP_1_SCHEDULED', 'FOLLOW_UP_1_SENT',
    'FOLLOW_UP_2_SCHEDULED', 'FOLLOW_UP_2_SENT',
    'REPLIED', 'HUMAN_HANDOVER', 'CONVERTED', 'LOST', 'DORMANT',
  ];

  const { count, error } = await supabase
    .from('leads')
    .select('id', { count: 'exact', head: true })
    .in('current_state', terminalStates);

  if (error) return 0;
  return count || 0;
}

// ═══════════════════════════════════════
// EVOLUTION RUN MANAGEMENT
// ═══════════════════════════════════════

export async function createEvolutionRun(run) {
  const { data, error } = await supabase
    .from('evolution_runs')
    .insert(run)
    .select('id')
    .single();

  if (error) { log.error('create evolution run failed', error.message); throw error; }
  return data.id;
}

export async function updateEvolutionRun(runId, updates) {
  const { error } = await supabase
    .from('evolution_runs')
    .update(updates)
    .eq('id', runId);

  if (error) { log.error('update evolution run failed', error.message); throw error; }
}

export async function getLastEvolutionRun(projectSlug) {
  const { data } = await supabase
    .from('evolution_runs')
    .select('*')
    .eq('project_slug', projectSlug)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  return data;
}

export async function getRecentRuns(projectSlug, limit = 4) {
  const { data } = await supabase
    .from('evolution_runs')
    .select('*')
    .eq('project_slug', projectSlug)
    .order('created_at', { ascending: false })
    .limit(limit);

  return data || [];
}

// ═══════════════════════════════════════
// EXPERIMENT MANAGEMENT
// ═══════════════════════════════════════

export async function getActiveExperiments(projectSlug) {
  const { data } = await supabase
    .from('experiments')
    .select('*')
    .eq('project_slug', projectSlug)
    .eq('status', 'ACTIVE');

  return data || [];
}

export async function createExperiment(experiment) {
  const { data, error } = await supabase
    .from('experiments')
    .insert(experiment)
    .select('id')
    .single();

  if (error) { log.error('create experiment failed', error.message); throw error; }
  return data.id;
}

export async function updateExperiment(expId, updates) {
  await supabase.from('experiments').update(updates).eq('id', expId);
}

// ═══════════════════════════════════════
// PREDICTION TRACKING
// ═══════════════════════════════════════

export async function storePrediction(prediction) {
  const { data, error } = await supabase
    .from('config_change_predictions')
    .insert(prediction)
    .select('id')
    .single();

  if (error) { log.error('store prediction failed', error.message); return null; }
  return data.id;
}

export async function getUnevaluatedPredictions(projectSlug) {
  const { data } = await supabase
    .from('config_change_predictions')
    .select('*')
    .eq('project_slug', projectSlug)
    .is('prediction_accurate', null)
    .lte('monitoring_end', new Date().toISOString());

  return data || [];
}

// ═══════════════════════════════════════
// CONFIG MANAGEMENT
// ═══════════════════════════════════════

export async function getCurrentConfig(projectSlug) {
  const { data } = await supabase
    .from('project_configs')
    .select('*')
    .eq('project_slug', projectSlug)
    .single();

  return data;
}

export async function createConfigVersion(projectSlug, config, changelog) {
  const { data, error } = await supabase.rpc('create_config_version', {
    p_project_slug: projectSlug,
    p_config: config,
    p_changelog: changelog,
  });

  if (error) { log.error('create config version failed', error.message); throw error; }
  return data;
}

/**
 * Log a system error.
 */
export async function logSystemError(errorType, errorMessage, context = {}) {
  await supabase.from('system_error_log').insert({
    agent: 'EVOLUTION_NODE',
    error_type: errorType,
    error_message: errorMessage,
    error_context: context,
    project_slug: context.projectSlug || null,
    severity: context.severity || 'medium',
  });
}

export default {
  getAngleEffectiveness, getSignalEffectiveness, getChannelPerformance,
  getFunnelDropoff, getPipelineVelocity, getSystemHealth, getDiscoverySourceROI,
  getPipelineMetrics, getMessagePerformance, getDisqualificationAnalysis,
  getContactedLeadCount,
  createEvolutionRun, updateEvolutionRun, getLastEvolutionRun, getRecentRuns,
  getActiveExperiments, createExperiment, updateExperiment,
  storePrediction, getUnevaluatedPredictions,
  getCurrentConfig, createConfigVersion, logSystemError,
};
