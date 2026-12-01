/**
 * Synthesizer — Gemini-Powered Pattern Synthesis
 * 
 * Two distinct cognitive tasks:
 * 
 * Task 1 (HIGH temperature): Pattern synthesis & insight generation
 *   Takes raw statistical findings → produces coherent narrative
 *   identifying non-obvious connections and causal hypotheses.
 * 
 * Task 2 (LOW temperature): Config update proposal generation
 *   Takes insights → produces bounded, validated config changes
 *   with predictions, monitoring criteria, and rollback specs.
 */

import { callGemini } from '../strategist/gemini.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('EVO:SYNTH');

/**
 * Task 1 — Synthesize findings into strategic insights.
 * High temperature for analytical creativity.
 */
export async function synthesizeInsights(pillar, findings, recommendations, config) {
  const prompt = `You are the Evolution Node of an autonomous sales intelligence engine called Thinking Organism. You are analyzing the performance data from the "${pillar}" pillar.

YOUR ROLE: You are a scientist embedded in a system you are responsible for improving. You must be rigorous, honest about uncertainty, and conservative in your conclusions.

STATISTICAL FINDINGS:
${JSON.stringify(findings, null, 2)}

PRELIMINARY RECOMMENDATIONS (from deterministic analysis):
${JSON.stringify(recommendations, null, 2)}

TASK:
1. Synthesize these findings into coherent strategic insights — what narrative connects these numbers?
2. Identify non-obvious patterns that pure statistical aggregation might miss.
3. For each insight, assess the confidence level (HIGH/MEDIUM/LOW) based on sample sizes and consistency.
4. Distinguish clearly between what the data SUGGESTS and what it PROVES.
5. Flag any findings that could be confounded — where the apparent cause might not be the real cause.

RULES:
- Do NOT invent data that isn't in the findings
- Do NOT extrapolate beyond what the sample sizes support
- DO identify potential confounds and alternative explanations
- DO suggest what additional data would increase confidence

Return JSON:
{
  "insights": [
    {
      "title": "Short descriptive title",
      "narrative": "2-3 sentence explanation of the pattern",
      "confidence": "HIGH|MEDIUM|LOW",
      "supporting_data": "which specific findings support this",
      "confounds": "what alternative explanations exist",
      "actionable": true/false
    }
  ],
  "overall_assessment": "1-2 sentence summary of the system's health from this pillar's perspective",
  "data_gaps": ["what additional data would help the next analysis"]
}`;

  try {
    const result = await callGemini(prompt, { temperature: 0.65 });
    log.info(`Synthesized ${(result.insights || []).length} insights`);
    return result;
  } catch (err) {
    log.error('Synthesis failed', err.message);
    return {
      insights: [],
      overall_assessment: 'Synthesis unavailable — raw findings preserved',
      data_gaps: [],
    };
  }
}

/**
 * Task 2 — Translate insights into specific config changes.
 * Low temperature for precision.
 */
export async function proposeConfigChanges(pillar, insights, recommendations, currentConfig, config) {
  const maxMagnitude = config?.evolution?.max_change_magnitude || 0.3;
  const hardFloors = {
    min_human_authenticity_score: 6,
    min_messages_per_day: 1,
    max_messages_per_day: 30,
  };

  const prompt = `You are translating strategic insights into specific, bounded configuration changes for the Thinking Organism engine.

PILLAR: ${pillar}
INSIGHTS:
${JSON.stringify(insights, null, 2)}

RECOMMENDATIONS (from analysis):
${JSON.stringify(recommendations, null, 2)}

CURRENT CONFIG (relevant sections):
${JSON.stringify(currentConfig, null, 2)}

CONSTRAINTS:
- Maximum change magnitude: ${maxMagnitude} (sum of absolute weight changes)
- Hard floors that CANNOT be reduced: ${JSON.stringify(hardFloors)}
- Changes must be SMALL and INCREMENTAL — not dramatic
- Each change must have a SPECIFIC predicted effect and monitoring criteria
- Minimum data points floor: 20 (no change based on < 20 observations)

TASK: Propose specific config changes.

Return JSON:
{
  "changes": [
    {
      "config_path": "strategist.angle_weights.PAIN_MIRROR",
      "old_value": 1.0,
      "new_value": 1.2,
      "reasoning": "Why this specific change",
      "predicted_effect": "What measurable outcome is expected",
      "predicted_metric": "reply_rate",
      "predicted_magnitude": 0.05,
      "monitoring_days": 14,
      "rollback_trigger": "If reply_rate drops below X%"
    }
  ],
  "total_magnitude": 0.2,
  "changes_within_bounds": true,
  "summary": "One sentence describing the overall update theme"
}`;

  try {
    const result = await callGemini(prompt, { temperature: 0.15 });

    // Validate magnitude
    if (result.total_magnitude > maxMagnitude) {
      log.warn(`Proposed changes exceed magnitude limit: ${result.total_magnitude} > ${maxMagnitude}`);
      result.changes = result.changes?.slice(0, 1) || []; // Keep only the first change
      result.total_magnitude = result.changes[0]?.predicted_magnitude || 0;
      result.truncated = true;
    }

    log.info(`Proposed ${(result.changes || []).length} config changes (magnitude: ${result.total_magnitude})`);
    return result;
  } catch (err) {
    log.error('Config proposal failed', err.message);
    return { changes: [], total_magnitude: 0, summary: 'Proposal generation failed' };
  }
}

/**
 * Generate the weekly performance report for the human operator.
 */
export async function generateWeeklyReport(pillar, insights, changes, metrics, config) {
  const prompt = `Generate a concise weekly performance report for the human operator of the Thinking Organism sales engine. This must be readable in under 2 minutes.

PILLAR ANALYZED THIS WEEK: ${pillar}

KEY INSIGHTS:
${JSON.stringify(insights?.insights || [], null, 2)}

PROPOSED CHANGES:
${JSON.stringify(changes?.changes || [], null, 2)}

OVERALL ASSESSMENT: ${insights?.overall_assessment || 'N/A'}

RECENT METRICS:
${JSON.stringify(metrics, null, 2)}

FORMAT: Write a brief, human-readable report with:
1. One-line performance summary (improving/stable/declining)
2. The single most important pattern found (2-3 sentences)
3. The proposed change (if any) and its predicted effect
4. Any action required from the human operator

Return JSON:
{
  "subject": "Short subject line for the alert message",
  "report": "The complete report text (plain text, no markdown)",
  "requires_human_action": true/false,
  "action_description": "What the human needs to do (if anything)"
}`;

  try {
    return await callGemini(prompt, { temperature: 0.3 });
  } catch (err) {
    log.error('Report generation failed', err.message);
    return {
      subject: `Evolution Report — ${pillar}`,
      report: `Analysis complete for ${pillar}. ${(insights?.insights || []).length} insights found. ${(changes?.changes || []).length} changes proposed. Review in database.`,
      requires_human_action: false,
    };
  }
}

export default { synthesizeInsights, proposeConfigChanges, generateWeeklyReport };
