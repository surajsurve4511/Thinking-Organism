/**
 * Morphic Tool Registry
 * 
 * Persistent catalog for JIT-compiled native tools.
 * Enables zero-token, low-latency execution of recurring tasks.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { compileTool } from './compiler.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('MORPHIC:REGISTRY');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TOOLS_DIR = path.resolve(__dirname, '../../tools/compiled');
const REGISTRY_FILE = path.join(TOOLS_DIR, 'registry.json');

// Ensure storage directory exists
if (!fs.existsSync(TOOLS_DIR)) {
  fs.mkdirSync(TOOLS_DIR, { recursive: true });
}

function loadRegistryIndex() {
  if (fs.existsSync(REGISTRY_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'));
    } catch (_) {
      return {};
    }
  }
  return {};
}

function saveRegistryIndex(index) {
  fs.writeFileSync(REGISTRY_FILE, JSON.stringify(index, null, 2), 'utf8');
}

/**
 * Check if a compiled tool exists for a given signature.
 * 
 * @param {string} toolName 
 * @returns {boolean}
 */
export function hasTool(toolName) {
  const index = loadRegistryIndex();
  return Boolean(index[toolName] && fs.existsSync(path.join(TOOLS_DIR, `${toolName}.js`)));
}

/**
 * Execute a compiled native tool with 0 LLM tokens.
 * 
 * @param {string} toolName 
 * @param {any} input 
 * @returns {Promise<any>}
 */
export async function executeTool(toolName, input) {
  if (!hasTool(toolName)) {
    throw new Error(`Tool "${toolName}" is not registered in the Morphic engine.`);
  }

  const toolPath = path.join(TOOLS_DIR, `${toolName}.js`);
  // Import dynamically
  const module = await import(`file://${toolPath}?v=${Date.now()}`);
  if (typeof module.execute !== 'function') {
    throw new Error(`Compiled tool ${toolName} does not export an execute function.`);
  }

  const startTime = Date.now();
  const result = await module.execute(input);
  const latencyMs = Date.now() - startTime;

  log.info(`Executed compiled tool "${toolName}" in ${latencyMs}ms (0 tokens consumed)`);
  return { result, latencyMs, zeroTokens: true };
}

/**
 * Compile a task into a tool and save to registry.
 */
export async function compileAndRegister({ toolName, taskDescription, examples }) {
  const compilation = await compileTool({ toolName, taskDescription, examples });

  if (!compilation.success) {
    throw new Error(`Compilation failed: ${compilation.error}`);
  }

  const toolFilePath = path.join(TOOLS_DIR, `${toolName}.js`);
  const wrappedModule = `
// Auto-compiled by Morphic Engine
// Tool: ${toolName}
// Description: ${taskDescription}
// Compiled at: ${new Date().toISOString()}

${compilation.code}

export { execute };
`;

  fs.writeFileSync(toolFilePath, wrappedModule.trim(), 'utf8');

  // Update registry index
  const index = loadRegistryIndex();
  index[toolName] = {
    name: toolName,
    description: taskDescription,
    compiledAt: new Date().toISOString(),
    examplesCount: examples.length,
    attempts: compilation.attempts
  };
  saveRegistryIndex(index);

  log.info(`Successfully saved and registered native tool: ${toolName}`);
  return { toolName, path: toolFilePath };
}
