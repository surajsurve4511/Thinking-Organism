/**
 * Hippocampus Module — Tiered Biological Memory Subsystem
 * 
 * @module kernel/hippocampus
 * 
 * Neuroscience Metaphor:
 * Modeled after the mammalian hippocampal formation (dentate gyrus, CA3, CA1, subiculum)
 * and its recurrent interactions with the prefrontal cortex (working memory),
 * neocortical temporal lobes (semantic knowledge networks), and basal ganglia-cerebellum
 * motor loops (procedural skill routines).
 * 
 * Architecture:
 * 1. Working Memory (PFC / Hippocampal Transient Buffer): Active context window, token budgets, LRU/priority eviction, LLM context compression, state snapshot/restore.
 * 2. Episodic Memory (Hippocampus Proper CA3/CA1): Chronological event traces, hybrid semantic recall, ExpeL heuristic extraction, sleep-cycle consolidation.
 * 3. Semantic Memory (Neocortex / Anterior Temporal Lobe): Persistent knowledge graph triples (?s, ?p, ?o), spreading activation graph traversal, Bayesian belief updates, contradiction resolution.
 * 4. Procedural Memory (Basal Ganglia / Cerebellum): Compiled native tool library, TF-IDF task matching, execution reliability tracking, Morphic Cerebellum integration.
 * 
 * Research Basis:
 * - Baddeley, A. (2000). The episodic buffer: a new component of working memory?
 * - Zhao et al. (2023). ExpeL: LLM Agents Are Augmentable with Experiential Learning.
 * - Packer et al. (2023). MemGPT: Towards LLMs as Operating Systems.
 * - Shinn et al. (2023). Reflexion: Language Agents with Verbal Reinforcement Learning.
 * - Wang et al. (2023). Voyager: An Open-Ended Embodied Agent with Large Language Models.
 * - Collins & Loftus (1975). A spreading-activation theory of semantic processing.
 */

import { WorkingMemory } from './working-memory.js';
import { EpisodicMemory } from './episodic-memory.js';
import { SemanticMemory } from './semantic-memory.js';
import { ProceduralMemory } from './procedural-memory.js';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('HIPPOCAMPUS:CORE');

/**
 * Unified Hippocampus Coordinator Class
 * 
 * Harmonizes the four tiers of biological memory into a single coherent interface
 * for autonomous agent perception, cognition, skill retrieval, and consolidation.
 */
export class Hippocampus {
  /**
   * Initializes the unified Hippocampus subsystem with its 4 memory tiers.
   * 
   * @param {Object} [options={}]
   * @param {Object} [options.working] - WorkingMemory options
   * @param {Object} [options.episodic] - EpisodicMemory options
   * @param {Object} [options.semantic] - SemanticMemory options
   * @param {Object} [options.procedural] - ProceduralMemory options
   */
  constructor(options = {}) {
    this.options = options;

    /** @type {WorkingMemory} */
    this.working = new WorkingMemory(options.working || {});

    /** @type {EpisodicMemory} */
    this.episodic = new EpisodicMemory(options.episodic || {});

    /** @type {SemanticMemory} */
    this.semantic = new SemanticMemory(options.semantic || {});

    /** @type {ProceduralMemory} */
    this.procedural = new ProceduralMemory(options.procedural || {});

    this.initialized = false;
    log.info('Hippocampus 4-tier memory architecture instantiated');
  }

  /**
   * Initializes schemas and persistent connections across all memory tiers.
   * 
   * @returns {Promise<{ success: boolean, initialized: boolean, details?: Object, error?: string }>}
   */
  async initialize() {
    try {
      log.info('Initializing all Hippocampus memory subsystems...');

      const [episodicRes, semanticRes, proceduralRes] = await Promise.all([
        this.episodic.initSchema(),
        this.semantic.initSchema(),
        this.procedural.initSchema()
      ]);

      const success = (episodicRes.success ?? true) &&
                      (semanticRes.success ?? true) &&
                      (proceduralRes.success ?? true);

      this.initialized = success;

      log.info(`Hippocampus initialization complete (success: ${success})`);

      return {
        success,
        initialized: this.initialized,
        details: {
          episodic: episodicRes,
          semantic: semanticRes,
          procedural: proceduralRes
        }
      };
    } catch (err) {
      log.error(`Failed to initialize Hippocampus: ${err.message}`, { error: err.stack });
      return { success: false, initialized: false, error: err.message };
    }
  }

