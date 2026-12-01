/**
 * Oracle Intent Generator — Stage 1
 * 
 * Translates the project config into abstract search intents.
 * An intent is NOT a URL or query — it's a structured description 
 * of what to look for, derived entirely from the config.
 * 
 * When the config changes, the intents change automatically.
 * This is what makes the engine project-agnostic.
 */

import { createLogger } from '../shared/logger.js';

const log = createLogger('ORACLE:INTENTS');

/**
 * Generates search intents from the project configuration.
 * Each intent describes a specific hunt: what business type,
 * in what location, looking for what kind of signals.
 * 
 * @param {Object} config - Active project configuration
 * @returns {Array<Object>} Ordered list of search intents
 */
export function generateSearchIntents(config) {
  const intents = [];
  const targets = config.target_audience?.geographic_targets || [];
  const businessTypes = config.target_audience?.business_types || [];
  const signalHunts = config.signals?.hunt_list || [];

  // Sort targets by priority (lowest number = highest priority)
  const sortedTargets = [...targets].sort((a, b) => a.priority - b.priority);

  for (const target of sortedTargets) {
    for (const bizType of businessTypes) {
      // Primary intent: discover businesses of this type in this city
      intents.push({
        id: `discover:${target.city}:${bizType}`.toLowerCase().replace(/\s+/g, '_'),
        type: 'discovery',
        businessType: bizType,
        city: target.city,
        state: target.state,
        priority: target.priority,
        // The search query that the source adapter will execute
        searchQuery: `${bizType} in ${target.city}`,
        // Signal types to actively look for in results
        activeSignals: signalHunts
          .filter(s => s.priority <= 3) // Top 3 priority signals
          .map(s => s.signal_type),
        // Metadata for tracking
        meta: {
          targetPriority: target.priority,
          businessType: bizType,
          region: `${target.city}, ${target.state}`,
        },
      });
    }
  }

  log.info(`Generated ${intents.length} search intents`, {
    cities: sortedTargets.map(t => t.city),
    businessTypes: businessTypes.length,
    topSignals: signalHunts.slice(0, 3).map(s => s.signal_type),
  });

  return intents;
}

export default generateSearchIntents;
