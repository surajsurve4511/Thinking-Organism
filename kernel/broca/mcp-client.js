/**
 * @file mcp-client.js
 * @module BROCA:MCP-CLIENT
 * 
 * Neuroscience Metaphor:
 * Represents the receptive language network of Broca's Area (specifically Brodmann Area 44/45),
 * which processes external structured syntactical communications, decodes procedural grammars,
 * and engages in sensory-linguistic dialogue with foreign cognitive agents and tools.
 * 
 * Research Basis:
 * - Model Context Protocol (Anthropic, 2024 / Linux Foundation):
 *   Open standard protocol enabling agents to seamlessly discover and execute external tools,
 *   prompts, and context resources across process boundaries via JSON-RPC 2.0.
 */

import { spawn } from 'child_process';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('BROCA:MCP-CLIENT');

/**
 * MCPClient: Connects to external Model Context Protocol (MCP) servers via stdio or SSE transports,
 * executes the bidirectional initialization handshake, and provides standard methods for tool
 * invocation and resource retrieval.
 */
export class MCPClient {
  /**
   * Initializes an MCP Client.
   * @param {Object} [options={}] - Client options.
   * @param {string} [options.name='Thinking-Organism-Broca'] - Client identifier.
   * @param {string} [options.version='2.0.0'] - Client version.
   * @param {number} [options.timeoutMs=30000] - Request timeout in milliseconds.
   */
  constructor(options = {}) {
    this.name = options.name || 'Thinking-Organism-Broca';
    this.version = options.version || '2.0.0';
    this.timeoutMs = options.timeoutMs || 30000;

    this.transport = null;
    this.childProcess = null;
    this.connected = false;
    this.serverInfo = null;
    this.serverCapabilities = null;

    /** @type {Map<number|string, {resolve: Function, reject: Function, timer: NodeJS.Timeout}>} */
    this.pendingRequests = new Map();
    this.nextRequestId = 0;
    this.stdoutBuffer = '';

    // SSE specific state
    this.sseAbortController = null;
    this.ssePostUrl = null;
  }

  /**
   * Connects to an MCP server using either 'stdio' or 'sse' transport,
   * then completes the JSON-RPC initialization handshake.
   * 
   * @param {Object} transport - Transport configuration.
   * @param {'stdio'|'sse'} transport.type - Transport type.
   * @param {string} [transport.command] - Executable command for stdio.
   * @param {Array<string>} [transport.args=[]] - Arguments for child process.
   * @param {Object} [transport.env={}] - Additional environment variables.
   * @param {string} [transport.cwd] - Working directory for child process.
   * @param {string} [transport.url] - URL for SSE connection.
   * @param {Object} [transport.headers={}] - Custom headers for SSE.
   * @returns {Promise<{success: boolean, serverInfo?: Object, capabilities?: Object, error?: string}>}
   */
  async connect(transport) {
    if (!transport || !transport.type) {
      return { success: false, error: 'Invalid transport configuration: missing transport.type' };
    }

    this.transport = transport;
    log.info(`Connecting to MCP server using transport: ${transport.type}`);

    try {
      if (transport.type === 'stdio') {
        await this._initStdioTransport(transport);
      } else if (transport.type === 'sse') {
        await this._initSSETransport(transport);
      } else {
        return { success: false, error: `Unsupported transport type: ${transport.type}` };
      }

      // Perform MCP initialization handshake
      log.info('Initiating MCP initialization handshake...');
      const initResult = await this._sendRequest('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {
          roots: { listChanged: true },
          sampling: {}
        },
        clientInfo: {
          name: this.name,
          version: this.version
        }
      });

      this.serverInfo = initResult?.serverInfo || {};
      this.serverCapabilities = initResult?.capabilities || {};

      // Send initialized notification as per MCP specification
      await this._sendNotification('notifications/initialized', {});
      this.connected = true;

      log.info(`MCP connection established with: ${this.serverInfo.name || 'unnamed server'} (v${this.serverInfo.version || 'unknown'})`);

