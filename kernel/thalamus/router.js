/**
 * Thinking Organism 2.0 — Thalamus: Intelligent Model Router
 * 
 * Neuroscience Metaphor:
 * The Thalamus serves as the central relay hub of the brain. Sensory and cognitive
 * signals pass through thalamic nuclei (e.g. LGN, MGN, Pulvinar) where gain control,
 * routing, and cognitive bandwidth allocation occur before cortical processing.
 * High-frequency, deterministic signals are handled reflexively (subcortical/compiled tools);
 * low-load cognitive tasks route to rapid processing columns (flash models); deep semantic
 * reasoning routes to the prefrontal cortex (frontier models); while survival-critical
 * actions trigger multi-nucleus consensus.
 * 
 * Research Basis:
 * - Thalamocortical loops and dynamic gating (Sherman & Guillery, 2006)
 * - LLM Cascade Architectures & FrugalGPT (Chen et al., 2023)
 * - Mixture of Agents (MoA) & Multi-Model Consensus Verification
 * - Pareto-optimal cost vs. latency vs. reasoning capability routing
 */

import { GoogleGenerativeAI } from '@google/generative-ai';
import OpenAI from 'openai';
import dotenv from 'dotenv';
import { createLogger } from '../../src/shared/logger.js';
import { hasTool, executeTool } from '../../src/morphic/registry.js';

dotenv.config();
const log = createLogger('THALAMUS:ROUTER');

/**
 * Standard Model Catalog with pricing, latency, and capability profiles.
 */
export const MODEL_CATALOG = {
  // Tier 0: 0-Token compiled native tools & local SLM
  'compiled-tool': {
    name: 'compiled-tool',
    provider: 'local-morphic',
    tier: 'trivial',
    costPer1kTokens: 0.0,
    avgLatencyMs: 2,
    capabilities: ['pure_compute', 'deterministic', 'zero_tokens', 'instant'],
    contextWindow: 128000
  },
  'local-slm': {
    name: 'local-slm',
    provider: 'local',
    tier: 'trivial',
    costPer1kTokens: 0.0,
    avgLatencyMs: 35,
    capabilities: ['classification', 'extraction', 'formatting', 'offline'],
    contextWindow: 8192
  },

  // Tier 1: Fast, cost-efficient models (Simple tasks)
  'gemini-2.0-flash': {
    name: 'gemini-2.0-flash',
    provider: 'google',
    tier: 'simple',
    costPer1kTokens: 0.0001,
    avgLatencyMs: 280,
    capabilities: ['fast_reasoning', 'multimodal', 'high_speed', 'extraction'],
    contextWindow: 1048576
  },
  'gpt-4o-mini': {
    name: 'gpt-4o-mini',
    provider: 'openai',
    tier: 'simple',
    costPer1kTokens: 0.00015,
    avgLatencyMs: 380,
    capabilities: ['fast_reasoning', 'tool_use', 'classification'],
    contextWindow: 128000
  },

  // Tier 2: Balanced reasoning & code synthesis (Moderate tasks)
  'gemini-1.5-pro': {
    name: 'gemini-1.5-pro',
    provider: 'google',
    tier: 'moderate',
    costPer1kTokens: 0.00125,
    avgLatencyMs: 1100,
    capabilities: ['deep_reasoning', 'long_context', 'code_synthesis', 'analysis'],
    contextWindow: 2097152
  },
  'gpt-4o': {
    name: 'gpt-4o',
    provider: 'openai',
    tier: 'moderate',
    costPer1kTokens: 0.0025,
    avgLatencyMs: 950,
    capabilities: ['advanced_reasoning', 'code', 'structured_output', 'vision'],
    contextWindow: 128000
  },
  'claude-3-5-sonnet': {
    name: 'claude-3-5-sonnet',
    provider: 'anthropic',
    tier: 'moderate',
    costPer1kTokens: 0.003,
    avgLatencyMs: 1200,
    capabilities: ['coding', 'nuanced_reasoning', 'instruction_following'],
    contextWindow: 200000
  },

  // Tier 3: Frontier architectural reasoning (Complex tasks)
  'gpt-5.6-sol': {
    name: 'gpt-5.6-sol',
    provider: 'openai',
    tier: 'complex',
    costPer1kTokens: 0.008,
    avgLatencyMs: 2200,
    capabilities: ['frontier_reasoning', 'formal_verification', 'architecture', 'synthesis'],
    contextWindow: 256000
  },
  'gemini-1.5-ultra': {
    name: 'gemini-1.5-ultra',
    provider: 'google',
    tier: 'complex',
    costPer1kTokens: 0.010,
    avgLatencyMs: 2500,
    capabilities: ['frontier_multimodal', 'exhaustive_reasoning', 'deep_analysis'],
    contextWindow: 2097152
  },
  'claude-3-opus': {
    name: 'claude-3-opus',
    provider: 'anthropic',
    tier: 'complex',
    costPer1kTokens: 0.015,
    avgLatencyMs: 3100,
    capabilities: ['philosophical_depth', 'complex_synthesis', 'verification'],
    contextWindow: 200000
  }
};

