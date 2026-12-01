/**
 * @file test-cortex-broca.js
 * Verification and integration test suite for Thinking Organism 2.0 Cortex and Broca's Area modules.
 */

import { Planner } from './kernel/cortex/planner.js';
import { WorldModel } from './kernel/cortex/world-model.js';
import { MCPServer } from './kernel/broca/mcp-server.js';
import { MCPClient } from './kernel/broca/mcp-client.js';
import { generateAgentCard, handleA2ARequest, listA2ATasks, clearA2ATasks } from './kernel/broca/a2a-agent-card.js';
import { z } from 'zod';
import assert from 'assert';

let passed = 0;
let failed = 0;

function it(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      console.log(`  \x1b[32m✔\x1b[0m ${name}`);
      passed++;
    })
    .catch((err) => {
      console.error(`  \x1b[31m✖\x1b[0m ${name}:`, err.message);
      failed++;
    });
}

console.log('\n============================================================');
console.log('🧪 TESTING CORTEX & BROCA KERNEL MODULES');
console.log('============================================================\n');

// ----------------------------------------------------
// 1. CORTEX: WORLD MODEL TESTS
// ----------------------------------------------------
console.log('--- 1. Testing Cortex: WorldModel ---');

const wm = new WorldModel();

await it('should add a causal transition rule', async () => {
  const rule = await wm.addTransitionRule(
    'uncompiled tool in registry',
    'compileTool',
    'native js tool compiled in registry with zero tokens',
    0.85
  );
  assert.strictEqual(rule.action, 'compileTool');
  assert.strictEqual(rule.confidence, 0.85);
  assert.strictEqual(wm.rules.size, 1);
});

await it('should predict outcome based on keyword overlap', async () => {
  const outcome = await wm.predictOutcome('uncompiled tool in registry', 'compileTool');
  assert.strictEqual(outcome.predictedState, 'native js tool compiled in registry with zero tokens');
  assert.ok(outcome.confidence > 0.5);
  assert.ok(outcome.ruleApplied !== null);
});

await it('should simulate a multi-step trajectory', async () => {
  await wm.addTransitionRule(
    'native js tool compiled in registry with zero tokens',
    'verifyTool',
    'verified and hardened tool ready for production',
    0.9
  );

  const sim = await wm.simulate('uncompiled tool in registry', ['compileTool', 'verifyTool']);
  assert.strictEqual(sim.trajectory.length, 2);
  assert.strictEqual(sim.finalState, 'verified and hardened tool ready for production');
  assert.ok(sim.overallConfidence > 0.4);
});

await it('should detect high-risk actions', async () => {
  const riskEval = await wm.evaluateRisk('production database', 'drop database if exists');
  assert.strictEqual(riskEval.isRisky, true);
  assert.ok(riskEval.riskScore >= 0.3);
  assert.ok(riskEval.risks.length > 0);
});

await it('should learn and reinforce rule from successful prediction', async () => {
  const learnResult = await wm.learnFromExecution(
    'compileTool',
    'native js tool compiled in registry with zero tokens',
    'native js tool compiled in registry with zero tokens'
  );
  assert.strictEqual(learnResult.success, true);
  assert.ok(learnResult.updatedRule.confidence >= 0.85);
});

await it('should adjust confidence and create corrective rule on prediction divergence', async () => {
  const learnResult = await wm.learnFromExecution(
    'compileTool',
    'native js tool compiled in registry with zero tokens',
    'compilation failed with syntax error in sandbox'
  );
  assert.strictEqual(learnResult.success, false);
  assert.strictEqual(learnResult.correctiveRuleCreated, true);
  assert.ok(learnResult.updatedRule.confidence < 0.9);
});

await it('should get confidence for action', async () => {
  const conf = await wm.getConfidence('compileTool');
  assert.ok(typeof conf === 'number');
  assert.ok(conf > 0);
});

// ----------------------------------------------------
// 2. CORTEX: PLANNER TESTS
// ----------------------------------------------------
console.log('\n--- 2. Testing Cortex: Planner ---');

