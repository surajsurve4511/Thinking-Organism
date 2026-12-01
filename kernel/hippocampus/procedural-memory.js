/**
 * Procedural Memory — Compiled Tool Index & Skill Library
 * 
 * @module kernel/hippocampus/procedural-memory
 * 
 * Neuroscience Metaphor:
 * Modeled after the mammalian basal ganglia-striatum loops and the cerebellar cortex
 * (motor learning, habit formation, automated procedural routines, and error-driven
 * cerebellar adaptation). Translates conscious, high-deliberation reasoning into
 * zero-overhead, compiled procedural skills. Bridges with the Cerebellum (Morphic engine)
 * to automatically index JIT-compiled native tools and retrieve them dynamically
 * based on task intent and historical reliability.
 * 
 * Research Basis:
 * - Wang et al. (2023). Voyager: An Open-Ended Embodied Agent with Large Language Models (Skill Library).
 * - Qin et al. (2023). ToolLLM: Facilitating Large Language Models to Master 16000+ Real-world APIs.
 * - Graybiel, A. M. (2008). Habits, rituals, and the evaluative brain (Striatal plasticity in procedural memory).
 * - Manning, Raghavan, & Schütze (2008). Introduction to Information Retrieval (TF-IDF Vector Space Models).
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { dbQuery } from '../../src/shared/db.js';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('HIPPOCAMPUS:PROCEDURAL');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_CEREBELLUM_REGISTRY = path.resolve(__dirname, '../../tools/compiled/registry.json');

/**
 * Standard stop words for lexical tokenization.
 */
const STOP_WORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and', 'any', 'are',
  'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'but',
  'by', 'can', 'did', 'do', 'does', 'doing', 'down', 'during', 'each', 'few', 'for', 'from',
  'further', 'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him',
  'himself', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself', 'just',
  'me', 'more', 'most', 'my', 'myself', 'no', 'nor', 'not', 'now', 'of', 'off', 'on', 'once',
  'only', 'or', 'other', 'our', 'ours', 'ourselves', 'out', 'over', 'own', 'same', 'she',
  'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their', 'theirs', 'them', 'themselves',
  'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to', 'too', 'under', 'until',
  'up', 'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'whom',
  'why', 'with', 'would', 'you', 'your', 'yours', 'yourself', 'yourselves'
]);

/**
 * Zod schema for indexing a compiled tool.
 */
export const IndexToolSchema = z.object({
  toolName: z.string().min(1).trim(),
  description: z.string().min(1).trim(),
  categories: z.array(z.string()).default([]),
  inputSchema: z.any().optional().default({}),
  outputSchema: z.any().optional().default({})
});

/**
 * Splits text into tokens, including camelCase/snake_case segment decomposition.
 * 
 * @param {string} text 
 * @returns {string[]}
 */
export function tokenizeText(text) {
  if (!text || typeof text !== 'string') return [];
  // Split on camelCase boundaries and non-alphanumeric chars
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .split(/[\s_-]+/)
    .filter(token => token.length >= 2 && !STOP_WORDS.has(token));
}

/**
 * ProceduralMemory Class
 * 
 * Manages compiled procedural skills, TF-IDF lexical-semantic tool retrieval,
 * execution reliability tracking, and Cerebellum integration.
 */
export class ProceduralMemory {
  /**
   * Initializes Procedural Memory.
   * 
   * @param {Object} [options]
   * @param {string} [options.cerebellumRegistryPath] - Path to Cerebellum registry.json
   * @param {number} [options.syncIntervalMs=60000] - Periodic sync interval with Cerebellum
   */
  constructor(options = {}) {
    this.cerebellumRegistryPath = options.cerebellumRegistryPath || DEFAULT_CEREBELLUM_REGISTRY;
    this.syncIntervalMs = options.syncIntervalMs || 60000;
    this.schemaInitialized = false;

    /**
     * In-memory tool index.
     * Maps toolName -> ToolRecord
     * @type {Map<string, Object>}
     */
    this.tools = new Map();

    /**
     * Inverted index for TF-IDF keyword searching.
     * Maps term -> Set of toolNames
     * @type {Map<string, Set<string>>}
     */
    this.invertedIndex = new Map();

    /**
     * Document term frequencies: toolName -> Map<term, frequency>
     * @type {Map<string, Map<string, number>>}
     */
    this.termFrequencies = new Map();

    log.info('Procedural Memory subsystem instantiated');
  }

