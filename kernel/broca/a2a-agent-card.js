/**
 * @file a2a-agent-card.js
 * @module BROCA:A2A
 * 
 * Neuroscience Metaphor:
 * Represents the social cognition and Theory of Mind network (the Broca-Temporoparietal Junction axis),
 * through which an organism presents its identity, declares its behavioral capabilities to peers,
 * and coordinates collaborative division of labor across independent agents.
 * 
 * Research Basis:
 * - Agent-to-Agent (A2A) Protocol Specification (Google / Linux Foundation, 2025):
 *   Standard for decentralized agent federation, capability discovery via Agent Cards,
 *   and asynchronous multi-agent task lifecycle coordination (`tasks/send`, `tasks/get`, `tasks/cancel`).
 */

import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('BROCA:A2A');

/**
 * Zod schema for an A2A Agent Card.
 */
export const AgentCardSchema = z.object({
  name: z.string().describe('Agent system identity name'),
  description: z.string().describe('Comprehensive capability summary'),
  url: z.string().url().describe('Base HTTP/WebSocket endpoint for A2A communications'),
  capabilities: z.object({
    streaming: z.boolean().default(true),
    pushNotifications: z.boolean().default(false)
  }),
  skills: z.array(z.object({
    id: z.string(),
    name: z.string(),
    description: z.string()
  })),
  defaultInputModes: z.array(z.string()),
  defaultOutputModes: z.array(z.string())
});

/**
 * In-memory registry for A2A federated tasks.
 * @type {Map<string, {id: string, status: string, skillId: string, input: any, result: any, error: any, progress: number, createdAt: string, updatedAt: string}>}
 */
const taskStore = new Map();

/**
 * Generates the standardized A2A Agent Card JSON publishing the organism's capabilities.
 * 
 * @param {Object} [config={}] - Optional configuration overrides.
 * @param {string} [config.name] - Agent name.
 * @param {string} [config.description] - Description of system.
 * @param {string|number} [config.port] - Server port.
 * @param {string} [config.url] - Direct URL override.
 * @param {Object} [config.capabilities] - Capability flags.
 * @param {Array<Object>} [config.skills] - Custom skills list.
 * @returns {Object} Standardized A2A Agent Card JSON.
 */
export function generateAgentCard(config = {}) {
  const port = config.port || process.env.SC_STATUS_PORT || 3847;
  const defaultUrl = `http://localhost:${port}/a2a`;

  const defaultSkills = [
    {
      id: 'jit-compile',
      name: 'JIT Tool Compilation',
      description: 'Compile cognitive tasks into zero-token native code'
    },
    {
      id: 'adversarial-verify',
      name: 'Adversarial Verification',
      description: 'Dual-brain red-team security testing'
    },
    {
      id: 'self-heal',
      name: 'Self-Healing Mutation',
      description: 'Automatically fix broken tools'
    }
  ];

  const card = {
    name: config.name || 'Thinking Organism',
    description: config.description || 'Self-compiling, self-healing autonomous agent operating system',
    url: config.url || defaultUrl,
    capabilities: {
      streaming: true,
      pushNotifications: false,
      ...(config.capabilities || {})
    },
    skills: Array.isArray(config.skills) ? config.skills : defaultSkills,
    defaultInputModes: ['text/plain', 'application/json'],
    defaultOutputModes: ['text/plain', 'application/json']
  };

  log.info(`Generated A2A Agent Card for "${card.name}" (${card.skills.length} skills exposed)`);
  return card;
}

/**
 * Dispatches and routes incoming A2A JSON-RPC 2.0 requests across the task lifecycle:
 * `tasks/send` -> `tasks/get` -> `tasks/cancel` and `agent/card`.
 * 
 * @param {Object} request - Incoming JSON-RPC 2.0 request.
 * @param {Object} [context={}] - Execution context, custom skill handlers, or configuration.
 * @returns {Promise<Object>} JSON-RPC 2.0 response.
 */