// Mock codex function for predictable unit testing
const mockCodexFn = async ({ systemPrompt, userPrompt }) => {
  if (systemPrompt.includes('dynamic causal re-planner') || userPrompt.includes('Failed Step')) {
    return JSON.stringify({
      adaptedSubgoals: [
        {
          id: 'step_repaired',
          description: 'Alternative patched compilation using relaxed rules',
          dependencies: ['step_1'],
          estimatedComplexity: 'medium',
          actionHint: 'compile_with_fallback',
          expectedOutcome: 'Fallback tool compiled'
        },
        {
          id: 'step_3',
          description: 'Verify outcome',
          dependencies: ['step_repaired'],
          estimatedComplexity: 'low',
          actionHint: 'verify',
          expectedOutcome: 'Done'
        }
      ]
    });
  }

  if (systemPrompt.includes('critic for an autonomous agent')) {
    return JSON.stringify({
      score: 0.92,
      risks: ['Potential edge-case latency'],
      confidence: 0.88,
      reasoning: 'Plan dependencies are sound and steps are well-ordered.'
    });
  }

  if (systemPrompt.includes('alternative next tactical steps')) {
    return JSON.stringify({
      alternatives: [
        {
          id: 'branch_a',
          description: 'Direct compilation pathway',
          dependencies: [],
          estimatedComplexity: 'low',
          actionHint: 'direct_compile',
          expectedOutcome: 'Direct compile complete'
        },
        {
          id: 'branch_b',
          description: 'Sandboxed speculative pathway',
          dependencies: [],
          estimatedComplexity: 'medium',
          actionHint: 'speculative_compile',
          expectedOutcome: 'Speculative compile complete'
        }
      ]
    });
  }

  // Goal decomposition response
  return JSON.stringify({
    subgoals: [
      {
        id: 'step_1',
        description: 'Extract API schemas from OpenAPI document',
        dependencies: [],
        estimatedComplexity: 'low',
        actionHint: 'parse_openapi',
        expectedOutcome: 'Normalized schema object'
      },
      {
        id: 'step_2',
        description: 'JIT compile zero-token client tool',
        dependencies: ['step_1'],
        estimatedComplexity: 'high',
        actionHint: 'compileTool',
        expectedOutcome: 'Tool registered in Morphic catalog'
      },
      {
        id: 'step_3',
        description: 'Run dual-brain red-team verifier',
        dependencies: ['step_2'],
        estimatedComplexity: 'medium',
        actionHint: 'redTeamVerifyTool',
        expectedOutcome: 'Security verification passed'
      }
    ]
  });
};

const planner = new Planner({
  codexFn: mockCodexFn,
  worldModel: wm
});

let testPlan = null;

await it('should decompose a goal into ordered subgoals', async () => {
  const result = await planner.decompose('Automate lead discovery via JIT tool compilation');
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.subgoals.length, 3);
  assert.strictEqual(result.subgoals[0].id, 'step_1');
  assert.deepStrictEqual(result.subgoals[1].dependencies, ['step_1']);
  testPlan = result;
});

await it('should evaluate a plan feasibility with WorldModel and Critic', async () => {
  const evalResult = await planner.evaluatePlan(testPlan);
  assert.ok(evalResult.score >= 0 && evalResult.score <= 1);
  assert.ok(evalResult.confidence >= 0 && evalResult.confidence <= 1);
  assert.ok(Array.isArray(evalResult.risks));
});

await it('should select the best candidate plan', async () => {
  const planA = {
    goal: 'Test Plan A',
    subgoals: [{ id: 's1', description: 'Step 1', dependencies: [] }]
  };
  const planB = {
    goal: 'Test Plan B',
    subgoals: [{ id: 's1', description: 'Step 1', dependencies: [] }, { id: 's2', description: 'Step 2', dependencies: ['s1'] }]
  };

  const selection = await planner.selectBestPlan([planA, planB]);
  assert.ok(selection.bestPlan !== null);
  assert.ok(selection.bestScore > 0);
  assert.strictEqual(selection.rankedCandidates.length, 2);
});