  /**
   * Initializes database schema for procedural tools and execution history.
   * Loads existing tools from database into the memory index.
   * 
   * @returns {Promise<{ success: boolean, error?: string }>}
   */
  async initSchema() {
    try {
      const statements = [
        `CREATE TABLE IF NOT EXISTS procedural_tools (
          id SERIAL PRIMARY KEY,
          name TEXT UNIQUE NOT NULL,
          description TEXT NOT NULL,
          categories TEXT[] DEFAULT '{}'::text[],
          input_schema JSONB DEFAULT '{}'::jsonb,
          output_schema JSONB DEFAULT '{}'::jsonb,
          keywords TEXT[] DEFAULT '{}'::text[],
          execution_count INTEGER DEFAULT 0,
          success_count INTEGER DEFAULT 0,
          failure_count INTEGER DEFAULT 0,
          avg_latency_ms NUMERIC DEFAULT 0,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )`,
        `CREATE TABLE IF NOT EXISTS procedural_usage (
          id SERIAL PRIMARY KEY,
          tool_name TEXT NOT NULL,
          input JSONB DEFAULT '{}'::jsonb,
          output JSONB DEFAULT '{}'::jsonb,
          success BOOLEAN NOT NULL,
          latency_ms NUMERIC NOT NULL,
          timestamp TIMESTAMPTZ DEFAULT NOW()
        )`,
        `CREATE INDEX IF NOT EXISTS idx_procedural_usage_name 
          ON procedural_usage(tool_name, timestamp DESC)`
      ];

      for (const stmt of statements) {
        await dbQuery(stmt);
      }

      this.schemaInitialized = true;

      // Load tools from database
      await this.reloadFromDatabase();

      // Synchronize with Cerebellum compiled tools registry
      await this.syncWithCerebellum();

      log.info('Procedural Memory database schema & in-memory tool library ready');
      return { success: true };
    } catch (err) {
      log.error(`Failed to initialize procedural memory: ${err.message}`, { error: err.stack });
      return { success: false, error: err.message };
    }
  }

  /**
   * Reloads tools from database into the in-memory TF-IDF index.
   * @private
   */
  async reloadFromDatabase() {
    try {
      const rows = await dbQuery(`
        SELECT name, description, categories, input_schema, output_schema,
               keywords, execution_count, success_count, failure_count, avg_latency_ms
        FROM procedural_tools;
      `);

      this.tools.clear();
      this.invertedIndex.clear();
      this.termFrequencies.clear();

      for (const row of rows) {
        this.registerInMemoryTool({
          toolName: row.name,
          description: row.description,
          categories: row.categories || [],
          inputSchema: row.input_schema || {},
          outputSchema: row.output_schema || {},
          executionCount: Number(row.execution_count) || 0,
          successCount: Number(row.success_count) || 0,
          failureCount: Number(row.failure_count) || 0,
          avgLatencyMs: Number(row.avg_latency_ms) || 0
        });
      }

      log.debug(`Loaded ${this.tools.size} procedural tools into memory`);
    } catch (err) {
      log.warn(`Could not reload procedural tools from DB: ${err.message}`);
    }
  }

