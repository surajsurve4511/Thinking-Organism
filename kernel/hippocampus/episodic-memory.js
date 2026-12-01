/**
 * Episodic Memory — Temporally Indexed Event Store & Experience Replay
 * 
 * @module kernel/hippocampus/episodic-memory
 * 
 * Neuroscience Metaphor:
 * Modeled after the mammalian hippocampus proper (CA1 temporal order encoding,
 * CA3 recurrent collateral auto-associative network for episodic pattern completion,
 * and dentate gyrus neurogenesis for pattern separation). Stores chronological,
 * autobiographical experiences of the agent. During downtime or sleep phases,
 * sharp-wave ripples (SWRs) replay these trajectories to consolidate insights into
 * neocortical semantic rules (ExpeL heuristic extraction).
 * 
 * Research Basis:
 * - Zhao et al. (2023). ExpeL: LLM Agents Are Augmentable with Experiential Learning.
 * - Shinn et al. (2023). Reflexion: Language Agents with Verbal Reinforcement Learning.
 * - Park et al. (2023). Generative Agents: Interactive Simulacra of Human Behavior.
 * - Buzsáki, G. (2015). Hippocampal sharp wave-ripple: A cognitive biomarker for memory consolidation.
 */

import { z } from 'zod';
import { dbQuery } from '../../src/shared/db.js';
import { createLogger } from '../../src/shared/logger.js';
import { generateCode } from '../../src/shared/codex.js';

const log = createLogger('HIPPOCAMPUS:EPISODIC');

/**
 * Event validation schema.
 */
export const EpisodicEventSchema = z.object({
  agentId: z.string().min(1).default('agent-core'),
  action: z.string().min(1),
  input: z.any().optional().default({}),
  output: z.any().optional().default({}),
  outcome: z.enum(['SUCCESS', 'FAILURE', 'PARTIAL', 'SKIPPED', 'UNKNOWN']).default('SUCCESS'),
  tags: z.array(z.string()).default([]),
  metadata: z.record(z.any()).default({}),
  timestamp: z.union([z.string().datetime(), z.date()]).optional()
});

/**
 * EpisodicMemory Class
 * 
 * Manages chronological event capture, hybrid semantic recall,
 * ExpeL-style experiential heuristic extraction, and sleep-cycle consolidation.
 */
export class EpisodicMemory {
  /**
   * Initializes Episodic Memory.
   * 
   * @param {Object} [options]
   * @param {string} [options.agentId='agent-core'] - Default agent ID
   */
  constructor(options = {}) {
    this.defaultAgentId = options.agentId || 'agent-core';
    this.schemaInitialized = false;
    log.info('Episodic Memory subsystem instantiated');
  }

  /**
   * Initializes database schema for episodic events, extracted patterns, and consolidations.
   * 
   * @returns {Promise<{ success: boolean, error?: string }>}
   */
  async initSchema() {
    try {
      const statements = [
        `CREATE TABLE IF NOT EXISTS episodic_events (
          id SERIAL PRIMARY KEY,
          timestamp TIMESTAMPTZ DEFAULT NOW(),
          agent_id TEXT NOT NULL,
          action TEXT NOT NULL,
          input JSONB DEFAULT '{}'::jsonb,
          output JSONB DEFAULT '{}'::jsonb,
          outcome TEXT DEFAULT 'SUCCESS',
          tags TEXT[] DEFAULT '{}'::text[],
          metadata JSONB DEFAULT '{}'::jsonb,
          embedding_text TEXT
        )`,
        `CREATE INDEX IF NOT EXISTS idx_episodic_agent_time 
          ON episodic_events(agent_id, timestamp DESC)`,
        `CREATE INDEX IF NOT EXISTS idx_episodic_action_outcome 
          ON episodic_events(action, outcome)`,
        `CREATE TABLE IF NOT EXISTS episodic_patterns (
          id SERIAL PRIMARY KEY,
          rule TEXT NOT NULL,
          category TEXT DEFAULT 'general',
          confidence FLOAT DEFAULT 0.8,
          support_count INTEGER DEFAULT 1,
          source_events INTEGER[] DEFAULT '{}'::int[],
          created_at TIMESTAMPTZ DEFAULT NOW(),
          metadata JSONB DEFAULT '{}'::jsonb
        )`,
        `CREATE TABLE IF NOT EXISTS episodic_consolidations (
          id SERIAL PRIMARY KEY,
          summary TEXT NOT NULL,
          agent_id TEXT,
          event_count INTEGER NOT NULL,
          time_start TIMESTAMPTZ NOT NULL,
          time_end TIMESTAMPTZ NOT NULL,
          source_event_ids INTEGER[] DEFAULT '{}'::int[],
          created_at TIMESTAMPTZ DEFAULT NOW()
        )`
      ];

      for (const stmt of statements) {
        await dbQuery(stmt);
      }

      this.schemaInitialized = true;
      log.info('Episodic memory database schema verified & indexes ready');
      return { success: true };
    } catch (err) {
      log.error(`Failed to initialize episodic memory schema: ${err.message}`, { error: err.stack });
      return { success: false, error: err.message };
    }
  }