await it('should replan upon step failure, preserving prior completed steps', async () => {
  const replanResult = await planner.replan(testPlan, 'step_2', 'Compilation sandbox timed out');
  assert.strictEqual(replanResult.success, true);
  assert.strictEqual(replanResult.replanned, true);
  assert.strictEqual(replanResult.failedStepId, 'step_2');
  assert.ok(replanResult.subgoals.length >= 2);
  // Prior step should be marked completed
  const step1 = replanResult.subgoals.find(s => s.id === 'step_1');
  assert.strictEqual(step1?.status, 'completed');
});

await it('should expand action tree using LATS', async () => {
  const rootNode = {
    id: 'root_lats',
    goal: 'Synthesize optimal tool',
    state: 'initial',
    planSoFar: []
  };

  const tree = await planner.expandTree(rootNode, 2, 2);
  assert.strictEqual(tree.rootNode.id, 'root_lats');
  assert.ok(tree.totalNodesExpanded > 0);
  assert.ok(tree.bestPath.length >= 1);
  assert.ok(tree.bestScore >= 0);
});

// ----------------------------------------------------
// 3. BROCA: MCP SERVER TESTS
// ----------------------------------------------------
console.log('\n--- 3. Testing Broca: MCPServer ---');

const mcpServer = new MCPServer({ name: 'Test-Server', version: '1.0.0' });

mcpServer.registerTool(
  'calculate_hash',
  'Calculates SHA-256 hash of an input string',
  z.object({
    text: z.string().describe('String to hash')
  }),
  async ({ text }) => {
    return { hash: `sha256_${text.length}_mock` };
  }
);

await it('should handle initialize handshake', async () => {
  const resp = await mcpServer.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'TestClient', version: '1.0' }
    }
  });

  assert.strictEqual(resp.jsonrpc, '2.0');
  assert.strictEqual(resp.id, 1);
  assert.strictEqual(resp.result.serverInfo.name, 'Test-Server');
});

await it('should handle tools/list', async () => {
  const resp = await mcpServer.handleMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
    params: {}
  });

  assert.strictEqual(resp.id, 2);
  assert.strictEqual(resp.result.tools.length, 1);
  assert.strictEqual(resp.result.tools[0].name, 'calculate_hash');
});

await it('should handle tools/call with valid input', async () => {
  const resp = await mcpServer.handleMessage({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'calculate_hash',
      arguments: { text: 'Hello Organism' }
    }
  });

  assert.strictEqual(resp.id, 3);
  assert.strictEqual(resp.result.isError, false);
  assert.ok(resp.result.content[0].text.includes('sha256_14_mock'));
});

await it('should reject tools/call with invalid input schema', async () => {
  const resp = await mcpServer.handleMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: {
      name: 'calculate_hash',
      arguments: { text: 12345 } // Invalid type: expected string
    }
  });

  assert.strictEqual(resp.id, 4);
  assert.strictEqual(resp.result.isError, true);
  assert.ok(resp.result.content[0].text.includes('validation error'));
});

// ----------------------------------------------------
// 4. BROCA: A2A AGENT CARD TESTS
// ----------------------------------------------------
console.log('\n--- 4. Testing Broca: A2A Agent Card & Task Lifecycle ---');

clearA2ATasks();

await it('should generate standard A2A Agent Card', async () => {
  const card = generateAgentCard({ port: 3847 });
  assert.strictEqual(card.name, 'Thinking Organism');
  assert.strictEqual(card.url, 'http://localhost:3847/a2a');
  assert.ok(card.skills.length >= 3);
  assert.ok(card.skills.some(s => s.id === 'jit-compile'));
});