export async function handleA2ARequest(request, context = {}) {
  if (!request || typeof request !== 'object') {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request: expected JSON-RPC object' }
    };
  }

  const { jsonrpc, id, method, params } = request;

  if (jsonrpc !== '2.0') {
    return {
      jsonrpc: '2.0',
      id: id || null,
      error: { code: -32600, message: 'Invalid Request: jsonrpc must be "2.0"' }
    };
  }

  log.info(`Handling A2A request: method="${method}" id="${id}"`);

  try {
    switch (method) {
      // 1. Agent Discovery & Metadata
      case 'agent/card':
      case 'agent/getCard': {
        const card = generateAgentCard(context.config || {});
        return {
          jsonrpc: '2.0',
          id,
          result: card
        };
      }

      case 'ping': {
        return {
          jsonrpc: '2.0',
          id,
          result: { status: 'alive', timestamp: new Date().toISOString() }
        };
      }

      // 2. Task Lifecycle: Submit Task (tasks/send)
      case 'tasks/send': {
        const taskId = params?.id || `a2a_task_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const skillId = params?.skillId || 'generic';
        const input = params?.input || params?.message || {};

        const taskRecord = {
          id: taskId,
          status: 'accepted',
          skillId,
          input,
          result: null,
          error: null,
          progress: 0.0,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };

        taskStore.set(taskId, taskRecord);
        log.info(`Accepted A2A task [${taskId}] for skill: "${skillId}"`);

        // Check if custom handler exists in context
        const customHandler = context.handlers?.[skillId];
        if (typeof customHandler === 'function') {
          taskRecord.status = 'running';
          // Execute asynchronously or synchronously
          try {
            const output = await customHandler(input);
            taskRecord.status = 'completed';
            taskRecord.result = output;
            taskRecord.progress = 1.0;
            taskRecord.updatedAt = new Date().toISOString();
          } catch (handlerErr) {
            taskRecord.status = 'failed';
            taskRecord.error = handlerErr.message;
            taskRecord.updatedAt = new Date().toISOString();
          }
        } else {
          // Default built-in skill dispatch or immediate acknowledgement
          taskRecord.status = 'completed';
          taskRecord.result = {
            message: `Task ${taskId} processed by skill ${skillId}`,
            echoInput: input,
            acknowledgedAt: new Date().toISOString()
          };
          taskRecord.progress = 1.0;
        }

        return {
          jsonrpc: '2.0',
          id,
          result: {
            id: taskRecord.id,
            status: taskRecord.status,
            result: taskRecord.result,
            error: taskRecord.error
          }
        };
      }

      // 3. Task Lifecycle: Query Task Status (tasks/get)
      case 'tasks/get': {
        const queryId = params?.id || params?.taskId;
        if (!queryId) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Invalid params: missing task "id"' }
          };
        }

        const task = taskStore.get(queryId);
        if (!task) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: `Task not found: "${queryId}"` }
          };
        }

        return {
          jsonrpc: '2.0',
          id,
          result: {
            id: task.id,
            status: task.status,
            skillId: task.skillId,
            progress: task.progress,
            result: task.result,
            error: task.error,
            createdAt: task.createdAt,
            updatedAt: task.updatedAt
          }
        };
      }

      // 4. Task Lifecycle: Cancel Task (tasks/cancel)
      case 'tasks/cancel': {
        const cancelId = params?.id || params?.taskId;
        if (!cancelId) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Invalid params: missing task "id"' }
          };
        }

        const task = taskStore.get(cancelId);
        if (!task) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: `Task not found: "${cancelId}"` }
          };
        }

        task.status = 'cancelled';
        task.updatedAt = new Date().toISOString();
        log.info(`Cancelled A2A task [${cancelId}]`);

        return {
          jsonrpc: '2.0',
          id,
          result: {
            id: cancelId,
            status: 'cancelled',
            updatedAt: task.updatedAt
          }
        };
      }

      // 5. Unknown Method
      default: {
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
    log.error(`Unexpected error handling A2A request "${method}": ${err.message}`);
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
 * Accessor for active in-memory A2A task records.
 * @returns {Array<Object>}
 */
export function listA2ATasks() {
  return Array.from(taskStore.values());
}

/**
 * Clears the in-memory task store.
 */
export function clearA2ATasks() {
  taskStore.clear();
}

export default {
  generateAgentCard,
  handleA2ARequest,
  listA2ATasks,
  clearA2ATasks,
  AgentCardSchema
};