  /**
   * Ensures the database schema is initialized prior to operations.
   * @private
   */
  async ensureSchema() {
    if (!this.schemaInitialized) {
      await this.initSchema();
    }
  }

  /**
   * Records an episodic event experience into the chronological event store.
   * Computes an embedding text representation for multi-factor semantic retrieval.
   * 
   * @param {Object} event - The event experience to record
   * @param {string} [event.agentId] - ID of the agent performing the action
   * @param {string} event.action - Action identifier (e.g. 'SCRAPE_URL', 'SEND_EMAIL')
   * @param {any} [event.input] - Input arguments or trigger payload
   * @param {any} [event.output] - Execution result or error response
   * @param {'SUCCESS'|'FAILURE'|'PARTIAL'|'SKIPPED'|'UNKNOWN'} [event.outcome='SUCCESS'] - Result classification
   * @param {string[]} [event.tags] - Categorical tags
   * @param {Object} [event.metadata] - Arbitrary contextual metadata
   * @param {string|Date} [event.timestamp] - Event occurrence timestamp
   * @returns {Promise<{ success: boolean, eventId?: number, event?: Object, error?: string }>}
   */
  async recordEvent(event) {
    try {
      await this.ensureSchema();

      const parsed = EpisodicEventSchema.safeParse(event);
      if (!parsed.success) {
        return {
          success: false,
          error: `Invalid event payload: ${parsed.error.issues.map(i => i.message).join(', ')}`
        };
      }

      const e = parsed.data;
      const agentId = e.agentId || this.defaultAgentId;
      const timestamp = e.timestamp ? new Date(e.timestamp) : new Date();

      // Construct a dense text summary representation for lexical and semantic search
      const inputSnippet = typeof e.input === 'object' ? JSON.stringify(e.input).slice(0, 400) : String(e.input).slice(0, 400);
      const outputSnippet = typeof e.output === 'object' ? JSON.stringify(e.output).slice(0, 400) : String(e.output).slice(0, 400);
      const tagsStr = Array.isArray(e.tags) ? e.tags.join(' ') : '';
      
      const embeddingText = `[Agent: ${agentId}] Action: ${e.action} | Outcome: ${e.outcome} | Tags: ${tagsStr} | Input: ${inputSnippet} | Output: ${outputSnippet}`.trim();

      const insertSql = `
        INSERT INTO episodic_events (
          timestamp, agent_id, action, input, output, outcome, tags, metadata, embedding_text
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING id, timestamp, agent_id, action, outcome;
      `;

      const rows = await dbQuery(insertSql, [
        timestamp.toISOString(),
        agentId,
        e.action,
        JSON.stringify(e.input || {}),
        JSON.stringify(e.output || {}),
        e.outcome,
        e.tags || [],
        JSON.stringify(e.metadata || {}),
        embeddingText
      ]);

      const inserted = rows[0];
      log.debug(`Recorded episodic event #${inserted.id} [${e.action} -> ${e.outcome}] for agent ${agentId}`);

      return {
        success: true,
        eventId: inserted.id,
        event: {
          id: inserted.id,
          timestamp: inserted.timestamp,
          agentId: inserted.agent_id,
          action: inserted.action,
          outcome: inserted.outcome
        }
      };
    } catch (err) {
      log.error(`Failed to record episodic event: ${err.message}`, { error: err.stack });
      return { success: false, error: err.message };
    }
  }