await it('should handle agent/card RPC request', async () => {
  const resp = await handleA2ARequest({
    jsonrpc: '2.0',
    id: 'req_1',
    method: 'agent/card'
  });
  assert.strictEqual(resp.id, 'req_1');
  assert.strictEqual(resp.result.name, 'Thinking Organism');
});

let a2aTaskId = null;

await it('should accept and execute task via tasks/send', async () => {
  const resp = await handleA2ARequest(
    {
      jsonrpc: '2.0',
      id: 'req_2',
      method: 'tasks/send',
      params: {
        skillId: 'jit-compile',
        input: { taskDescription: 'Extract phone numbers' }
      }
    },
    {
      handlers: {
        'jit-compile': async (input) => {
          return { compiledTool: 'extract_phone_tool', latencyMs: 5 };
        }
      }
    }
  );

  assert.strictEqual(resp.id, 'req_2');
  assert.strictEqual(resp.result.status, 'completed');
  assert.strictEqual(resp.result.result.compiledTool, 'extract_phone_tool');
  a2aTaskId = resp.result.id;
});

await it('should retrieve task status via tasks/get', async () => {
  const resp = await handleA2ARequest({
    jsonrpc: '2.0',
    id: 'req_3',
    method: 'tasks/get',
    params: { id: a2aTaskId }
  });

  assert.strictEqual(resp.id, 'req_3');
  assert.strictEqual(resp.result.status, 'completed');
  assert.strictEqual(resp.result.result.compiledTool, 'extract_phone_tool');
});

await it('should cancel task via tasks/cancel', async () => {
  // First create a running task
  const sendResp = await handleA2ARequest({
    jsonrpc: '2.0',
    id: 'req_4',
    method: 'tasks/send',
    params: { skillId: 'long-task', input: {} }
  });
  const taskIdToCancel = sendResp.result.id;

  const cancelResp = await handleA2ARequest({
    jsonrpc: '2.0',
    id: 'req_5',
    method: 'tasks/cancel',
    params: { id: taskIdToCancel }
  });

  assert.strictEqual(cancelResp.id, 'req_5');
  assert.strictEqual(cancelResp.result.status, 'cancelled');
});

// ----------------------------------------------------
// 5. BROCA: MCP CLIENT <-> SERVER INTEGRATION (STDIO)
// ----------------------------------------------------
console.log('\n--- 5. Testing Broca: MCPClient stdio integration ---');

await it('should connect MCPClient to a child stdio process and communicate', async () => {
  // Create a miniature standalone MCP stdio server script
  const serverScript = `
import { MCPServer } from './kernel/broca/mcp-server.js';
import { z } from 'zod';

const s = new MCPServer({ name: 'Stdio-Test-Server', version: '2.0' });
s.registerTool('ping_pong', 'Responds with pong', z.object({ msg: z.string() }), async ({ msg }) => {
  return { response: 'pong:' + msg };
});

s.start({ type: 'stdio' });
`;

  const fs = await import('node:fs/promises');
  await fs.writeFile('temp-mcp-server.js', serverScript, 'utf8');

  const client = new MCPClient({ name: 'TestStdioClient' });
  const conn = await client.connect({
    type: 'stdio',
    command: 'node',
    args: ['temp-mcp-server.js']
  });

  assert.strictEqual(conn.success, true);
  assert.strictEqual(conn.serverInfo.name, 'Stdio-Test-Server');

  const tools = await client.listTools();
  assert.strictEqual(tools.length, 1);
  assert.strictEqual(tools[0].name, 'ping_pong');

  const callResult = await client.callTool('ping_pong', { msg: 'organism' });
  assert.strictEqual(callResult.isError, false);
  assert.ok(callResult.content[0].text.includes('pong:organism'));

  await client.disconnect();

  // Clean up temp file
  try {
    const fs = await import('fs');
    fs.unlinkSync('temp-mcp-server.js');
  } catch (_) {}
});

console.log('\n============================================================');
console.log(`RESULTS: ${passed} passed, ${failed} failed`);
console.log('============================================================\n');

if (failed > 0) {
  process.exit(1);
}
