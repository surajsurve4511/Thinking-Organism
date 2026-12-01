/**
 * @file registry.js
 * @description Cerebellum Enhanced Tool Registry
 * 
 * Neuroscience Metaphor:
 * Modeled after the Deep Cerebellar Nuclei (DCN) and Procedural Synaptic Engrams.
 * The deep cerebellar nuclei (dentate, emboliform, globose, and fastigial) constitute
 * the primary output gateway of the cerebellum. They store perfected, low-latency
 * motor routines and procedural memories consolidated through long-term synaptic
 * plasticity. The Tool Registry acts as the DCN, persisting compiled zero-token
 * tools, tracking version lineages and dependency graphs, maintaining execution
 * telemetry, and enabling fast semantic recall.
 * 
 * Research Basis:
 * - Deterministic Zero-Token Execution: Converts recurring LLM operations into native
 *   compiled code, reducing response latency from ~1500ms to <1ms and eliminating token costs.
 * - In-Memory TF-IDF Semantic Retrieval: Computes Term Frequency-Inverse Document Frequency
 *   scores over tool names and descriptions for sub-millisecond similarity matching
 *   without vector embedding overhead.
 * - Dependency DAG & Lineage Auditing: Tracks tool interdependencies (dependsOn) to power
 *   cascading heals when upstream interfaces mutate.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('CEREBELLUM:REGISTRY');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_TOOLS_DIR = path.resolve(__dirname, '../../tools/compiled');
const REGISTRY_FILE = path.join(DEFAULT_TOOLS_DIR, 'registry.json');

// Ensure compiled tools storage directory exists
if (!fs.existsSync(DEFAULT_TOOLS_DIR)) {
  fs.mkdirSync(DEFAULT_TOOLS_DIR, { recursive: true });
}

/**
 * Standard English stop-words for TF-IDF tokenization.
 */
const STOP_WORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and', 'any', 'are', 'as', 'at',
  'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'but', 'by',
  'can', 'could', 'did', 'do', 'does', 'doing', 'down', 'during',
  'each', 'few', 'for', 'from', 'further',
  'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him', 'himself', 'his', 'how',
  'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself',
  'just', 'me', 'more', 'most', 'my', 'myself',
  'no', 'nor', 'not', 'now',
  'of', 'off', 'on', 'once', 'only', 'or', 'other', 'our', 'ours', 'ourselves', 'out', 'over', 'own',
  'same', 'she', 'should', 'so', 'some', 'such',
  'than', 'that', 'the', 'their', 'theirs', 'them', 'themselves', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to', 'too',
  'under', 'until', 'up', 'very',
  'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'whom', 'why', 'with', 'would',
  'you', 'your', 'yours', 'yourself', 'yourselves'
]);

/**
 * Load the persistent registry index from disk.
 * Sanitizes and normalizes legacy entries for backward compatibility.
 * 
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {Record<string, Object>}
 */
export function loadRegistryIndex(toolsDir = DEFAULT_TOOLS_DIR) {
  const regPath = path.join(toolsDir, 'registry.json');
  if (fs.existsSync(regPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(regPath, 'utf8'));
      // Normalize entries
      for (const [key, tool] of Object.entries(data)) {
        if (!tool.version) tool.version = 1;
        if (!Array.isArray(tool.history)) {
          tool.history = [
            {
              version: tool.version,
              compiledAt: tool.compiledAt || new Date().toISOString(),
              mutationReason: 'initial_compilation'
            }
          ];
        }
        if (!Array.isArray(tool.dependsOn)) tool.dependsOn = [];
        if (!tool.usage) {
          tool.usage = {
            totalExecutions: tool.execution_count || 0,
            avgLatencyMs: tool.avg_latency_ms || 0,
            successRate: 1.0,
            lastUsedAt: null
          };
        }
        if (!tool.language) tool.language = 'javascript';
      }
      return data;
    } catch (err) {
      log.error(`Failed to load registry index: ${err.message}`);
      return {};
    }
  }
  return {};
}

/**
 * Persist the registry index atomically to disk.
 * 
 * @param {Record<string, Object>} index
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 */
export function saveRegistryIndex(index, toolsDir = DEFAULT_TOOLS_DIR) {
  const regPath = path.join(toolsDir, 'registry.json');
  const tempPath = `${regPath}.tmp.${Date.now()}`;
  fs.writeFileSync(tempPath, JSON.stringify(index, null, 2), 'utf8');
  fs.renameSync(tempPath, regPath);
}