  /**
   * Ingests a new experience across the tiered memory system:
   * 1. Records chronological trace in Episodic Memory.
   * 2. Adds salient salient observation into Working Memory.
   * 3. Indexes any semantic facts extracted from the experience.
   * 4. Logs tool execution telemetry if applicable.
   * 
   * @param {Object} experience
   * @param {string} [experience.agentId] - Performing agent ID
   * @param {string} experience.action - Action name
   * @param {any} [experience.input] - Input payload
   * @param {any} [experience.output] - Output result
   * @param {'SUCCESS'|'FAILURE'|'PARTIAL'|'SKIPPED'} [experience.outcome='SUCCESS'] - Outcome
   * @param {string[]} [experience.tags] - Categorical tags
   * @param {Object} [experience.metadata] - Metadata
   * @param {Array<{ subject: string, predicate: string, object: string, confidence?: number, source?: string }>} [experience.facts] - Associated facts
   * @param {{ toolName: string, latencyMs: number }} [experience.toolUsage] - Tool telemetry
   * @returns {Promise<{ success: boolean, eventId?: number, workingItemId?: string, factsAdded?: number, error?: string }>}
   */
  async remember(experience) {
    try {
      if (!this.initialized) {
        await this.initialize();
      }

      // 1. Record to Episodic Memory
      const episodicRes = await this.episodic.recordEvent({
        agentId: experience.agentId,
        action: experience.action,
        input: experience.input,
        output: experience.output,
        outcome: experience.outcome || 'SUCCESS',
        tags: experience.tags || [],
        metadata: experience.metadata || {}
      });

      // 2. Add high-salience trace to Working Memory
      const priority = experience.outcome === 'FAILURE' ? 8 : (experience.outcome === 'SUCCESS' ? 6 : 4);
      const workingContent = {
        action: experience.action,
        outcome: experience.outcome || 'SUCCESS',
        summary: typeof experience.output === 'object' ? JSON.stringify(experience.output).slice(0, 200) : String(experience.output || '').slice(0, 200),
        eventId: episodicRes.eventId
      };

      const workingRes = await this.working.add(workingContent, priority, 'observation');

      // 3. Extract and ingest semantic facts if provided
      let factsAdded = 0;
      if (Array.isArray(experience.facts) && experience.facts.length > 0) {
        for (const fact of experience.facts) {
          if (fact.subject && fact.predicate && fact.object) {
            const factRes = await this.semantic.addFact(
              fact.subject,
              fact.predicate,
              fact.object,
              fact.confidence ?? 0.9,
              fact.source || `episodic_event_${episodicRes.eventId}`,
              `Derived from ${experience.action}`,
              experience.tags?.[0] || 'general'
            );
            if (factRes.success) factsAdded++;
          }
        }
      }

      // 4. Record tool usage telemetry if provided
      if (experience.toolUsage && experience.toolUsage.toolName) {
        await this.procedural.recordUsage(
          experience.toolUsage.toolName,
          experience.input,
          experience.output,
          experience.outcome === 'SUCCESS',
          experience.toolUsage.latencyMs || 0
        );
      }

      return {
        success: true,
        eventId: episodicRes.eventId,
        workingItemId: workingRes.item?.id,
        factsAdded
      };
    } catch (err) {
      log.error(`Hippocampus remember error: ${err.message}`, { error: err.stack });
      return { success: false, error: err.message };
    }
  }

  /**
   * Unified multi-tiered recall for reasoning and task execution:
   * Retrieves active items from working memory, relevant past experiences from episodic memory,
   * factual knowledge and graph associations from semantic memory, and suggested compiled tools.
   * 
   * @param {string} query - Natural language query or current task context
   * @param {Object} [options={}] - Recall configuration options
   * @param {string} [options.agentId] - Filter episodic memory by agent
   * @param {number} [options.episodicLimit=5] - Maximum episodic traces
   * @param {number} [options.semanticDepth=2] - Graph traversal depth for entities
   * @param {number} [options.toolLimit=3] - Maximum recommended tools
   * @returns {Promise<{ success: boolean, query: string, context?: Object, error?: string }>}
   */
  async recall(query, options = {}) {
    try {
      if (!this.initialized) {
        await this.initialize();
      }

      const {
        agentId,
        episodicLimit = 5,
        semanticDepth = 2,
        toolLimit = 3
      } = options;

      // Parallel retrieval across memory tiers
      const [workingRes, episodicRes, proceduralRes] = await Promise.all([
        this.working.get(),
        this.episodic.recall(query, { agentId, limit: episodicLimit }),
        this.procedural.findToolForTask(query, { topK: toolLimit })
      ]);

      // Extract entity candidates from query words for semantic graph lookup
      const words = (query || '')
        .replace(/[^a-zA-Z0-9_\s]/g, '')
        .split(/\s+/)
        .filter(w => w.length >= 3);

      const semanticRelated = [];
      for (const word of words.slice(0, 3)) {
        const relatedRes = await this.semantic.findRelated(word, semanticDepth);
        if (relatedRes.success && relatedRes.nodes && relatedRes.nodes.length > 0) {
          semanticRelated.push({
            entity: word,
            nodes: relatedRes.nodes,
            paths: relatedRes.paths
          });
        }
      }

      // Query any direct semantic facts containing query keywords
      const directFacts = await this.semantic.queryFacts(null, null, null, { limit: 10 });
      const matchedFacts = (directFacts.facts || []).filter(f => {
        const text = `${f.subject} ${f.predicate} ${f.object}`.toLowerCase();
        return words.some(w => text.includes(w.toLowerCase()));
      });

      return {
        success: true,
        query,
        context: {
          activeWorkingMemory: workingRes.items || [],
          relevantEpisodicMemories: episodicRes.events || [],
          semanticKnowledge: {
            directFacts: matchedFacts,
            graphAssociations: semanticRelated
          },
          recommendedTools: proceduralRes.matchedTools || []
        }
      };
    } catch (err) {
      log.error(`Hippocampus recall error: ${err.message}`, { error: err.stack });
      return { success: false, query, error: err.message };
    }
  }

