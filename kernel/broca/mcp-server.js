/**
 * @file mcp-server.js
 * @module BROCA:MCP-SERVER
 * 
 * Neuroscience Metaphor:
 * Represents the expressive motor articulation center of Broca's Area. In neuroanatomy,
 * Broca's area translates internal thoughts into executable linguistic expressions and motor phonetics.
 * In Thinking Organism 2.0, MCPServer exposes the organism's compiled procedural skills (Cerebellum motor routines)
 * and cognitive tools as standard Model Context Protocol (MCP) endpoints, allowing external agents
 * and human environments to invoke them transparently.
 * 
 * Research Basis:
 * - Model Context Protocol Specification (Anthropic, 2024 / Linux Foundation):
 *   Standardized server interface for tool discovery (`tools/list`) and invocation (`tools/call`) over JSON-RPC 2.0.
 * - Zero-Token Procedural Execution:
 *   Exposing JIT-compiled native JavaScript tools to bypass prompt overhead and latency.
 */

import readline from 'readline';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';
import { executeTool, hasTool } from '../../src/morphic/registry.js';

const log = createLogger('BROCA:MCP-SERVER');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TOOLS_REGISTRY_FILE = path.resolve(__dirname, '../../tools/compiled/registry.json');

/**
 * MCPServer: Exposes Thinking Organism's native and compiled tools to any MCP-compliant client.
 */
export class MCPServer {
  /**
   * Initializes the MCP Server.
   * @param {Object} [options={}] - Server options.
   * @param {string} [options.name='Thinking-Organism-MCPServer'] - Server name.
   * @param {string} [options.version='2.0.0'] - Server version.
   */
  constructor(options = {}) {
    this.name = options.name || 'Thinking-Organism-MCPServer';
    this.version = options.version || '2.0.0';

    /** @type {Map<string, {name: string, description: string, inputSchema: Object, zodSchema: z.ZodType|null, handler: Function}>} */
    this.tools = new Map();

    this.transport = null;
    this.readlineInterface = null;
    this.running = false;
  }

  /**
   * Registers a tool with the MCP Server.
   * 
   * @param {string} name - Unique tool identifier.
   * @param {string} description - Natural language description of what the tool accomplishes.
   * @param {Object|z.ZodType} inputSchema - JSON Schema object or Zod schema for input validation.
   * @param {Function} handler - Async function `(args) => any` that executes the tool.
   * @returns {MCPServer} Returns this instance for chaining.
   */
  registerTool(name, description, inputSchema, handler) {
    if (!name || typeof handler !== 'function') {
      log.warn(`Invalid tool registration attempt for "${name}"`);
      return this;
    }

    let jsonSchema = {};
    let zodSchema = null;

    if (inputSchema instanceof z.ZodType) {
      zodSchema = inputSchema;
      // Synthesize basic JSON Schema representation from Zod
      jsonSchema = {
        type: 'object',
        properties: {},
        description: inputSchema.description || `Input schema for ${name}`
      };
    } else if (inputSchema && typeof inputSchema === 'object') {
      jsonSchema = inputSchema;
      // Attempt to build basic Zod validator if properties declared
      if (inputSchema.properties && typeof inputSchema.properties === 'object') {
        try {
          const shape = {};
          for (const [key, prop] of Object.entries(inputSchema.properties)) {
            let fieldSchema = z.any();
            if (prop.type === 'string') fieldSchema = z.string();
            else if (prop.type === 'number') fieldSchema = z.number();
            else if (prop.type === 'boolean') fieldSchema = z.boolean();
            else if (prop.type === 'array') fieldSchema = z.array(z.any());
            else if (prop.type === 'object') fieldSchema = z.record(z.any());

            const isRequired = Array.isArray(inputSchema.required) && inputSchema.required.includes(key);
            shape[key] = isRequired ? fieldSchema : fieldSchema.optional();
          }
          zodSchema = z.object(shape);
        } catch (_) {
          zodSchema = null;
        }
      }
    } else {
      jsonSchema = { type: 'object', properties: {} };
    }

    this.tools.set(name, {
      name,
      description: description || `Tool ${name}`,
      inputSchema: jsonSchema,
      zodSchema,
      handler
    });

    log.info(`Registered tool: "${name}" (${this.tools.size} total tools)`);
    return this;
  }