/**
 * Check if a compiled tool exists in registry and has an executable code file.
 * 
 * @param {string} toolName
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {boolean}
 */
export function hasTool(toolName, toolsDir = DEFAULT_TOOLS_DIR) {
  const index = loadRegistryIndex(toolsDir);
  if (!index[toolName]) return false;
  const toolExt = index[toolName].language === 'python' ? '.py' : (index[toolName].language === 'shell' ? '.sh' : '.js');
  const filePath = path.join(toolsDir, `${toolName}${toolExt}`);
  return fs.existsSync(filePath);
}

/**
 * Retrieve metadata for a specific registered tool.
 * 
 * @param {string} toolName
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {Object|null}
 */
export function getToolMetadata(toolName, toolsDir = DEFAULT_TOOLS_DIR) {
  const index = loadRegistryIndex(toolsDir);
  return index[toolName] ? { ...index[toolName] } : null;
}

/**
 * Alias for getToolMetadata.
 * 
 * @param {string} toolName
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {Object|null}
 */
export function getTool(toolName, toolsDir = DEFAULT_TOOLS_DIR) {
  return getToolMetadata(toolName, toolsDir);
}

/**
 * Get the complete version and mutation history for a tool.
 * 
 * @param {string} toolName
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {Array<Object>}
 */
export function getToolHistory(toolName, toolsDir = DEFAULT_TOOLS_DIR) {
  const meta = getToolMetadata(toolName, toolsDir);
  return meta?.history || [];
}

/**
 * List all registered tools in the system.
 * 
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {Array<Object>}
 */
export function listTools(toolsDir = DEFAULT_TOOLS_DIR) {
  const index = loadRegistryIndex(toolsDir);
  return Object.values(index);
}

/**
 * Get direct dependencies for a tool.
 * 
 * @param {string} toolName
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {string[]}
 */
export function getToolDependencies(toolName, toolsDir = DEFAULT_TOOLS_DIR) {
  const meta = getToolMetadata(toolName, toolsDir);
  return meta?.dependsOn || [];
}

/**
 * Find all tools that depend on a given tool (dependents).
 * Essential for cascading heals.
 * 
 * @param {string} toolName
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {string[]} Array of tool names that depend on toolName
 */
export function getToolDependents(toolName, toolsDir = DEFAULT_TOOLS_DIR) {
  const index = loadRegistryIndex(toolsDir);
  const dependents = [];
  for (const [name, tool] of Object.entries(index)) {
    if (name !== toolName && Array.isArray(tool.dependsOn) && tool.dependsOn.includes(toolName)) {
      dependents.push(name);
    }
  }
  return dependents;
}

/**
 * Return full dependency graph across all registered tools.
 * 
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {Record<string, string[]>}
 */
export function getDependencyGraph(toolsDir = DEFAULT_TOOLS_DIR) {
  const index = loadRegistryIndex(toolsDir);
  const graph = {};
  for (const [name, tool] of Object.entries(index)) {
    graph[name] = tool.dependsOn || [];
  }
  return graph;
}

/**
 * Update runtime usage statistics for a tool.
 * 
 * @param {string} toolName
 * @param {Object} metrics
 * @param {number} metrics.latencyMs
 * @param {boolean} metrics.success
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 */
export function updateToolUsage(toolName, { latencyMs, success }, toolsDir = DEFAULT_TOOLS_DIR) {
  const index = loadRegistryIndex(toolsDir);
  const tool = index[toolName];
  if (!tool) return;

  const usage = tool.usage || { totalExecutions: 0, avgLatencyMs: 0, successRate: 1.0, lastUsedAt: null };
  const prevCount = usage.totalExecutions || 0;
  const newCount = prevCount + 1;

  const prevSuccesses = Math.round((usage.successRate ?? 1.0) * prevCount);
  const newSuccesses = prevSuccesses + (success ? 1 : 0);

  const prevAvg = usage.avgLatencyMs || 0;
  const newAvg = Math.round(((prevAvg * prevCount) + latencyMs) / newCount);

  usage.totalExecutions = newCount;
  usage.avgLatencyMs = newAvg;
  usage.successRate = Number((newSuccesses / newCount).toFixed(4));
  usage.lastUsedAt = new Date().toISOString();

  tool.usage = usage;
  saveRegistryIndex(index, toolsDir);
}