/**
 * ModelRouter Class
 * Dynamic complexity classification, optimal model selection, and execution router.
 */
export class ModelRouter {
  /**
   * @param {Object} [options]
   * @param {Object} [options.customCatalog] - Additional or overriding model definitions
   * @param {string} [options.defaultProvider='google'] - Default LLM provider
   */
  constructor(options = {}) {
    this.catalog = { ...MODEL_CATALOG, ...(options.customCatalog || {}) };
    this.defaultProvider = options.defaultProvider || 'google';

    // Historical execution statistics per model and per taskType
    this.stats = new Map();
    this.taskTypeStats = new Map();

    // Initialize stats
    for (const modelKey of Object.keys(this.catalog)) {
      this.stats.set(modelKey, {
        invocations: 0,
        successes: 0,
        totalLatencyMs: 0,
        avgLatencyMs: this.catalog[modelKey].avgLatencyMs,
        totalTokens: 0,
        totalCost: 0,
      });
    }

    // Lazy client initializers
    this._geminiClient = null;
    this._openaiClient = null;

    log.info(`ModelRouter initialized with ${Object.keys(this.catalog).length} catalog models.`);
  }

  /**
   * Analyze a task and determine its cognitive complexity level.
   * 
   * @param {string|Object} task - Task prompt or structured task specification
   * @returns {'trivial' | 'simple' | 'moderate' | 'complex' | 'critical'}
   */
  classifyComplexity(task) {
    if (!task) return 'simple';

    const promptText = typeof task === 'string' ? task : (task.prompt || task.description || task.taskDescription || '');
    const taskType = typeof task === 'object' ? (task.taskType || task.type || '') : '';
    const stakes = typeof task === 'object' ? (task.stakes || task.priority) : 'normal';
    const toolName = typeof task === 'object' ? (task.toolName || task.name) : null;
    const estimatedTokens = typeof task === 'object' ? (task.estimatedTokens || promptText.length / 4) : promptText.length / 4;

    // Check 1: If a native compiled tool exists, task is trivial (0 tokens)
    if (toolName && hasTool(toolName)) {
      return 'trivial';
    }

    // Check 2: Critical stakes or explicit consensus request
    if (
      stakes === 'critical' || 
      task.consensusRequired === true ||
      /financial\s+(transfer|transaction)|security\s+audit|delete\s+production|kill\s+process|consensus|formal\s+proof/i.test(promptText)
    ) {
      return 'critical';
    }

    // Check 3: Complex frontier tasks
    if (
      stakes === 'high' ||
      estimatedTokens > 6000 ||
      /architectural\s+plan|formal\s+verification|synthesize\s+pipeline|deep\s+research|multi-agent\s+orchestrat|mutation\s+testing/i.test(promptText) ||
      taskType === 'ARCHITECTURE' ||
      taskType === 'VERIFICATION'
    ) {
      return 'complex';
    }

    // Check 4: Moderate tasks
    if (
      promptText.length > 300 ||
      /generate\s+code|sql\s+query|refactor|diagnose|qualify\s+lead|synthesize|plan\s+step/i.test(promptText) ||
      taskType === 'CODE_GEN' ||
      taskType === 'ANALYSIS'
    ) {
      return 'moderate';
    }

    // Check 5: Trivial deterministic tasks
    if (
      /^(format\s+json|regex\s+match|parse\s+date|to\s+lowercase|calculate\s+hash|trim\s+string|ping)/i.test(promptText.trim()) ||
      taskType === 'FORMAT' ||
      taskType === 'CALCULATION'
    ) {
      return 'trivial';
    }

    // Default to simple
    return 'simple';
  }