      return {
        success: true,
        serverInfo: this.serverInfo,
        capabilities: this.serverCapabilities
      };
    } catch (err) {
      log.error(`Failed to connect to MCP server: ${err.message}`);
      await this.disconnect();
      return {
        success: false,
        error: err.message
      };
    }
  }

  /**
   * Initializes the stdio transport by spawning the child process.
   * @private
   */
  async _initStdioTransport(transport) {
    return new Promise((resolve, reject) => {
      const command = transport.command;
      const args = transport.args || [];
      const env = { ...process.env, ...(transport.env || {}) };
      const cwd = transport.cwd || process.cwd();

      if (!command) {
        return reject(new Error('stdio transport requires a command'));
      }

      log.info(`Spawning stdio process: ${command} ${args.join(' ')}`);

      this.childProcess = spawn(command, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env,
        cwd
      });

      let spawned = false;

      this.childProcess.on('spawn', () => {
        spawned = true;
        resolve();
      });

      this.childProcess.on('error', (err) => {
        log.error(`MCP child process error: ${err.message}`);
        if (!spawned) reject(err);
      });

      this.childProcess.on('exit', (code, signal) => {
        log.warn(`MCP child process exited (code: ${code}, signal: ${signal})`);
        this.connected = false;
        this._rejectAllPending(new Error(`MCP child process exited with code ${code}`));
      });

      this.childProcess.stderr.on('data', (chunk) => {
        const text = chunk.toString();
        log.debug(`[MCP SERVER STDERR] ${text.trim()}`);
      });

      this.childProcess.stdout.on('data', (chunk) => {
        this._handleStdoutData(chunk);
      });
    });
  }

  /**
   * Processes incoming chunks from child process stdout (supports newline-delimited JSON-RPC).
   * @private
   */
  _handleStdoutData(chunk) {
    this.stdoutBuffer += chunk.toString();
    const lines = this.stdoutBuffer.split('\n');
    this.stdoutBuffer = lines.pop(); // Keep remainder in buffer

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const msg = JSON.parse(trimmed);
        this._handleIncomingMessage(msg);
      } catch (e) {
        log.debug(`Non-JSON stdout line from MCP server: ${trimmed}`);
      }
    }
  }

  /**
   * Initializes the SSE transport.
   * @private
   */
  async _initSSETransport(transport) {
    const url = transport.url;
    if (!url) throw new Error('SSE transport requires a url');

    this.sseAbortController = new AbortController();
    this.ssePostUrl = url; // Fallback POST URL

    log.info(`Connecting to MCP SSE endpoint: ${url}`);

    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'Accept': 'text/event-stream',
        ...(transport.headers || {})
      },
      signal: this.sseAbortController.signal
    });

    if (!res.ok) {
      throw new Error(`SSE handshake failed with HTTP ${res.status}: ${res.statusText}`);
    }

    // Start background reader for SSE stream
    this._readSSEStream(res.body);
  }

  /**
   * Reads and parses SSE stream chunks.
   * @private
   */
  async _readSSEStream(stream) {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let currentEvent = 'message';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) {
            currentEvent = 'message';
            continue;
          }

          if (trimmed.startsWith('event:')) {
            currentEvent = trimmed.slice(6).trim();
          } else if (trimmed.startsWith('data:')) {
            const dataStr = trimmed.slice(5).trim();
            if (currentEvent === 'endpoint') {
              // Server announced the POST endpoint URL for RPC messages
              try {
                const base = new URL(this.transport.url);
                this.ssePostUrl = new URL(dataStr, base).toString();
                log.info(`MCP SSE POST endpoint set to: ${this.ssePostUrl}`);
              } catch (_) {
                this.ssePostUrl = dataStr;
              }
            } else {
              try {
                const msg = JSON.parse(dataStr);
                this._handleIncomingMessage(msg);
              } catch (_) {}
            }
          }
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        log.warn(`SSE stream closed with error: ${err.message}`);
      }
    }
  }

  /**
   * Routes incoming JSON-RPC 2.0 messages (responses and notifications).
   * @private
   */
  _handleIncomingMessage(msg) {
    if (!msg || typeof msg !== 'object') return;

    // Check if this is a response to a pending request
    if (msg.id !== undefined && this.pendingRequests.has(msg.id)) {
      const { resolve, reject, timer } = this.pendingRequests.get(msg.id);
      clearTimeout(timer);
      this.pendingRequests.delete(msg.id);

      if (msg.error) {
        reject(new Error(`MCP error ${msg.error.code || ''}: ${msg.error.message || JSON.stringify(msg.error)}`));
      } else {
        resolve(msg.result);
      }
      return;
    }

    // Otherwise, handle server notifications
    if (msg.method) {
      log.debug(`Received MCP server notification: ${msg.method}`, msg.params);
    }
  }

  /**
   * Rejects all currently pending requests upon connection loss.
   * @private
   */
  _rejectAllPending(error) {
    for (const [id, req] of this.pendingRequests.entries()) {
      clearTimeout(req.timer);
      req.reject(error);
    }
    this.pendingRequests.clear();
  }

  /**
   * Sends a JSON-RPC 2.0 request and returns a Promise for the result.
   * @private
   */
  async _sendRequest(method, params = {}) {
    this.nextRequestId++;
    const id = this.nextRequestId;
    const payload = {
      jsonrpc: '2.0',
      id,
      method,
      params
    };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id);
          reject(new Error(`MCP request '${method}' timed out after ${this.timeoutMs}ms`));
        }
      }, this.timeoutMs);

      this.pendingRequests.set(id, { resolve, reject, timer });

      this._writeMessage(payload).catch((err) => {
        clearTimeout(timer);
        this.pendingRequests.delete(id);
        reject(err);
      });
    });
  }

  /**
   * Sends a JSON-RPC 2.0 notification (no response expected).
   * @private
   */
  async _sendNotification(method, params = {}) {
    const payload = {
      jsonrpc: '2.0',
      method,
      params
    };
    return this._writeMessage(payload);
  }

  /**
   * Dispatches a JSON-RPC payload across the active transport.
   * @private
   */
  async _writeMessage(payload) {
    const jsonStr = JSON.stringify(payload);

    if (this.transport.type === 'stdio') {
      if (!this.childProcess || !this.childProcess.stdin || this.childProcess.killed) {
        throw new Error('stdio transport is not open');
      }
      this.childProcess.stdin.write(jsonStr + '\n');
      return;
    }

    if (this.transport.type === 'sse') {
      const postUrl = this.ssePostUrl || this.transport.url;
      const res = await fetch(postUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.transport.headers || {})
        },
        body: jsonStr
      });

      if (!res.ok) {
        throw new Error(`Failed to POST to MCP SSE endpoint (HTTP ${res.status}): ${await res.text()}`);
      }

      // In some SSE implementations, response is returned in the POST response body
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        try {
          const bodyJson = await res.json();
          this._handleIncomingMessage(bodyJson);
        } catch (_) {}
      }
    }
  }

  /**
   * Discovers available tools from the connected MCP server.
   * 
   * @returns {Promise<Array<{name: string, description: string, inputSchema: Object}>>}
   */
  async listTools() {
    if (!this.connected) {
      log.warn('listTools called before connection established');
      return [];
    }

    try {
      const result = await this._sendRequest('tools/list', {});
      const tools = Array.isArray(result?.tools) ? result.tools : [];
      log.info(`Discovered ${tools.length} tools from MCP server`);
      return tools;
    } catch (err) {
      log.error(`Failed to list tools from MCP server: ${err.message}`);
      return [];
    }
  }

  /**
   * Invokes an MCP tool by name with arguments and returns the result.
   * 
   * @param {string} name - Name of the tool.
   * @param {Object} [args={}] - Arguments for the tool invocation.
   * @returns {Promise<{content: Array<Object>, isError: boolean}>}
   */
  async callTool(name, args = {}) {
    if (!this.connected) {
      return {
        content: [{ type: 'text', text: 'Error: MCP client is not connected' }],
        isError: true
      };
    }

    log.info(`Calling MCP tool "${name}"`);

    try {
      const result = await this._sendRequest('tools/call', {
        name,
        arguments: args
      });

      return {
        content: Array.isArray(result?.content) ? result.content : [{ type: 'text', text: JSON.stringify(result) }],
        isError: Boolean(result?.isError)
      };
    } catch (err) {
      log.error(`MCP tool call to "${name}" failed: ${err.message}`);
      return {
        content: [{ type: 'text', text: err.message }],
        isError: true
      };
    }
  }

  /**
   * Lists available resources exposed by the connected MCP server.
   * 
   * @returns {Promise<Array<Object>>}
   */
  async listResources() {
    if (!this.connected) return [];
    try {
      const result = await this._sendRequest('resources/list', {});
      return Array.isArray(result?.resources) ? result.resources : [];
    } catch (err) {
      log.error(`Failed to list resources from MCP server: ${err.message}`);
      return [];
    }
  }

  /**
   * Reads a resource by URI from the connected MCP server.
   * 
   * @param {string} uri - URI of the resource.
   * @returns {Promise<{contents: Array<Object>, isError?: boolean, error?: string}>}
   */
  async readResource(uri) {
    if (!this.connected) {
      return { contents: [], isError: true, error: 'MCP client is not connected' };
    }

    try {
      const result = await this._sendRequest('resources/read', { uri });
      return {
        contents: Array.isArray(result?.contents) ? result.contents : [],
        isError: false
      };
    } catch (err) {
      log.error(`Failed to read resource "${uri}": ${err.message}`);
      return {
        contents: [],
        isError: true,
        error: err.message
      };
    }
  }

  /**
   * Disconnects the MCP client, kills child processes, and cleans up active handles.
   * 
   * @returns {Promise<{success: boolean}>}
   */
  async disconnect() {
    log.info('Disconnecting MCP client...');
    this.connected = false;

    this._rejectAllPending(new Error('MCP client disconnected'));

    if (this.sseAbortController) {
      try {
        this.sseAbortController.abort();
      } catch (_) {}
      this.sseAbortController = null;
    }

    if (this.childProcess) {
      try {
        this.childProcess.kill('SIGTERM');
      } catch (_) {}
      this.childProcess = null;
    }

    this.serverInfo = null;
    this.serverCapabilities = null;
    this.transport = null;

    return { success: true };
  }
}

export default MCPClient;