/**
 * Execute a compiled native tool with zero LLM tokens and track telemetry.
 * 
 * @param {string} toolName
 * @param {any} input
 * @param {Object} [options={}]
 * @param {string} [options.toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {Promise<{ result: any, latencyMs: number, zeroTokens: boolean, version: number }>}
 */
export async function executeTool(toolName, input, options = {}) {
  const toolsDir = options.toolsDir || DEFAULT_TOOLS_DIR;

  if (!hasTool(toolName, toolsDir)) {
    throw new Error(`Tool "${toolName}" is not registered in the Cerebellum engine.`);
  }

  const meta = getToolMetadata(toolName, toolsDir);
  const toolExt = meta?.language === 'python' ? '.py' : (meta?.language === 'shell' ? '.sh' : '.js');
  const toolPath = path.join(toolsDir, `${toolName}${toolExt}`);

  const startTime = Date.now();
  try {
    const module = await import(`file://${toolPath}?v=${Date.now()}`);
    if (typeof module.execute !== 'function') {
      throw new Error(`Compiled tool "${toolName}" does not export an execute() function.`);
    }

    const result = await module.execute(input);
    const latencyMs = Date.now() - startTime;

    // Record positive usage telemetry
    updateToolUsage(toolName, { latencyMs, success: true }, toolsDir);
    log.info(`Executed compiled tool "${toolName}" (v${meta.version}) in ${latencyMs}ms (0 tokens consumed)`);

    return {
      result,
      latencyMs,
      zeroTokens: true,
      version: meta.version
    };
  } catch (err) {
    const latencyMs = Date.now() - startTime;
    updateToolUsage(toolName, { latencyMs, success: false }, toolsDir);
    log.error(`Execution failed for tool "${toolName}": ${err.message}`);
    throw err;
  }
}

/**
 * Register a newly compiled or mutated tool in the registry.
 * 
 * @param {Object} options
 * @param {string} options.toolName
 * @param {string} options.description
 * @param {string} options.code
 * @param {string} [options.language='javascript']
 * @param {number} [options.version=1]
 * @param {string[]} [options.dependsOn=[]]
 * @param {Array} [options.preconditions=[]]
 * @param {Array} [options.postconditions=[]]
 * @param {Object} [options.compilationMetadata={}]
 * @param {string} [options.mutationReason]
 * @param {Object} [options.lineage]
 * @param {string} [options.toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {Promise<{ toolName: string, path: string, version: number }>}
 */
export async function registerTool({
  toolName,
  description,
  code,
  language = 'javascript',
  version = 1,
  dependsOn = [],
  preconditions = [],
  postconditions = [],
  compilationMetadata = {},
  mutationReason,
  lineage,
  toolsDir = DEFAULT_TOOLS_DIR
}) {
  const index = loadRegistryIndex(toolsDir);
  const existing = index[toolName];
  const finalVersion = version || (existing ? (existing.version || 1) + 1 : 1);

  const toolExt = language === 'python' ? '.py' : (language === 'shell' ? '.sh' : '.js');
  const toolFilePath = path.join(toolsDir, `${toolName}${toolExt}`);

  // Format executable wrapper
  const wrappedModule = `
// Auto-compiled by Cerebellum Motor Engine
// Tool: ${toolName}
// Version: ${finalVersion}
// Description: ${description}
// Language: ${language}
// Timestamp: ${new Date().toISOString()}

${code}

export { execute };
`.trim();

  fs.writeFileSync(toolFilePath, wrappedModule, 'utf8');

  // Maintain version history
  const history = existing?.history || [];
  history.push({
    version: finalVersion,
    code,
    compiledAt: new Date().toISOString(),
    mutationReason: mutationReason || (existing ? 'mutation' : 'initial_compilation'),
    lineage: lineage || null
  });

  index[toolName] = {
    name: toolName,
    description,
    language,
    version: finalVersion,
    compiledAt: existing?.compiledAt || new Date().toISOString(),
    lastCompiledTime: new Date().toISOString(),
    dependsOn,
    preconditions,
    postconditions,
    compilationMetadata: {
      ...compilationMetadata,
      lastCompiledTime: new Date().toISOString()
    },
    usage: existing?.usage || {
      totalExecutions: 0,
      avgLatencyMs: 0,
      successRate: 1.0,
      lastUsedAt: null
    },
    history
  };

  saveRegistryIndex(index, toolsDir);
  log.info(`Successfully registered native tool "${toolName}" (v${finalVersion}) in Cerebellum.`);

  return {
    toolName,
    path: toolFilePath,
    version: finalVersion
  };
}

