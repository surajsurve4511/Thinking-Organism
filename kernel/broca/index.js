/**
 * @file index.js
 * @module BROCA
 * 
 * Neuroscience Metaphor:
 * Broca's Area (Brodmann areas 44 and 45) in the left frontal cortex orchestrates
 * syntactical processing, motor speech articulation, and inter-organism language dialogue.
 * In Thinking Organism 2.0, Broca's Area manages external communication protocols, exposing
 * internal capabilities and interacting with external services and agents.
 * 
 * Modules:
 * - `mcp-client.js`: Receptive MCP interface for discovering and calling external tools/resources.
 * - `mcp-server.js`: Articulatory MCP interface exposing compiled tools to foreign agents over stdio/IPC.
 * - `a2a-agent-card.js`: Theory of Mind and social capability negotiation via the A2A protocol.
 */

import { MCPClient } from './mcp-client.js';
import { MCPServer } from './mcp-server.js';
import { generateAgentCard, handleA2ARequest, listA2ATasks, clearA2ATasks, AgentCardSchema } from './a2a-agent-card.js';

export {
  MCPClient,
  MCPServer,
  generateAgentCard,
  handleA2ARequest,
  listA2ATasks,
  clearA2ATasks,
  AgentCardSchema
};

export default {
  MCPClient,
  MCPServer,
  generateAgentCard,
  handleA2ARequest,
  listA2ATasks,
  clearA2ATasks,
  AgentCardSchema
};