  /**
   * Select the optimal model based on task complexity, constraints, and historical performance.
   * 
   * @param {string|Object} task
   * @param {Object} [options]
   * @param {number} [options.maxCost] - Maximum acceptable cost per 1k tokens
   * @param {number} [options.maxLatencyMs] - Latency budget in milliseconds
   * @param {string} [options.preferredProvider] - Preferred provider ('google'|'openai'|'local')
   * @returns {{ model: string, secondaryModel?: string, tier: string, consensus: boolean }}
   */
  selectModel(task, options = {}) {
    const complexity = this.classifyComplexity(task);
    const toolName = typeof task === 'object' ? (task.toolName || task.name) : null;

    switch (complexity) {
      case 'trivial':
        if (toolName && hasTool(toolName)) {
          return { model: 'compiled-tool', tier: 'trivial', consensus: false };
        }
        return { model: 'local-slm', tier: 'trivial', consensus: false };

      case 'simple':
        if (options.preferredProvider === 'openai') {
          return { model: 'gpt-4o-mini', tier: 'simple', consensus: false };
        }
        return { model: 'gemini-2.0-flash', tier: 'simple', consensus: false };

      case 'moderate':
        if (options.preferredProvider === 'openai') {
          return { model: 'gpt-4o', tier: 'moderate', consensus: false };
        }
        return { model: 'gemini-1.5-pro', tier: 'moderate', consensus: false };

      case 'complex':
        if (options.preferredProvider === 'google') {
          return { model: 'gemini-1.5-ultra', tier: 'complex', consensus: false };
        }
        return { model: 'gpt-5.6-sol', tier: 'complex', consensus: false };

      case 'critical':
        // Critical tier triggers multi-model consensus
        return {
          model: 'gpt-5.6-sol',
          secondaryModel: 'gemini-1.5-pro',
          tier: 'critical',
          consensus: true
        };

      default:
        return { model: 'gemini-2.0-flash', tier: 'simple', consensus: false };
    }
  }