  /**
   * Auto-registers compiled procedural tools from the Cerebellum / Morphic tool catalog.
   * 
   * @param {Object} [registry] - Optional custom registry object with tools or listTools().
   * @returns {Promise<{registeredCount: number, tools: Array<string>}>}
   */
  async registerCompiledTools(registry = null) {
    log.info('Auto-registering compiled tools from Cerebellum registry...');
    const registeredNames = [];

    let activeRegistry = registry;
    if (!activeRegistry) {
      try {
        activeRegistry = await import('../cerebellum/registry.js');
      } catch (_) {}
    }

    // 1. If registry available
    if (activeRegistry) {
      if (typeof activeRegistry.listTools === 'function') {
        try {
          const list = await activeRegistry.listTools();
          for (const t of list) {
            this.registerTool(
              t.name,
              t.description || `Compiled tool ${t.name}`,
              t.inputSchema || { type: 'object', properties: {} },
              async (args) => {
                if (typeof activeRegistry.executeTool === 'function') {
                  return activeRegistry.executeTool(t.name, args);
                }
                return executeTool(t.name, args);
              }
            );
            registeredNames.push(t.name);
          }
        } catch (err) {
          log.warn(`Failed to read from custom registry: ${err.message}`);
        }
      } else if (typeof activeRegistry.loadRegistryIndex === 'function') {
        try {
          const index = activeRegistry.loadRegistryIndex();
          for (const [toolName, info] of Object.entries(index)) {
            if (!this.tools.has(toolName)) {
              this.registerTool(
                toolName,
                info.description || `Compiled tool ${toolName}`,
                info.inputSchema || { type: 'object', properties: {} },
                async (args) => {
                  if (typeof activeRegistry.executeTool === 'function') {
                    return activeRegistry.executeTool(toolName, args);
                  }
                  return executeTool(toolName, args);
                }
              );
              registeredNames.push(toolName);
            }
          }
        } catch (err) {
          log.warn(`Failed to read from cerebellum loadRegistryIndex: ${err.message}`);
        }
      } else if (typeof activeRegistry === 'object') {
        for (const [toolName, info] of Object.entries(activeRegistry)) {
          if (toolName && typeof info === 'object') {
            this.registerTool(
              toolName,
              info.description || `Compiled tool ${toolName}`,
              info.inputSchema || { type: 'object', properties: {} },
              async (args) => executeTool(toolName, args)
            );
            registeredNames.push(toolName);
          }
        }
      }
    }

    // 2. Default: Inspect Morphic / Cerebellum persistent compiled registry
    if (fs.existsSync(TOOLS_REGISTRY_FILE)) {
      try {
        const raw = fs.readFileSync(TOOLS_REGISTRY_FILE, 'utf8');
        const index = JSON.parse(raw);
        for (const [toolName, metadata] of Object.entries(index)) {
          if (!this.tools.has(toolName)) {
            this.registerTool(
              toolName,
              metadata.description || `Compiled Cerebellum tool ${toolName}`,
              {
                type: 'object',
                properties: {
                  input: { description: 'Input data or payload for compiled tool' }
                }
              },
              async (args) => {
                const inputPayload = args?.input !== undefined ? args.input : args;
                return executeTool(toolName, inputPayload);
              }
            );
            registeredNames.push(toolName);
          }
        }
      } catch (err) {
        log.warn(`Could not read tools registry file: ${err.message}`);
      }
    }

    log.info(`Registered ${registeredNames.length} compiled tools into MCP Server`);
    return {
      registeredCount: registeredNames.length,
      tools: registeredNames
    };
  }

  /**
   * Starts listening for JSON-RPC 2.0 messages on the specified transport.
   * 
   * @param {Object} [transport={type: 'stdio'}] - Transport configuration.
   * @returns {Promise<{success: boolean, transport: string}>}
   */
  async start(transport = { type: 'stdio' }) {
    this.transport = transport;

    if (transport.type === 'stdio') {
      log.info('Starting MCP Server on stdio transport...');
      this.readlineInterface = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
        terminal: false
      });