  /**
   * Registers a tool into the in-memory inverted index and term frequency map.
   * @private
   */
  registerInMemoryTool(toolData) {
    const { toolName, description, categories = [], inputSchema = {}, outputSchema = {},
            executionCount = 0, successCount = 0, failureCount = 0, avgLatencyMs = 0 } = toolData;

    // Build document text for TF-IDF tokenization
    const fullText = `${toolName} ${categories.join(' ')} ${description}`;
    const tokens = tokenizeText(fullText);

    // Compute Term Frequencies for this document
    const tfMap = new Map();
    for (const token of tokens) {
      tfMap.set(token, (tfMap.get(token) || 0) + 1);
    }

    // Normalize TF
    const totalTokens = tokens.length || 1;
    const normalizedTf = new Map();
    for (const [token, count] of tfMap.entries()) {
      normalizedTf.set(token, count / totalTokens);

      // Add to inverted index
      if (!this.invertedIndex.has(token)) {
        this.invertedIndex.set(token, new Set());
      }
      this.invertedIndex.get(token).add(toolName);
    }

    this.termFrequencies.set(toolName, normalizedTf);

    const toolRecord = {
      name: toolName,
      description,
      categories,
      inputSchema,
      outputSchema,
      keywords: Array.from(tfMap.keys()),
      executionCount,
      successCount,
      failureCount,
      avgLatencyMs
    };

    this.tools.set(toolName, toolRecord);
  }

  /**
   * Ensures the database schema is initialized.
   * @private
   */
  async ensureSchema() {
    if (!this.schemaInitialized) {
      await this.initSchema();
    }
  }

  /**
   * Indexes a compiled tool for retrieval in procedural memory.
   * 
   * @param {string} toolName - Unique name identifier of the compiled tool
   * @param {string} description - Natural language description of what the tool accomplishes
   * @param {string[]} [categories=[]] - Category tags (e.g. ['web', 'scraping', 'diagnostic'])
   * @param {Object} [inputSchema=null] - Expected input parameter schema
   * @param {Object} [outputSchema=null] - Expected output schema
   * @returns {Promise<{ success: boolean, toolName: string, indexed: boolean, keywords?: string[], error?: string }>}
   */
  async indexTool(toolName, description, categories = [], inputSchema = null, outputSchema = null) {
    try {
      await this.ensureSchema();

      const parsed = IndexToolSchema.safeParse({
        toolName,
        description,
        categories,
        inputSchema: inputSchema || {},
        outputSchema: outputSchema || {}
      });

      if (!parsed.success) {
        return {
          success: false,
          toolName,
          indexed: false,
          error: `Invalid tool parameters: ${parsed.error.issues.map(i => i.message).join(', ')}`
        };
      }

      const t = parsed.data;

      // Extract keywords
      const fullText = `${t.toolName} ${t.categories.join(' ')} ${t.description}`;
      const keywords = Array.from(new Set(tokenizeText(fullText)));

      // Upsert into procedural_tools database table
      const upsertSql = `
        INSERT INTO procedural_tools (
          name, description, categories, input_schema, output_schema, keywords, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, NOW())
        ON CONFLICT (name) DO UPDATE SET
          description = EXCLUDED.description,
          categories = EXCLUDED.categories,
          input_schema = EXCLUDED.input_schema,
          output_schema = EXCLUDED.output_schema,
          keywords = EXCLUDED.keywords,
          updated_at = NOW()
        RETURNING name, execution_count, success_count, failure_count, avg_latency_ms;
      `;

      const rows = await dbQuery(upsertSql, [
        t.toolName,
        t.description,
        t.categories,
        JSON.stringify(t.inputSchema),
        JSON.stringify(t.outputSchema),
        keywords
      ]);

      const stat = rows[0] || {};

      // Register in in-memory TF-IDF index
      this.registerInMemoryTool({
        toolName: t.toolName,
        description: t.description,
        categories: t.categories,
        inputSchema: t.inputSchema,
        outputSchema: t.outputSchema,
        executionCount: Number(stat.execution_count) || 0,
        successCount: Number(stat.success_count) || 0,
        failureCount: Number(stat.failure_count) || 0,
        avgLatencyMs: Number(stat.avg_latency_ms) || 0
      });

      log.info(`Indexed procedural tool "${t.toolName}" (${keywords.length} keywords indexed)`);

      return {
        success: true,
        toolName: t.toolName,
        indexed: true,
        keywords
      };
    } catch (err) {
      log.error(`Failed to index tool "${toolName}": ${err.message}`, { error: err.stack });
      return { success: false, toolName, indexed: false, error: err.message };
    }
  }