/**
 * Remove a tool and its executable file from registry.
 * 
 * @param {string} toolName
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {boolean}
 */
export function unregisterTool(toolName, toolsDir = DEFAULT_TOOLS_DIR) {
  const index = loadRegistryIndex(toolsDir);
  if (!index[toolName]) return false;

  const meta = index[toolName];
  const toolExt = meta.language === 'python' ? '.py' : (meta.language === 'shell' ? '.sh' : '.js');
  const filePath = path.join(toolsDir, `${toolName}${toolExt}`);

  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }

  delete index[toolName];
  saveRegistryIndex(index, toolsDir);
  log.info(`Unregistered tool "${toolName}".`);
  return true;
}

/**
 * Tokenize text into normalized keyword terms (lowercase, stripped punctuation, stop-words removed).
 * 
 * @private
 * @param {string} text
 * @returns {string[]}
 */
function tokenize(text) {
  if (!text || typeof text !== 'string') return [];
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_\s-]/g, ' ')
    .split(/[\s_-]+/)
    .filter(t => t.length > 1 && !STOP_WORDS.has(t));
}

/**
 * Perform semantic search for tools using TF-IDF ranking over descriptions and names.
 * 
 * @param {string} query - Free-form search query
 * @param {number} [limit=5] - Maximum number of results to return
 * @param {string} [toolsDir=DEFAULT_TOOLS_DIR]
 * @returns {Array<{ name: string, description: string, score: number, metadata: Object }>}
 */
export function findToolByDescription(query, limit = 5, toolsDir = DEFAULT_TOOLS_DIR) {
  const index = loadRegistryIndex(toolsDir);
  const toolList = Object.values(index);
  if (toolList.length === 0) return [];

  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) {
    return toolList.slice(0, limit).map(t => ({ name: t.name, description: t.description, score: 0, metadata: t }));
  }

  const N = toolList.length;

  // 1. Calculate Document Frequencies (DF)
  const df = {};
  for (const token of queryTokens) {
    df[token] = 0;
    for (const tool of toolList) {
      const docTokens = new Set([
        ...tokenize(tool.name),
        ...tokenize(tool.description || '')
      ]);
      if (docTokens.has(token)) {
        df[token]++;
      }
    }
  }

  // 2. Score each tool via TF-IDF
  const scored = [];
  for (const tool of toolList) {
    const nameTokens = tokenize(tool.name);
    const descTokens = tokenize(tool.description || '');
    const allTokens = [...nameTokens, ...descTokens];
    const docLength = allTokens.length || 1;

    // Count term frequencies
    const tf = {};
    for (const t of allTokens) {
      tf[t] = (tf[t] || 0) + 1;
    }

    let score = 0;
    for (const q of queryTokens) {
      const termFreq = tf[q] || 0;
      if (termFreq > 0) {
        // TF normalized by document length
        const normTf = termFreq / docLength;
        // Smoothed IDF
        const idf = Math.log((N + 1) / ((df[q] || 0) + 1)) + 1.0;
        let termScore = normTf * idf;

        // Boost matches in tool name directly
        if (nameTokens.includes(q)) {
          termScore *= 3.0;
        }

        score += termScore;
      }
    }

    // Exact phrase boost in description or name
    const qLower = query.toLowerCase().trim();
    if (tool.name.toLowerCase().includes(qLower)) {
      score += 5.0;
    } else if ((tool.description || '').toLowerCase().includes(qLower)) {
      score += 2.0;
    }

    if (score > 0) {
      scored.push({
        name: tool.name,
        description: tool.description,
        score: Number(score.toFixed(4)),
        metadata: tool
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

export default {
  loadRegistryIndex,
  saveRegistryIndex,
  hasTool,
  getTool,
  getToolMetadata,
  getToolHistory,
  listTools,
  getToolDependencies,
  getToolDependents,
  getDependencyGraph,
  updateToolUsage,
  executeTool,
  registerTool,
  unregisterTool,
  findToolByDescription,
  DEFAULT_TOOLS_DIR
};