      this.readlineInterface.on('line', async (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;

        let request;
        try {
          request = JSON.parse(trimmed);
        } catch (_) {
          const parseError = {
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error: Invalid JSON' }
          };
          process.stdout.write(JSON.stringify(parseError) + '\n');
          return;
        }

        const response = await this.handleMessage(request);
        if (response !== null && response !== undefined) {
          process.stdout.write(JSON.stringify(response) + '\n');
        }
      });

      this.running = true;
      return { success: true, transport: 'stdio' };
    }

    return { success: false, error: `Unsupported server transport: ${transport.type}` };
  }

  /**
   * Dispatches and handles a single incoming JSON-RPC 2.0 message.
   * 
   * @param {Object} request - Parsed JSON-RPC request object.
   * @returns {Promise<Object|null>} JSON-RPC response object or null for notifications.
   */
  async handleMessage(request) {
    if (!request || typeof request !== 'object') {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' }
      };
    }

    const { jsonrpc, id, method, params } = request;
    const isNotification = id === undefined || id === null;

    log.debug(`Handling MCP request method="${method}" (id=${id})`);

    try {
      switch (method) {
        case 'initialize': {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: '2024-11-05',
              capabilities: {
                tools: { listChanged: false },
                resources: { subscribe: false, listChanged: false }
              },
              serverInfo: {
                name: this.name,
                version: this.version
              }
            }
          };
        }

        case 'notifications/initialized': {
          log.info('MCP Client confirmed initialization');
          return null; // Notifications produce no response
        }

        case 'ping': {
          return { jsonrpc: '2.0', id, result: {} };
        }

        case 'tools/list': {
          const toolList = Array.from(this.tools.values()).map(t => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema
          }));

          return {
            jsonrpc: '2.0',
            id,
            result: {
              tools: toolList
            }
          };
        }

        case 'tools/call': {
          const toolName = params?.name;
          const toolArgs = params?.arguments || {};

          if (!toolName || !this.tools.has(toolName)) {
            return {
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'text', text: `Tool not found: "${toolName}"` }],
                isError: true
              }
            };
          }

          const tool = this.tools.get(toolName);

          // Validate inputs against Zod schema if available
          let validatedArgs = toolArgs;
          if (tool.zodSchema) {
            const parseResult = tool.zodSchema.safeParse(toolArgs);
            if (!parseResult.success) {
              const issues = parseResult.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join(', ');
              log.warn(`Tool "${toolName}" input validation failed: ${issues}`);
              return {
                jsonrpc: '2.0',
                id,
                result: {
                  content: [{ type: 'text', text: `Input schema validation error: ${issues}` }],
                  isError: true
                }
              };
            }
            validatedArgs = parseResult.data;
          }

          // Execute tool handler
          try {
            const rawResult = await tool.handler(validatedArgs);
            const contentText = typeof rawResult === 'string' ? rawResult : JSON.stringify(rawResult, null, 2);

            return {
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'text', text: contentText }],
                isError: false
              }
            };
          } catch (execErr) {
            log.error(`Execution error in tool "${toolName}": ${execErr.message}`);
            return {
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'text', text: `Execution error: ${execErr.message}` }],
                isError: true
              }
            };
          }
        }

        default: {
          if (isNotification) return null;
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32601,
              message: `Method not found: ${method}`
            }
          };
        }
      }
    } catch (err) {
      log.error(`Internal server error processing method "${method}": ${err.message}`);
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32603,
          message: `Internal error: ${err.message}`
        }
      };
    }
  }

  /**
   * Stops the MCP Server and detaches input listeners.
   * 
   * @returns {Promise<{stopped: boolean}>}
   */
  async stop() {
    log.info('Stopping MCP Server...');
    if (this.readlineInterface) {
      this.readlineInterface.close();
      this.readlineInterface = null;
    }
    this.running = false;
    return { stopped: true };
  }
}

export default MCPServer;