  /**
   * Finds the most relevant compiled tool for a given natural language task description
   * using TF-IDF vector matching combined with historical reliability weighting.
   * 
   * @param {string} taskDescription - Natural language task (e.g. 'Scrape website and extract phone number')
   * @param {Object} [options={}] - Search options
   * @param {number} [options.topK=3] - Maximum tools to recommend
   * @param {number} [options.minScore=0.05] - Relevance score cutoff
   * @param {string} [options.categoryFilter=null] - Category constraint
   * @returns {Promise<{ success: boolean, matchedTools?: Object[], topTool?: Object|null, query: string, error?: string }>}
   */
  async findToolForTask(taskDescription, options = {}) {
    try {
      await this.ensureSchema();

      if (!taskDescription || typeof taskDescription !== 'string') {
        return { success: false, matchedTools: [], topTool: null, query: '', error: 'Task description string required' };
      }

      const {
        topK = 3,
        minScore = 0.05,
        categoryFilter = null
      } = options;

      const queryTokens = tokenizeText(taskDescription);
      if (queryTokens.length === 0) {
        return { success: true, matchedTools: [], topTool: null, query: taskDescription };
      }

      const totalDocs = Math.max(1, this.tools.size);
      const toolScores = new Map();

      // Compute IDF for query tokens: ln(1 + N / df)
      for (const token of queryTokens) {
        const matchingTools = this.invertedIndex.get(token);
        if (!matchingTools || matchingTools.size === 0) continue;

        const df = matchingTools.size;
        const idf = Math.log(1 + (totalDocs / df));

        for (const toolName of matchingTools) {
          const tool = this.tools.get(toolName);
          if (categoryFilter && !tool.categories.includes(categoryFilter)) {
            continue;
          }

          const tfMap = this.termFrequencies.get(toolName);
          const tf = tfMap?.get(token) || 0;

          // Dot product component: TF * IDF^2
          const scoreIncrement = tf * idf * idf;
          toolScores.set(toolName, (toolScores.get(toolName) || 0) + scoreIncrement);
        }
      }

      const ranked = [];

      for (const [toolName, rawScore] of toolScores.entries()) {
        const tool = this.tools.get(toolName);
        if (!tool) continue;

        // Calculate historical reliability prior
        const totalRuns = tool.executionCount || 0;
        const successRate = totalRuns > 0 ? (tool.successCount / totalRuns) : 0.8;

        // Exact name or category boost
        let exactBoost = 1.0;
        const lowerTask = taskDescription.toLowerCase();
        if (lowerTask.includes(tool.name.toLowerCase())) {
          exactBoost = 1.5;
        }

        // Composite match score: 70% semantic relevance, 30% empirical reliability
        const compositeScore = ((0.7 * rawScore) + (0.3 * successRate)) * exactBoost;

        if (compositeScore >= minScore) {
          ranked.push({
            toolName: tool.name,
            description: tool.description,
            categories: tool.categories,
            inputSchema: tool.inputSchema,
            outputSchema: tool.outputSchema,
            score: Number(compositeScore.toFixed(4)),
            rawScore: Number(rawScore.toFixed(4)),
            stats: {
              executionCount: tool.executionCount,
              successRatePct: Math.round(successRate * 100),
              avgLatencyMs: Number(tool.avgLatencyMs || 0).toFixed(1)
            }
          });
        }
      }

      // Sort by score descending
      ranked.sort((a, b) => b.score - a.score);
      const topMatches = ranked.slice(0, topK);

      log.info(`Found ${topMatches.length} matching tools for task "${taskDescription.slice(0, 60)}"`);

      return {
        success: true,
        matchedTools: topMatches,
        topTool: topMatches.length > 0 ? topMatches[0] : null,
        query: taskDescription
      };
    } catch (err) {
      log.error(`Tool lookup error: ${err.message}`, { error: err.stack });
      return { success: false, matchedTools: [], topTool: null, query: taskDescription, error: err.message };
    }
  }