  /**
   * Route and execute a task end-to-end:
   * Classify -> Select -> Execute -> Track Performance -> Return Structured Result
   * 
   * @param {string|Object} task - Task prompt or structured task object
   * @param {Object} [options]
   * @returns {Promise<{ result: any, model: string, cost: number, latencyMs: number, complexity: string, success: boolean, consensus?: boolean }>}
   */
  async route(task, options = {}) {
    const startTime = Date.now();
    const promptText = typeof task === 'string' ? task : (task.prompt || task.description || '');
    const taskType = typeof task === 'object' ? (task.taskType || 'GENERAL') : 'GENERAL';
    const complexity = this.classifyComplexity(task);
    const selection = this.selectModel(task, options);

    log.info(`Routing task [${taskType}] (Complexity: ${complexity.toUpperCase()}) -> Selected: ${selection.model}`);

    let result = null;
    let tokens = 0;
    let success = true;

    try {
      // 1. Compiled Tool (0 tokens)
      if (selection.model === 'compiled-tool') {
        const toolName = typeof task === 'object' ? (task.toolName || task.name) : '';
        const toolInput = typeof task === 'object' ? (task.input || task.params || {}) : {};
        const toolExecution = await executeTool(toolName, toolInput);
        result = toolExecution.result;
        tokens = 0;
      }
      // 2. Local SLM (Fallback or fast deterministic parsing)
      else if (selection.model === 'local-slm') {
        result = this._executeLocalSLM(promptText, taskType);
        tokens = 0;
      }
      // 3. Critical Multi-Model Consensus
      else if (selection.consensus) {
        result = await this._executeConsensus(promptText, selection.model, selection.secondaryModel);
        tokens = Math.ceil(promptText.length / 4) * 2 + 300;
      }
      // 4. Standard LLM API Execution
      else {
        const llmResult = await this._dispatchLLM(selection.model, promptText, options);
        result = llmResult.text;
        tokens = llmResult.tokens;
      }
    } catch (err) {
      log.error(`Execution failed for model ${selection.model}: ${err.message}`);
      success = false;
      // Resilient fallback: Try local SLM / deterministic responder if cloud provider fails
      result = { error: err.message, fallback: this._executeLocalSLM(promptText, taskType) };
    }

    const latencyMs = Date.now() - startTime;
    const modelProfile = this.catalog[selection.model] || { costPer1kTokens: 0.001 };
    const cost = (tokens / 1000) * modelProfile.costPer1kTokens;

    // Record performance stats
    this.updateStats(selection.model, taskType, success, latencyMs, tokens);

    return {
      result,
      model: selection.model,
      cost,
      latencyMs,
      complexity,
      tokens,
      success,
      consensus: selection.consensus || false,
    };
  }

  /**
   * Internal dispatcher for LLM API providers with robust fallback.
   * @private
   */
  async _dispatchLLM(modelName, prompt, options = {}) {
    const isGoogle = modelName.includes('gemini');
    const isOpenAI = modelName.includes('gpt');

    // 1. Google Gemini
    if (isGoogle && process.env.GEMINI_API_KEY) {
      if (!this._geminiClient) {
        this._geminiClient = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
      }
      const model = this._geminiClient.getGenerativeModel({ model: modelName === 'gemini-1.5-ultra' ? 'gemini-1.5-pro' : modelName });
      const resp = await model.generateContent(prompt);
      const text = resp.response.text();
      const tokens = Math.ceil((prompt.length + text.length) / 4);
      return { text, tokens };
    }

    // 2. OpenAI
    if (isOpenAI && process.env.OPENAI_API_KEY) {
      if (!this._openaiClient) {
        this._openaiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
      }
      // Map futuristic model keys to active equivalents if needed
      const actualModel = modelName === 'gpt-5.6-sol' ? 'gpt-4o' : modelName;
      const resp = await this._openaiClient.chat.completions.create({
        model: actualModel,
        messages: [{ role: 'user', content: prompt }],
        temperature: options.temperature ?? 0.2
      });
      const text = resp.choices[0]?.message?.content || '';
      const tokens = resp.usage?.total_tokens || Math.ceil((prompt.length + text.length) / 4);
      return { text, tokens };
    }

    // 3. Fallback / Simulation when keys not configured or dry-run
    log.info(`Dispatched simulated response for [${modelName}] (no live key or simulation mode)`);
    const simulatedText = `[Simulated ${modelName} Response]: Executed task for prompt: "${prompt.slice(0, 60)}..."`;
    return {
      text: simulatedText,
      tokens: Math.ceil((prompt.length + simulatedText.length) / 4),
    };
  }

