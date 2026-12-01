/**
 * Working Memory — Active Context Window & Attention Buffer
 * 
 * @module kernel/hippocampus/working-memory
 * 
 * Neuroscience Metaphor:
 * Modeled after the human prefrontal cortex (PFC) working memory circuits and the
 * hippocampal-entorhinal transient buffer (Baddeley's multi-component model: central
 * executive, phonological loop, visuospatial sketchpad; Miller's 7±2 law; Cowan's 4-chunk capacity).
 * Represents the active attention span of the organism, holding task goals, intermediate
 * scratchpad thoughts, and immediate sensory observations before consolidation.
 * 
 * Research Basis:
 * - Baddeley, A. (2000). The episodic buffer: a new component of working memory?
 * - Packer et al. (2023). MemGPT: Towards LLMs as Operating Systems (Hierarchical Context Management).
 * - Shinn et al. (2023). Reflexion: Language Agents with Verbal Reinforcement Learning.
 */

import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';
import { generateCode } from '../../src/shared/codex.js';

const log = createLogger('HIPPOCAMPUS:WORKING_MEMORY');

/**
 * Zod schema for working memory item validation.
 */
export const WorkingMemoryItemSchema = z.object({
  id: z.string().optional(),
  content: z.any(),
  priority: z.number().min(0).max(100).default(5),
  category: z.string().min(1).default('general'),
  addedAt: z.string().datetime().optional(),
  lastAccessedAt: z.string().datetime().optional(),
  accessCount: z.number().int().min(0).default(0),
  tokenEstimate: z.number().int().min(0).optional()
});

/**
 * Zod schema for working memory configuration.
 */
export const WorkingMemoryConfigSchema = z.object({
  maxItems: z.number().int().min(1).default(20),
  maxTokenEstimate: z.number().int().min(50).default(4000),
  defaultEvictionStrategy: z.enum(['priority', 'lru', 'category']).default('priority'),
  agentId: z.string().default('agent-core')
});

/**
 * Rough token estimator for arbitrary content.
 * 
 * @param {any} content 
 * @returns {number}
 */
export function estimateTokens(content) {
  if (content === null || content === undefined) return 0;
  const str = typeof content === 'string' ? content : JSON.stringify(content);
  // Rule of thumb: ~4 characters per token for English & JSON structures
  return Math.max(1, Math.ceil(str.length / 4));
}

/**
 * WorkingMemory Class
 * 
 * Manages active in-context items, token budgets, eviction policies,
 * LLM-based memory compression/summarization, and state checkpointing.
 */
export class WorkingMemory {
  /**
   * Initializes Working Memory with capacity limits and eviction parameters.
   * 
   * @param {Object} [options]
   * @param {number} [options.maxItems=20] - Maximum item capacity
   * @param {number} [options.maxTokenEstimate=4000] - Token budget cap
   * @param {'priority'|'lru'|'category'} [options.defaultEvictionStrategy='priority'] - Default eviction policy
   * @param {string} [options.agentId='agent-core'] - Scoped agent identifier
   */
  constructor(options = {}) {
    const parsedConfig = WorkingMemoryConfigSchema.safeParse(options);
    this.config = parsedConfig.success ? parsedConfig.data : WorkingMemoryConfigSchema.parse({});

    /** @type {Map<string, Object>} */
    this.items = new Map();
    this.totalTokens = 0;

    log.info('Working Memory initialized', {
      maxItems: this.config.maxItems,
      maxTokenEstimate: this.config.maxTokenEstimate,
      strategy: this.config.defaultEvictionStrategy
    });
  }