  /**
   * Records execution telemetry for a tool (reinforcement learning feedback).
   * Updates execution count, success rate, and average latency.
   * 
   * @param {string} toolName - Name of the tool executed
   * @param {any} input - Execution input
   * @param {any} output - Execution output or error
   * @param {boolean} success - Whether execution succeeded
   * @param {number} latencyMs - Execution duration in milliseconds
   * @returns {Promise<{ success: boolean, toolName: string, updatedStats?: Object, error?: string }>}
   */
  async recordUsage(toolName, input, output, success, latencyMs) {
    try {
      await this.ensureSchema();

      const duration = Math.max(0, Number(latencyMs) || 0);

      // 1. Record log into procedural_usage table
      const insertLogSql = `
        INSERT INTO procedural_usage (tool_name, input, output, success, latency_ms)
        VALUES ($1, $2, $3, $4, $5);
      `;

      await dbQuery(insertLogSql, [
        toolName,
        JSON.stringify(input || {}),
        JSON.stringify(output || {}),
        Boolean(success),
        duration
      ]);

      // 2. Update tool stats in procedural_tools
      const updateToolSql = `
        UPDATE procedural_tools
        SET
          execution_count = execution_count + 1,
          success_count = success_count + CASE WHEN $1::boolean THEN 1 ELSE 0 END,
          failure_count = failure_count + CASE WHEN NOT $1::boolean THEN 1 ELSE 0 END,
          avg_latency_ms = ROUND(((avg_latency_ms * execution_count) + $2::numeric) / (execution_count + 1), 2),
          updated_at = NOW()
        WHERE name = $3
        RETURNING name, execution_count, success_count, failure_count, avg_latency_ms;
      `;

      const rows = await dbQuery(updateToolSql, [Boolean(success), duration, toolName]);

      let updatedStats = null;
      if (rows && rows.length > 0) {
        const r = rows[0];
        updatedStats = {
          executionCount: Number(r.execution_count),
          successCount: Number(r.success_count),
          failureCount: Number(r.failure_count),
          avgLatencyMs: Number(r.avg_latency_ms)
        };

        // Update in-memory record
        const memoryRecord = this.tools.get(toolName);
        if (memoryRecord) {
          memoryRecord.executionCount = updatedStats.executionCount;
          memoryRecord.successCount = updatedStats.successCount;
          memoryRecord.failureCount = updatedStats.failureCount;
          memoryRecord.avgLatencyMs = updatedStats.avgLatencyMs;
        }
      }

      log.debug(`Recorded execution for tool "${toolName}" [success: ${success}, latency: ${duration}ms]`);

      return {
        success: true,
        toolName,
        updatedStats
      };
    } catch (err) {
      log.error(`Failed to record usage for tool "${toolName}": ${err.message}`, { error: err.stack });
      return { success: false, toolName, error: err.message };
    }
  }

  /**
   * Recommends relevant tools based on current active context or task string.
   * 
   * @param {string|Object} context - Agent's current context or active goal
   * @returns {Promise<{ success: boolean, recommendations?: Object[], error?: string }>}
   */
  async getRecommendations(context) {
    try {
      let queryText = '';
      if (typeof context === 'string') {
        queryText = context;
      } else if (context && typeof context === 'object') {
        queryText = `${context.task || ''} ${context.goal || ''} ${context.action || ''} ${JSON.stringify(context.data || '')}`;
      }

      const matchRes = await this.findToolForTask(queryText, { topK: 5, minScore: 0.05 });
      if (!matchRes.success) {
        return { success: false, recommendations: [], error: matchRes.error };
      }

      const recommendations = (matchRes.matchedTools || []).map(tool => ({
        toolName: tool.toolName,
        description: tool.description,
        categories: tool.categories,
        confidence: tool.score,
        reasoning: `Matched keywords with ${tool.stats.successRatePct}% empirical reliability (${tool.stats.executionCount} executions)`
      }));

      return {
        success: true,
        recommendations
      };
    } catch (err) {
      log.error(`Failed to get recommendations: ${err.message}`);
      return { success: false, recommendations: [], error: err.message };
    }
  }

