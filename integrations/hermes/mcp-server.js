#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { toolDefinitions } from './service.js';
const base = new URL(process.env.ORGANISM_URL || 'http://127.0.0.1:3900');
if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) throw new Error('Business service must be local');
const server = new McpServer({ name: 'thinking-organism', version: '0.2.0' });
for (const tool of toolDefinitions) {
  server.registerTool(tool.name, { description: tool.description, inputSchema: tool.schema,
    annotations: { readOnlyHint: tool.readOnly, destructiveHint: false, openWorldHint: tool.name === 'lead_discover' } }, async input => {
    try {
      const response = await fetch(new URL(`/api/business/${tool.name}`, base), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.timeout(60000),
      });
      const result = await response.json();
      return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: !response.ok };
    } catch (error) { return { content: [{ type: 'text', text: `Business service unavailable: ${error.message}. Start npm start in the project.` }], isError: true }; }
  });
}
await server.connect(new StdioServerTransport());