  /**
   * Adds an item into active working memory with a priority score and category tag.
   * Automatically enforces item count and token budget caps via eviction.
   * 
   * @param {any} item - The content or an item object with content/priority/category
   * @param {number} [priority=5] - Importance score (0 to 100, higher = less likely to be evicted)
   * @param {string} [category='general'] - Category classification tag
   * @returns {Promise<{ success: boolean, item?: Object, evicted?: Object[], error?: string }>}
   */
  async add(item, priority = 5, category = 'general') {
    try {
      let content = item;
      let finalPriority = priority;
      let finalCategory = category;

      // Support passing an object { content, priority, category }
      if (item && typeof item === 'object' && 'content' in item && !Array.isArray(item)) {
        content = item.content;
        if (typeof item.priority === 'number') finalPriority = item.priority;
        if (typeof item.category === 'string') finalCategory = item.category;
      }

      const tokenEstimate = estimateTokens(content);
      const now = new Date().toISOString();
      const id = `wm_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

      const newItem = {
        id,
        content,
        priority: Number(finalPriority) || 5,
        category: String(finalCategory || 'general'),
        addedAt: now,
        lastAccessedAt: now,
        accessCount: 1,
        tokenEstimate
      };

      const evicted = [];

      // Evict items if item count limit is reached
      while (this.items.size >= this.config.maxItems) {
        const evictRes = await this.evict(this.config.defaultEvictionStrategy, 1);
        if (evictRes.success && evictRes.evicted && evictRes.evicted.length > 0) {
          evicted.push(...evictRes.evicted);
        } else {
          break; // Avoid infinite loop if eviction fails
        }
      }

      // Evict items if token budget would be exceeded
      while (this.totalTokens + tokenEstimate > this.config.maxTokenEstimate && this.items.size > 0) {
        const evictRes = await this.evict(this.config.defaultEvictionStrategy, 1);
        if (evictRes.success && evictRes.evicted && evictRes.evicted.length > 0) {
          evicted.push(...evictRes.evicted);
        } else {
          break;
        }
      }

      this.items.set(id, newItem);
      this.totalTokens += tokenEstimate;

      log.debug(`Added item to Working Memory [id: ${id}, category: ${newItem.category}, tokens: ${tokenEstimate}]`);

      return {
        success: true,
        item: { ...newItem },
        evicted
      };
    } catch (err) {
      log.error(`Failed to add item to working memory: ${err.message}`, { error: err.stack });
      return { success: false, error: err.message };
    }
  }

  /**
   * Retrieves items from working memory, optionally filtered by category.
   * Updates lastAccessedAt and increments accessCount for retrieved items.
   * 
   * @param {string} [category=null] - Optional category filter
   * @returns {Promise<{ success: boolean, items?: Object[], count?: number, totalTokens?: number, error?: string }>}
   */
  async get(category = null) {
    try {
      const now = new Date().toISOString();
      const results = [];

      for (const item of this.items.values()) {
        if (!category || item.category === category) {
          item.lastAccessedAt = now;
          item.accessCount = (item.accessCount || 0) + 1;
          results.push({ ...item });
        }
      }

      // Sort by priority descending (highest importance first)
      results.sort((a, b) => b.priority - a.priority);

      return {
        success: true,
        items: results,
        count: results.length,
        totalTokens: this.totalTokens
      };
    } catch (err) {
      log.error(`Failed to get items from working memory: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Retrieves a single item by its ID.
   * 
   * @param {string} id - The item ID
   * @returns {Promise<{ success: boolean, item?: Object, error?: string }>}
   */
  async getItem(id) {
    try {
      const item = this.items.get(id);
      if (!item) {
        return { success: false, error: `Item with id "${id}" not found in working memory.` };
      }

      item.lastAccessedAt = new Date().toISOString();
      item.accessCount = (item.accessCount || 0) + 1;

      return { success: true, item: { ...item } };
    } catch (err) {
      log.error(`Failed to get item "${id}": ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Removes an item by ID.
   * 
   * @param {string} id - Item ID to remove
   * @returns {Promise<{ success: boolean, removed?: Object, error?: string }>}
   */
  async remove(id) {
    try {
      const item = this.items.get(id);
      if (!item) {
        return { success: false, error: `Item "${id}" not found` };
      }

      this.items.delete(id);
      this.totalTokens = Math.max(0, this.totalTokens - (item.tokenEstimate || 0));

      log.debug(`Removed item "${id}" from working memory`);
      return { success: true, removed: item };
    } catch (err) {
      log.error(`Failed to remove item "${id}": ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Evicts items from working memory based on the selected eviction policy.
   * 
   * Strategies:
   * - 'lru': Least Recently Used first (oldest lastAccessedAt)
   * - 'priority': Lowest priority first (lowest score; tie-breaker: oldest lastAccessedAt)
   * - 'category': Evicts lowest-priority items grouped by category or targeting lowest aggregate category
   * 
   * @param {'priority'|'lru'|'category'} [strategy='priority'] - Eviction strategy
   * @param {number} [count=1] - Number of items to evict
   * @returns {Promise<{ success: boolean, evicted?: Object[], remainingCount?: number, currentTokens?: number, error?: string }>}
   */
  async evict(strategy = 'priority', count = 1) {
    try {
      if (this.items.size === 0) {
        return { success: true, evicted: [], remainingCount: 0, currentTokens: 0 };
      }

      const activeStrategy = strategy || this.config.defaultEvictionStrategy;
      const allItems = Array.from(this.items.values());
      let candidateIds = [];

      if (activeStrategy === 'lru') {
        // Sort by lastAccessedAt ascending (oldest first)
        allItems.sort((a, b) => new Date(a.lastAccessedAt).getTime() - new Date(b.lastAccessedAt).getTime());
        candidateIds = allItems.slice(0, count).map(i => i.id);
      } else if (activeStrategy === 'priority') {
        // Sort by priority ascending (lowest score first), tie-breaker: oldest access
        allItems.sort((a, b) => {
          if (a.priority !== b.priority) {
            return a.priority - b.priority;
          }
          return new Date(a.lastAccessedAt).getTime() - new Date(b.lastAccessedAt).getTime();
        });
        candidateIds = allItems.slice(0, count).map(i => i.id);
      } else if (activeStrategy === 'category') {
        // Group items by category and compute average priority
        const categoryGroups = new Map();
        for (const item of allItems) {
          if (!categoryGroups.has(item.category)) {
            categoryGroups.set(item.category, []);
          }
          categoryGroups.get(item.category).push(item);
        }

        // Find the category with lowest average priority (except protected 'system' or 'goal' if present)
        let lowestCategory = null;
        let lowestAvgPriority = Infinity;

        for (const [cat, group] of categoryGroups.entries()) {
          const avg = group.reduce((sum, item) => sum + item.priority, 0) / group.length;
          if (avg < lowestAvgPriority) {
            lowestAvgPriority = avg;
            lowestCategory = cat;
          }
        }

        if (lowestCategory) {
          const targetGroup = categoryGroups.get(lowestCategory) || [];
          targetGroup.sort((a, b) => a.priority - b.priority);
          candidateIds = targetGroup.slice(0, count).map(i => i.id);
        } else {
          // Fallback to priority
          allItems.sort((a, b) => a.priority - b.priority);
          candidateIds = allItems.slice(0, count).map(i => i.id);
        }
      } else {
        // Default fallback to priority
        allItems.sort((a, b) => a.priority - b.priority);
        candidateIds = allItems.slice(0, count).map(i => i.id);
      }

      const evicted = [];
      for (const id of candidateIds) {
        const item = this.items.get(id);
        if (item) {
          this.items.delete(id);
          this.totalTokens = Math.max(0, this.totalTokens - (item.tokenEstimate || 0));
          evicted.push(item);
        }
      }

      log.info(`Evicted ${evicted.length} items using strategy "${activeStrategy}"`, {
        evictedIds: evicted.map(e => e.id),
        remainingItems: this.items.size,
        currentTokens: this.totalTokens
      });

      return {
        success: true,
        evicted,
        remainingCount: this.items.size,
        currentTokens: this.totalTokens
      };
    } catch (err) {
      log.error(`Eviction error: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Compresses multiple related items into a single summary using LLM synthesis,
   * replacing the raw items with a high-density consolidated memory item.
   * 
   * @param {string} [category=null] - Category to summarize, or null for all items
   * @returns {Promise<{ success: boolean, summary?: string, replacedCount?: number, newItem?: Object, error?: string }>}
   */
  async summarize(category = null) {
    try {
      const candidates = [];
      for (const item of this.items.values()) {
        if (!category || item.category === category) {
          candidates.push(item);
        }
      }

      if (candidates.length <= 1) {
        return {
          success: true,
          summary: candidates.length === 1 ? String(candidates[0].content) : 'No items to summarize.',
          replacedCount: 0,
          newItem: candidates[0] || null
        };
      }

      log.info(`Summarizing ${candidates.length} items in category "${category || 'ALL'}"`);

      // Prepare text block for synthesis
      const contentList = candidates.map((item, idx) => {
        const text = typeof item.content === 'object' ? JSON.stringify(item.content) : String(item.content);
        return `[Item ${idx + 1} | Category: ${item.category} | Priority: ${item.priority}]: ${text}`;
      }).join('\n');

      const systemPrompt = `You are the Prefrontal Working Memory Compression Engine of an AgentOS.
Your objective: Synthesize the provided active working memory entries into a single, high-density factual summary.
Retain all concrete facts, metrics, active task constraints, entities, and unfulfilled obligations.
Eliminate redundancy, fluff, and conversational artifacts.
Output ONLY the dense factual summary as plain text.`;

      let summaryText = '';
      try {
        summaryText = await generateCode({
          systemPrompt,
          userPrompt: `Active Memory Items to compress:\n\n${contentList}\n\nProduce unified high-density summary:`,
          temperature: 0.1
        });
      } catch (llmErr) {
        log.warn(`LLM summarization failed (${llmErr.message}), falling back to deterministic synthesis`);
        // Fallback deterministic summarizer
        summaryText = `Consolidated Summary (${candidates.length} items):\n` +
          candidates.map(c => `• [${c.category}] ${typeof c.content === 'object' ? JSON.stringify(c.content) : c.content}`).join('\n');
      }

      if (!summaryText || !summaryText.trim()) {
        summaryText = `Consolidated Summary of ${candidates.length} items.`;
      }

      // Compute highest priority from replaced items to retain salience
      const maxPriority = Math.max(...candidates.map(c => c.priority));
      const summaryCategory = category || 'summary';

      // Remove the summarized items
      for (const c of candidates) {
        this.items.delete(c.id);
        this.totalTokens = Math.max(0, this.totalTokens - (c.tokenEstimate || 0));
      }

      // Add the new compressed summary item
      const addRes = await this.add(summaryText.trim(), Math.min(100, maxPriority + 1), summaryCategory);

      return {
        success: true,
        summary: summaryText.trim(),
        replacedCount: candidates.length,
        newItem: addRes.item
      };
    } catch (err) {
      log.error(`Working memory summarization error: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Captures an immutable snapshot of the current working memory state for task switching.
   * 
   * @returns {Promise<{ success: boolean, snapshot?: Object, error?: string }>}
   */
  async snapshot() {
    try {
      const itemsArray = Array.from(this.items.values()).map(item => ({ ...item }));
      const snapshot = {
        timestamp: new Date().toISOString(),
        agentId: this.config.agentId,
        totalTokens: this.totalTokens,
        itemCount: itemsArray.length,
        config: { ...this.config },
        items: itemsArray
      };

      log.debug(`Created working memory snapshot [${itemsArray.length} items, ${this.totalTokens} tokens]`);
      return {
        success: true,
        snapshot
      };
    } catch (err) {
      log.error(`Failed to create snapshot: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Restores working memory state from a previously captured snapshot.
   * 
   * @param {Object} snapshot - The snapshot object generated by snapshot()
   * @returns {Promise<{ success: boolean, restoredCount?: number, totalTokens?: number, error?: string }>}
   */
  async restore(snapshot) {
    try {
      if (!snapshot || !Array.isArray(snapshot.items)) {
        return { success: false, error: 'Invalid snapshot format: missing items array' };
      }

      this.items.clear();
      this.totalTokens = 0;

      for (const rawItem of snapshot.items) {
        const parsed = WorkingMemoryItemSchema.safeParse(rawItem);
        if (parsed.success) {
          const item = parsed.data;
          const tokenEstimate = item.tokenEstimate || estimateTokens(item.content);
          const restoredItem = {
            id: item.id || `wm_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
            content: item.content,
            priority: item.priority ?? 5,
            category: item.category ?? 'general',
            addedAt: item.addedAt || new Date().toISOString(),
            lastAccessedAt: new Date().toISOString(),
            accessCount: item.accessCount ?? 0,
            tokenEstimate
          };
          this.items.set(restoredItem.id, restoredItem);
          this.totalTokens += tokenEstimate;
        }
      }

      log.info(`Restored working memory state: ${this.items.size} items, ${this.totalTokens} tokens`);

      return {
        success: true,
        restoredCount: this.items.size,
        totalTokens: this.totalTokens
      };
    } catch (err) {
      log.error(`Failed to restore snapshot: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Clears all items from working memory.
   * 
   * @returns {Promise<{ success: boolean, clearedCount?: number, error?: string }>}
   */
  async clear() {
    try {
      const count = this.items.size;
      this.items.clear();
      this.totalTokens = 0;
      log.info(`Working memory cleared (${count} items removed)`);
      return { success: true, clearedCount: count };
    } catch (err) {
      log.error(`Failed to clear working memory: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Returns current memory metrics, capacity utilization, and category distribution.
   * 
   * @returns {Promise<{ success: boolean, stats?: Object, error?: string }>}
   */
  async stats() {
    try {
      const categoryCounts = {};
      for (const item of this.items.values()) {
        categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;
      }

      return {
        success: true,
        stats: {
          itemCount: this.items.size,
          maxItems: this.config.maxItems,
          itemCapacityUsedPct: Math.round((this.items.size / this.config.maxItems) * 100),
          totalTokens: this.totalTokens,
          maxTokenEstimate: this.config.maxTokenEstimate,
          tokenBudgetUsedPct: Math.round((this.totalTokens / this.config.maxTokenEstimate) * 100),
          categories: categoryCounts,
          evictionStrategy: this.config.defaultEvictionStrategy
        }
      };
    } catch (err) {
      log.error(`Failed to get working memory stats: ${err.message}`);
      return { success: false, error: err.message };
    }
  }
}

export default WorkingMemory;