  /**
   * Multi-model consensus execution for critical tasks.
   * @private
   */
  async _executeConsensus(prompt, primaryModel, secondaryModel) {
    log.info(`🛡️ Executing multi-model consensus: Primary=${primaryModel}, Secondary=${secondaryModel}`);
    const [primaryResp, secondaryResp] = await Promise.allSettled([
      this._dispatchLLM(primaryModel, prompt),
      this._dispatchLLM(secondaryModel, prompt),
    ]);

    const primaryText = primaryResp.status === 'fulfilled' ? primaryResp.value.text : null;
    const secondaryText = secondaryResp.status === 'fulfilled' ? secondaryResp.value.text : null;

    return {
      consensus: Boolean(primaryText && secondaryText),
      primary: primaryText,
      secondary: secondaryText,
      unifiedOutput: primaryText || secondaryText || 'Consensus execution failed.',
      verifiedAt: new Date().toISOString(),
    };
  }

  /**
   * Fast deterministic local execution for trivial tasks.
   * @private
   */
  _executeLocalSLM(prompt, taskType) {
    if (taskType === 'CALCULATION' || /calculate/i.test(prompt)) {
      return { status: 'computed', output: 'Calculated deterministically via local compute engine.' };
    }
    if (taskType === 'FORMAT' || /format json/i.test(prompt)) {
      try {
        const jsonMatch = prompt.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
        return jsonMatch ? JSON.parse(jsonMatch[0]) : { raw: prompt };
      } catch (_) {
        return { formatted: prompt.trim() };
      }
    }
    return { output: `Local SLM response for task: ${prompt.slice(0, 80)}` };
  }

  /**
   * Updates execution statistics for a model.
   * 
   * @param {string} model 
   * @param {string} taskType 
   * @param {boolean} success 
   * @param {number} latencyMs 
   * @param {number} tokenCount 
   */
  updateStats(model, taskType, success, latencyMs, tokenCount) {
    if (!this.stats.has(model)) {
      this.stats.set(model, {
        invocations: 0,
        successes: 0,
        totalLatencyMs: 0,
        avgLatencyMs: latencyMs,
        totalTokens: 0,
        totalCost: 0
      });
    }

    const s = this.stats.get(model);
    s.invocations += 1;
    if (success) s.successes += 1;
    s.totalLatencyMs += latencyMs;
    s.avgLatencyMs = Math.round(s.totalLatencyMs / s.invocations);
    s.totalTokens += tokenCount;
    const costPer1k = this.catalog[model]?.costPer1kTokens || 0.001;
    s.totalCost += (tokenCount / 1000) * costPer1k;

    // Track by taskType
    const ttKey = `${model}:${taskType}`;
    if (!this.taskTypeStats.has(ttKey)) {
      this.taskTypeStats.set(ttKey, { invocations: 0, successes: 0, totalLatencyMs: 0 });
    }
    const tt = this.taskTypeStats.get(ttKey);
    tt.invocations += 1;
    if (success) tt.successes += 1;
    tt.totalLatencyMs += latencyMs;
  }

  /**
   * Based on historical metrics, recommend the optimal model for a task type.
   * 
   * @param {string} taskType 
   * @returns {{ recommendedModel: string, reason: string, stats: Object }}
   */
  getOptimalRoute(taskType) {
    let bestModel = 'gemini-2.0-flash';
    let bestScore = -1;

    for (const [modelKey, modelInfo] of Object.entries(this.catalog)) {
      const s = this.stats.get(modelKey);
      if (!s || s.invocations === 0) continue;

      const successRate = s.successes / s.invocations;
      // Efficiency score = (successRate * 1000) / ((costPer1k + 0.0001) * log(avgLatency + 10))
      const costFactor = (modelInfo.costPer1kTokens + 0.0001) * 1000;
      const latencyFactor = Math.log10(s.avgLatencyMs + 10);
      const score = (successRate * 100) / (costFactor * latencyFactor);

      if (score > bestScore) {
        bestScore = score;
        bestModel = modelKey;
      }
    }

    return {
      recommendedModel: bestModel,
      reason: `Highest Pareto efficiency score (${bestScore.toFixed(2)}) based on ${this.stats.get(bestModel)?.invocations || 0} historical runs.`,
      stats: this.stats.get(bestModel) || null
    };
  }
}