  /**
   * Recalls past episodic experiences using hybrid semantic/lexical similarity,
   * recency decay, and outcome importance scoring (Generative Agents model).
   * 
   * @param {string} query - Natural language search query or keywords
   * @param {Object} [options]
   * @param {{ start?: string|Date, end?: string|Date }} [options.timeRange] - Temporal bounds
   * @param {string} [options.agentId] - Filter by specific agent
   * @param {number} [options.limit=10] - Maximum events to return
   * @param {number} [options.minRelevance=0.0] - Relevance score cutoff (0.0 to 1.0)
   * @param {string} [options.outcome] - Filter by outcome ('SUCCESS', 'FAILURE', etc.)
   * @param {string[]} [options.tags] - Filter by tags
   * @returns {Promise<{ success: boolean, events?: Object[], totalMatched?: number, error?: string }>}
   */
  async recall(query, options = {}) {
    try {
      await this.ensureSchema();

      const {
        timeRange,
        agentId,
        limit = 10,
        minRelevance = 0.0,
        outcome,
        tags = []
      } = options;

      const conditions = [];
      const params = [];

      if (agentId) {
        params.push(agentId);
        conditions.push(`agent_id = $${params.length}`);
      }

      if (outcome) {
        params.push(outcome);
        conditions.push(`outcome = $${params.length}`);
      }

      if (tags && tags.length > 0) {
        params.push(tags);
        conditions.push(`tags && $${params.length}`);
      }

      if (timeRange?.start) {
        params.push(new Date(timeRange.start).toISOString());
        conditions.push(`timestamp >= $${params.length}`);
      }

      if (timeRange?.end) {
        params.push(new Date(timeRange.end).toISOString());
        conditions.push(`timestamp <= $${params.length}`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const fetchSql = `
        SELECT id, timestamp, agent_id, action, input, output, outcome, tags, metadata, embedding_text
        FROM episodic_events
        ${whereClause}
        ORDER BY timestamp DESC
        LIMIT 250;
      `;

      const candidateRows = await dbQuery(fetchSql, params);

      if (!candidateRows || candidateRows.length === 0) {
        return { success: true, events: [], totalMatched: 0 };
      }

      // Tokenize query for relevance scoring
      const queryTokens = (query || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s_-]/g, ' ')
        .split(/\s+/)
        .filter(t => t.length > 2);

      const nowMs = Date.now();
      const scoredEvents = [];

      for (const row of candidateRows) {
        const textToMatch = `${row.action} ${row.outcome} ${(row.tags || []).join(' ')} ${row.embedding_text || ''}`.toLowerCase();

        // 1. Lexical / Semantic Term Overlap Score (0.0 to 1.0)
        let termScore = 0;
        if (queryTokens.length > 0) {
          let hits = 0;
          for (const token of queryTokens) {
            if (textToMatch.includes(token)) {
              hits++;
            }
          }
          termScore = hits / queryTokens.length;
        } else {
          // If no query string provided, termScore is neutral
          termScore = 0.5;
        }

        // 2. Recency Decay Score (Park et al. Generative Agents)
        // Decay half-life: ~48 hours = 172,800,000 ms
        const eventAgeMs = Math.max(0, nowMs - new Date(row.timestamp).getTime());
        const halfLifeMs = 48 * 60 * 60 * 1000;
        const recencyScore = Math.exp(-0.693 * (eventAgeMs / halfLifeMs));

        // 3. Outcome / Salience Score (Biological amygdala boost for failures/critical events)
        let outcomeSalience = 0.5;
        if (row.outcome === 'FAILURE') {
          outcomeSalience = 0.9; // Negative reinforcement creates strong episodic traces
        } else if (row.outcome === 'SUCCESS') {
          outcomeSalience = 0.7;
        }

        // Composite Relevance Score
        const compositeScore = (0.55 * termScore) + (0.30 * recencyScore) + (0.15 * outcomeSalience);

        if (compositeScore >= minRelevance) {
          scoredEvents.push({
            id: row.id,
            timestamp: row.timestamp,
            agentId: row.agent_id,
            action: row.action,
            input: row.input,
            output: row.output,
            outcome: row.outcome,
            tags: row.tags,
            metadata: row.metadata,
            relevanceScore: Number(compositeScore.toFixed(4)),
            details: {
              termScore: Number(termScore.toFixed(3)),
              recencyScore: Number(recencyScore.toFixed(3)),
              salience: outcomeSalience
            }
          });
        }
      }

      // Sort by composite relevance descending
      scoredEvents.sort((a, b) => b.relevanceScore - a.relevanceScore);
      const topEvents = scoredEvents.slice(0, limit);

      log.info(`Recalled ${topEvents.length} episodic events for query "${query || '*'}" (matched ${scoredEvents.length})`);

      return {
        success: true,
        events: topEvents,
        totalMatched: scoredEvents.length
      };
    } catch (err) {
      log.error(`Episodic memory recall error: ${err.message}`, { error: err.stack });
      return { success: false, error: err.message };
    }
  }

  /**
   * ExpeL-style Heuristic Pattern Extraction.
   * Analyzes recent episodic trajectories (actions, inputs, outputs, outcomes)
   * and extracts generalized natural language operational heuristics.
   * 
   * @param {{ start?: string|Date, end?: string|Date }|number} [timeRange] - Temporal bounds or number of recent events
   * @param {Object} [options]
   * @param {string} [options.category='general'] - Category tag for rules
   * @returns {Promise<{ success: boolean, patterns?: Object[], analyzedCount?: number, error?: string }>}
   */
  async extractPatterns(timeRange = null, options = {}) {
    try {
      await this.ensureSchema();

      let fetchSql = `
        SELECT id, timestamp, agent_id, action, input, output, outcome, tags, metadata
        FROM episodic_events
      `;
      const params = [];

      if (typeof timeRange === 'number') {
        fetchSql += ` ORDER BY timestamp DESC LIMIT $1`;
        params.push(timeRange);
      } else if (timeRange?.start) {
        params.push(new Date(timeRange.start).toISOString());
        fetchSql += ` WHERE timestamp >= $1`;
        if (timeRange?.end) {
          params.push(new Date(timeRange.end).toISOString());
          fetchSql += ` AND timestamp <= $2`;
        }
        fetchSql += ` ORDER BY timestamp DESC LIMIT 100`;
      } else {
        // Default to last 100 events
        fetchSql += ` ORDER BY timestamp DESC LIMIT 100`;
      }

      const events = await dbQuery(fetchSql, params);

      if (!events || events.length === 0) {
        log.info('No episodic events found for pattern extraction');
        return { success: true, patterns: [], analyzedCount: 0 };
      }

      log.info(`Extracting ExpeL patterns from ${events.length} episodic events`);

      // Separate trajectories by outcome
      const successes = events.filter(e => e.outcome === 'SUCCESS');
      const failures = events.filter(e => e.outcome === 'FAILURE' || e.outcome === 'PARTIAL');

      // Prepare trajectory summary for LLM cognitive analysis
      const trajectorySummary = events.slice(0, 30).map((e, idx) => {
        const inp = JSON.stringify(e.input).slice(0, 150);
        const out = JSON.stringify(e.output).slice(0, 150);
        return `[#${e.id}] Agent: ${e.agent_id} | Action: ${e.action} | Outcome: ${e.outcome} | Input: ${inp} | Output: ${out}`;
      }).join('\n');

      const systemPrompt = `You are the ExpeL (Explanation-based Experience Learning) pattern extraction module for an autonomous AgentOS.
Analyze the following event execution trajectories. Identify patterns, recurring failure modes, and tactical success heuristics.
Extract 1 to 4 actionable, natural language rules (e.g. 'Restaurants respond better to WhatsApp in evenings', 'URLs with invalid SSL should bypass deep audit').
Return ONLY a valid JSON array of objects with keys: "rule" (string), "category" (string), "confidence" (number between 0.1 and 1.0).
Do NOT include markdown fences, comments, or extra text.`;

      const userPrompt = `Event Trajectories (${successes.length} successes, ${failures.length} failures):\n${trajectorySummary}\n\nReturn JSON array of extracted heuristic rules:`;

      let extractedRules = [];

      try {
        const rawResponse = await generateCode({
          systemPrompt,
          userPrompt,
          temperature: 0.1
        });

        // Parse JSON output
        const jsonMatch = rawResponse.match(/\[[\s\S]*\]/);
        if (jsonMatch) {
          extractedRules = JSON.parse(jsonMatch[0]);
        }
      } catch (llmErr) {
        log.warn(`LLM pattern extraction bypassed/failed: ${llmErr.message}. Executing deterministic heuristic analysis.`);

        // Deterministic ExpeL heuristic extraction fallback
        const actionStats = {};
        for (const e of events) {
          if (!actionStats[e.action]) {
            actionStats[e.action] = { total: 0, success: 0, fail: 0 };
          }
          actionStats[e.action].total++;
          if (e.outcome === 'SUCCESS') actionStats[e.action].success++;
          else actionStats[e.action].fail++;
        }

        for (const [action, stats] of Object.entries(actionStats)) {
          const successRate = Math.round((stats.success / stats.total) * 100);
          if (stats.fail > 0 && successRate < 60) {
            extractedRules.push({
              rule: `Action "${action}" has high failure rate (${100 - successRate}% over ${stats.total} runs); pre-flight validation recommended.`,
              category: 'reliability',
              confidence: 0.75
            });
          } else if (stats.success >= 3 && successRate >= 80) {
            extractedRules.push({
              rule: `Action "${action}" demonstrates stable high conversion (${successRate}% success over ${stats.total} runs).`,
              category: 'optimization',
              confidence: 0.85
            });
          }
        }
      }

      // Persist extracted patterns into episodic_patterns
      const storedPatterns = [];
      const sourceEventIds = events.slice(0, 50).map(e => e.id);

      for (const ruleObj of extractedRules) {
        if (!ruleObj.rule) continue;
        const ruleText = String(ruleObj.rule).trim();
        const category = String(ruleObj.category || options.category || 'general');
        const confidence = Number(ruleObj.confidence) || 0.8;

        const insertPatternSql = `
          INSERT INTO episodic_patterns (rule, category, confidence, support_count, source_events)
          VALUES ($1, $2, $3, $4, $5)
          RETURNING id, rule, category, confidence, created_at;
        `;

        const row = await dbQuery(insertPatternSql, [
          ruleText,
          category,
          confidence,
          events.length,
          sourceEventIds
        ]);

        if (row && row[0]) {
          storedPatterns.push(row[0]);
        }
      }

      log.info(`Extracted and stored ${storedPatterns.length} ExpeL heuristic rules`);

      return {
        success: true,
        patterns: storedPatterns,
        analyzedCount: events.length
      };
    } catch (err) {
      log.error(`Pattern extraction error: ${err.message}`, { error: err.stack });
      return { success: false, error: err.message };
    }
  }

  /**
   * Consolidates older raw episodic events into generalized summaries,
   * analogous to sleep-phase memory compression in biological organisms.
   * 
   * @param {string|Date|number} olderThan - Timestamp or age threshold (e.g. 7 days or Date object)
   * @returns {Promise<{ success: boolean, consolidatedCount?: number, summaries?: Object[], error?: string }>}
   */
  async consolidate(olderThan) {
    try {
      await this.ensureSchema();

      let cutoffDate;
      if (olderThan instanceof Date) {
        cutoffDate = olderThan;
      } else if (typeof olderThan === 'number') {
        cutoffDate = new Date(Date.now() - olderThan);
      } else if (typeof olderThan === 'string') {
        cutoffDate = new Date(olderThan);
      } else {
        // Default to events older than 7 days
        cutoffDate = new Date(Date.now() - (7 * 24 * 60 * 60 * 1000));
      }

      // Select unconsolidated events older than cutoff
      const fetchSql = `
        SELECT id, timestamp, agent_id, action, outcome, metadata
        FROM episodic_events
        WHERE timestamp < $1
          AND (metadata->>'consolidated' IS NULL OR metadata->>'consolidated' != 'true')
        ORDER BY timestamp ASC
        LIMIT 200;
      `;

      const oldEvents = await dbQuery(fetchSql, [cutoffDate.toISOString()]);

      if (!oldEvents || oldEvents.length === 0) {
        log.info('No unconsolidated episodic events found before cutoff date', { cutoff: cutoffDate.toISOString() });
        return { success: true, consolidatedCount: 0, summaries: [] };
      }

      log.info(`Consolidating ${oldEvents.length} episodic events older than ${cutoffDate.toISOString()}`);

      // Group events by agent_id
      const byAgent = new Map();
      for (const e of oldEvents) {
        if (!byAgent.has(e.agent_id)) {
          byAgent.set(e.agent_id, []);
        }
        byAgent.get(e.agent_id).push(e);
      }

      const summaries = [];
      const consolidatedIds = oldEvents.map(e => e.id);

      for (const [agentId, agentEvents] of byAgent.entries()) {
        const actionCounts = {};
        let successCount = 0;
        let failCount = 0;

        for (const e of agentEvents) {
          actionCounts[e.action] = (actionCounts[e.action] || 0) + 1;
          if (e.outcome === 'SUCCESS') successCount++;
          else failCount++;
        }

        const actionsSummary = Object.entries(actionCounts)
          .map(([act, count]) => `${act}: ${count}`)
          .join(', ');

        const minTime = agentEvents[0].timestamp;
        const maxTime = agentEvents[agentEvents.length - 1].timestamp;

        const summaryText = `Agent [${agentId}] completed ${agentEvents.length} operations (${successCount} successes, ${failCount} failures). Actions: ${actionsSummary}. Range: ${new Date(minTime).toISOString()} to ${new Date(maxTime).toISOString()}.`;

        const insertSummarySql = `
          INSERT INTO episodic_consolidations (summary, agent_id, event_count, time_start, time_end, source_event_ids)
          VALUES ($1, $2, $3, $4, $5, $6)
          RETURNING id, summary, event_count, created_at;
        `;

        const summaryRows = await dbQuery(insertSummarySql, [
          summaryText,
          agentId,
          agentEvents.length,
          minTime,
          maxTime,
          agentEvents.map(e => e.id)
        ]);

        if (summaryRows && summaryRows[0]) {
          summaries.push(summaryRows[0]);
        }
      }

      // Mark raw events as consolidated
      const markSql = `
        UPDATE episodic_events
        SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{consolidated}', '"true"')
        WHERE id = ANY($1::int[]);
      `;

      await dbQuery(markSql, [consolidatedIds]);

      log.info(`Successfully consolidated ${consolidatedIds.length} events into ${summaries.length} summaries`);

      return {
        success: true,
        consolidatedCount: consolidatedIds.length,
        summaries
      };
    } catch (err) {
      log.error(`Consolidation error: ${err.message}`, { error: err.stack });
      return { success: false, error: err.message };
    }
  }

  /**
   * Retrieves chronological event listing for an agent within an optional date range.
   * 
   * @param {string} [agentId=null] - Agent identifier (or null for all agents)
   * @param {Object} [dateRange={}] - Temporal bounds { start, end }
   * @param {number} [limit=100] - Maximum events
   * @returns {Promise<{ success: boolean, timeline?: Object[], count?: number, error?: string }>}
   */
  async getTimeline(agentId = null, dateRange = {}, limit = 100) {
    try {
      await this.ensureSchema();

      const conditions = [];
      const params = [];

      if (agentId) {
        params.push(agentId);
        conditions.push(`agent_id = $${params.length}`);
      }

      if (dateRange.start) {
        params.push(new Date(dateRange.start).toISOString());
        conditions.push(`timestamp >= $${params.length}`);
      }

      if (dateRange.end) {
        params.push(new Date(dateRange.end).toISOString());
        conditions.push(`timestamp <= $${params.length}`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      params.push(limit);

      const timelineSql = `
        SELECT id, timestamp, agent_id, action, input, output, outcome, tags, metadata
        FROM episodic_events
        ${whereClause}
        ORDER BY timestamp ASC
        LIMIT $${params.length};
      `;

      const rows = await dbQuery(timelineSql, params);

      return {
        success: true,
        timeline: rows || [],
        count: rows ? rows.length : 0
      };
    } catch (err) {
      log.error(`Failed to get episodic timeline: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Returns aggregate statistics across episodic memory.
   * 
   * @param {string} [agentId=null] - Filter stats by agent
   * @returns {Promise<{ success: boolean, stats?: Object, error?: string }>}
   */
  async getStatistics(agentId = null) {
    try {
      await this.ensureSchema();

      let sql = `
        SELECT 
          COUNT(*)::int as total_events,
          COUNT(*) FILTER (WHERE outcome = 'SUCCESS')::int as total_success,
          COUNT(*) FILTER (WHERE outcome = 'FAILURE')::int as total_failure,
          COUNT(*) FILTER (WHERE outcome = 'PARTIAL')::int as total_partial,
          COUNT(DISTINCT action)::int as unique_actions,
          MIN(timestamp) as earliest_event,
          MAX(timestamp) as latest_event
        FROM episodic_events
      `;
      const params = [];

      if (agentId) {
        sql += ` WHERE agent_id = $1`;
        params.push(agentId);
      }

      const rows = await dbQuery(sql, params);
      const stat = rows[0] || {};
      const total = stat.total_events || 0;
      const successRatePct = total > 0 ? Math.round(((stat.total_success || 0) / total) * 100) : 0;

      return {
        success: true,
        stats: {
          totalEvents: total,
          successCount: stat.total_success || 0,
          failureCount: stat.total_failure || 0,
          partialCount: stat.total_partial || 0,
          successRatePct,
          uniqueActions: stat.unique_actions || 0,
          earliestEvent: stat.earliest_event,
          latestEvent: stat.latest_event
        }
      };
    } catch (err) {
      log.error(`Failed to get episodic statistics: ${err.message}`);
      return { success: false, error: err.message };
    }
  }
}

export default EpisodicMemory;