  /**
   * Executes a sleep-phase memory consolidation cycle:
   * 1. Summarizes active working memory if crowded.
   * 2. Compresses older episodic events into generalized summaries.
   * 3. Extracts ExpeL heuristic rules from recent execution trajectories.
   * 4. Synchronizes compiled skills with the Cerebellum registry.
   * 
   * @param {Object} [options={}]
   * @param {string|Date|number} [options.olderThan] - Cutoff age for episodic consolidation
   * @param {boolean} [options.compressWorkingMemory=true] - Whether to compress working memory
   * @returns {Promise<{ success: boolean, consolidation?: Object, error?: string }>}
   */
  async consolidate(options = {}) {
    try {
      if (!this.initialized) {
        await this.initialize();
      }

      log.info('Starting Hippocampus biological consolidation cycle...');

      const results = {};

      // 1. Working memory compression
      if (options.compressWorkingMemory !== false) {
        const wmStats = await this.working.stats();
        if (wmStats.stats && wmStats.stats.itemCount > 5) {
          results.workingMemorySummary = await this.working.summarize();
        } else {
          results.workingMemorySummary = { skipped: true, reason: 'Working memory below compression threshold' };
        }
      }

      // 2. Episodic event consolidation
      results.episodicConsolidation = await this.episodic.consolidate(options.olderThan);

      // 3. ExpeL heuristic rule extraction from recent trajectories
      results.patternExtraction = await this.episodic.extractPatterns(50);

      // 4. Procedural skill sync with Cerebellum
      results.cerebellumSync = await this.procedural.syncWithCerebellum();

      log.info('Hippocampus consolidation cycle completed successfully');

      return {
        success: true,
        consolidation: results
      };
    } catch (err) {
      log.error(`Consolidation error: ${err.message}`, { error: err.stack });
      return { success: false, error: err.message };
    }
  }

  /**
   * Retrieves aggregate telemetry and utilization metrics across all 4 memory tiers.
   * 
   * @returns {Promise<{ success: boolean, stats?: Object, error?: string }>}
   */
  async stats() {
    try {
      const [workingStats, episodicStats, semanticFacts, proceduralStats] = await Promise.all([
        this.working.stats(),
        this.episodic.getStatistics(),
        this.semantic.getFacts({ limit: 1 }),
        this.procedural.getStatistics()
      ]);

      return {
        success: true,
        stats: {
          workingMemory: workingStats.stats || {},
          episodicMemory: episodicStats.stats || {},
          semanticMemory: {
            totalFacts: semanticFacts.total || 0,
            inMemoryGraphEntities: this.semantic.graph.size
          },
          proceduralMemory: proceduralStats.stats || {}
        }
      };
    } catch (err) {
      log.error(`Failed to collect Hippocampus stats: ${err.message}`);
      return { success: false, error: err.message };
    }
  }
}

/**
 * Factory function to create a unified Hippocampus instance.
 * 
 * @param {Object} [options={}]
 * @returns {Hippocampus}
 */
export function createHippocampus(options = {}) {
  return new Hippocampus(options);
}

/**
 * Factory function for WorkingMemory.
 * @param {Object} [options={}]
 * @returns {WorkingMemory}
 */
export function createWorkingMemory(options = {}) {
  return new WorkingMemory(options);
}

/**
 * Factory function for EpisodicMemory.
 * @param {Object} [options={}]
 * @returns {EpisodicMemory}
 */
export function createEpisodicMemory(options = {}) {
  return new EpisodicMemory(options);
}

/**
 * Factory function for SemanticMemory.
 * @param {Object} [options={}]
 * @returns {SemanticMemory}
 */
export function createSemanticMemory(options = {}) {
  return new SemanticMemory(options);
}

/**
 * Factory function for ProceduralMemory.
 * @param {Object} [options={}]
 * @returns {ProceduralMemory}
 */
export function createProceduralMemory(options = {}) {
  return new ProceduralMemory(options);
}

export {
  WorkingMemory,
  EpisodicMemory,
  SemanticMemory,
  ProceduralMemory
};

export default Hippocampus;