  /**
   * Retrieves usage metrics and reliability statistics for a tool or aggregate library.
   * 
   * @param {string} [toolName=null] - Specific tool name, or null for aggregate stats
   * @returns {Promise<{ success: boolean, stats?: Object, error?: string }>}
   */
  async getStatistics(toolName = null) {
    try {
      await this.ensureSchema();

      if (toolName) {
        const tool = this.tools.get(toolName);
        if (!tool) {
          return { success: false, error: `Tool "${toolName}" not found` };
        }

        const total = tool.executionCount || 0;
        const successRate = total > 0 ? Math.round((tool.successCount / total) * 100) : 0;

        return {
          success: true,
          stats: {
            toolName: tool.name,
            description: tool.description,
            categories: tool.categories,
            executionCount: total,
            successCount: tool.successCount,
            failureCount: tool.failureCount,
            successRatePct: successRate,
            avgLatencyMs: Number(tool.avgLatencyMs || 0).toFixed(1)
          }
        };
      }

      // Aggregate statistics across entire library
      let totalExecutions = 0;
      let totalSuccess = 0;
      let totalLatencySum = 0;

      for (const t of this.tools.values()) {
        totalExecutions += (t.executionCount || 0);
        totalSuccess += (t.successCount || 0);
        totalLatencySum += ((t.avgLatencyMs || 0) * (t.executionCount || 0));
      }

      const overallSuccessRate = totalExecutions > 0 ? Math.round((totalSuccess / totalExecutions) * 100) : 0;
      const overallAvgLatency = totalExecutions > 0 ? (totalLatencySum / totalExecutions).toFixed(1) : 0;

      return {
        success: true,
        stats: {
          totalTools: this.tools.size,
          totalExecutions,
          overallSuccessRatePct: overallSuccessRate,
          avgLatencyMs: Number(overallAvgLatency),
          toolsList: Array.from(this.tools.keys())
        }
      };
    } catch (err) {
      log.error(`Failed to get statistics: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Synchronizes with Cerebellum's Morphic tool registry (tools/compiled/registry.json).
   * Auto-indexes newly compiled native tools into Procedural Memory.
   * 
   * @returns {Promise<{ success: boolean, syncedCount?: number, newTools?: string[], error?: string }>}
   */
  async syncWithCerebellum() {
    try {
      if (!fs.existsSync(this.cerebellumRegistryPath)) {
        log.debug(`Cerebellum registry file not found at ${this.cerebellumRegistryPath}, skipping sync`);
        return { success: true, syncedCount: 0, newTools: [] };
      }

      const raw = fs.readFileSync(this.cerebellumRegistryPath, 'utf8');
      const registryData = JSON.parse(raw);
      const newTools = [];

      for (const [toolName, toolMeta] of Object.entries(registryData)) {
        if (!this.tools.has(toolName)) {
          const desc = toolMeta.description || `JIT compiled tool ${toolName}`;
          const categories = ['compiled', 'morphic'];

          await this.indexTool(toolName, desc, categories);
          newTools.push(toolName);
        }
      }

      if (newTools.length > 0) {
        log.info(`Synced with Cerebellum: auto-indexed ${newTools.length} new tools (${newTools.join(', ')})`);
      }

      return {
        success: true,
        syncedCount: newTools.length,
        newTools
      };
    } catch (err) {
      log.warn(`Cerebellum sync skipped: ${err.message}`);
      return { success: false, syncedCount: 0, newTools: [], error: err.message };
    }
  }
}

export default ProceduralMemory;
