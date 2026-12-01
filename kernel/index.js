/**
 * Thinking Organism 2.0 — AgentOS Kernel
 * 
 * Bio-inspired Agent Operating System with 8 brain modules.
 * The world's first self-compiling, self-healing, formally-verified autonomous agent kernel.
 * 
 * Neuroscience Metaphor:
 * The human brain is a self-organizing, fault-tolerant, multi-layered computational system.
 * The AgentOS kernel mirrors this biological division of cognitive labor:
 * 1. Cortex: Executive prefrontal planning, MCTS/LATS search, and causal world modeling.
 * 2. Cerebellum: Procedural motor coordination, JIT tool compilation, self-healing, and verification.
 * 3. Hippocampus: 4-tier biological memory (working, episodic, semantic knowledge graph, procedural).
 * 4. Amygdala: Rapid threat detection, dynamic taint tracking, and fine-grained capability firewall.
 * 5. Thalamus: Dynamic model routing, priority scheduling, and attentional bandwidth gating.
 * 6. Basal Ganglia: Durable execution, habit automation, and crash-resilient checkpointing.
 * 7. Broca's Area: Inter-agent language production, Model Context Protocol (MCP), and A2A negotiation.
 * 8. Retina: Peripheral sensory transduction, web parsing, entity extraction, and log observation.
 */

// 1. Amygdala (Security & Threat Detection)
import {
  Amygdala,
  CAPABILITIES,
  CAP_PURE_COMPUTE,
  CAP_FS_READ,
  CAP_FS_WRITE,
  CAP_FS_TEMP,
  CAP_NET_FETCH,
  CAP_NET_LISTEN,
  CAP_PROCESS_SPAWN,
  CAP_DB_READ,
  CAP_DB_WRITE,
  FORBIDDEN_TOKENS,
  registerAgent,
  grantCapabilities,
  revokeCapabilities,
  checkCapability,
  getAgentCapabilities,
  resetCapabilities,
  auditCodeCapabilities,
  INJECTION_PATTERNS,
  detectPromptInjection,
  quarantine,
  TaintTracker,
  LeadReviewSchema,
  normalizeSecurityText,
} from './amygdala/index.js';

// 2. Thalamus (Routing & Scheduling)
import {
  Thalamus,
  ModelRouter,
  TaskScheduler,
  MODEL_CATALOG,
} from './thalamus/index.js';

// 3. Basal Ganglia (Durable Execution)
import {
  BasalGanglia,
  DurableExecutor,
} from './basal-ganglia/index.js';

// 4. Retina (Observation & Parsing)
import {
  Retina,
  Observer,
  WebObservationSchema,
  TerminalObservationSchema,
  EntityExtractionSchema,
  ContentClassificationSchema,
} from './retina/index.js';

// 5. Cortex (Planning & World Model)
import {
  createCortex,
  Planner,
  WorldModel,
  SubgoalSchema,
  PlanSchema,
  PlanEvaluationSchema,
  TransitionRuleSchema,
} from './cortex/index.js';

// 6. Cerebellum (JIT Compilation & Self-Healing)
import {
  Cerebellum,
  compileTool,
  compileAndRegister,
  healTool,
  redTeamVerifyTool,
  formalVerify,
  executeInSandbox,
  hasTool,
  executeTool,
} from './cerebellum/index.js';

// 7. Hippocampus (Tiered Biological Memory)
import {
  Hippocampus,
  createHippocampus,
  WorkingMemory,
  EpisodicMemory,
  SemanticMemory,
  ProceduralMemory,
} from './hippocampus/index.js';

// 8. Broca's Area (Communication Protocols)
import {
  MCPClient,
  MCPServer,
  generateAgentCard,
  handleA2ARequest,
  listA2ATasks,
  clearA2ATasks,
  AgentCardSchema,
} from './broca/index.js';

// 9. Mathematics Engine & Formal Solvers
import * as MathSubstrate from './math/index.js';

// 10. Self-Evolution Engine (Gödel Machine, STOP, Bayesian Bandits, Absolute Zero)
import { Evolution, createEvolution } from './evolution/index.js';

import { createLogger } from '../src/shared/logger.js';
import { getDb } from '../src/shared/db.js';

const log = createLogger('KERNEL:MAIN');

/**
 * Organism Class
 * Represents a running, unified bio-inspired autonomous agent instance with access
 * to all 8 specialized brain modules.
 */
export class Organism {
  /**
   * @param {Object} [config={}]
   * @param {string} [config.name='ThinkingOrganism'] - Name of the autonomous organism
   * @param {Object} [config.llmConfig] - LLM provider and model catalog overrides
   * @param {Object} [config.dbConfig] - Database configurations
   * @param {string} [config.securityPolicy='strict'] - Security enforcement policy ('strict' | 'permissive')
   * @param {string} [config.logLevel='info'] - Logging verbosity
   * @param {Object} [config.cortexConfig] - Cortex planner and world model configuration
   * @param {Object} [config.memoryConfig] - Hippocampus tiered memory configuration
   * @param {number} [config.maxConcurrent=5] - Maximum parallel tasks in Thalamus scheduler
   */
  constructor(config = {}) {
    this.name = config.name || 'ThinkingOrganism';
    this.config = config;

    log.info(`Awakening Organism "${this.name}" [Kernel 2.0]`);

    // 1. Amygdala: Security, capabilities, taint detection
    this.amygdala = new Amygdala({ policy: config.securityPolicy || 'strict' });

    // 2. Thalamus: Model routing and priority task scheduling
    this.thalamus = new Thalamus({
      maxConcurrent: config.maxConcurrent || 5,
      modelCatalog: config.llmConfig?.catalog,
      defaultProvider: config.llmConfig?.defaultProvider || 'google',
    });

    // 3. Basal Ganglia: Durable execution and checkpoint engine
    this.basalGanglia = new BasalGanglia(config.dbConfig || {});

    // 4. Retina: Multimodal sensory transduction and observation
    this.retina = new Retina({
      userAgent: `${this.name}/2.0 (AgentOS)`,
      requestTimeoutMs: config.requestTimeoutMs || 15000,
    });

    // 5. Cortex: Forward simulation and executive planning
    this.cortex = createCortex(config.cortexConfig || {});

    // 6. Cerebellum: Motor compilation, sandbox, verification, and healing
    this.cerebellum = Cerebellum;

    // 7. Hippocampus: 4-tier biological memory architecture
    this.hippocampus = createHippocampus(config.memoryConfig || {});

    // 8. Broca's Area: Inter-agent language and MCP networking
    this.broca = {
      mcpServer: new MCPServer(),
      mcpClient: new MCPClient(),
      generateAgentCard: (overrides) => generateAgentCard({
        agentId: this.name.toLowerCase(),
        name: this.name,
        capabilities: this.amygdala.getAgentCapabilities(this.name) || [CAP_PURE_COMPUTE],
        ...overrides,
      }),
      handleA2ARequest,
      listA2ATasks,
      clearA2ATasks,
    };

    // 9. Mathematical Substrate (Bandits, POMDP, Hoare Invariants)
    this.math = MathSubstrate;

    // 10. Self-Evolution Engine
    this.evolution = createEvolution(config.evolutionConfig || {});

    // Register root organism in capability firewall
    this.amygdala.registerAgent(this.name, {
      capabilities: [
        CAP_PURE_COMPUTE,
        CAP_FS_READ,
        CAP_FS_WRITE,
        CAP_FS_TEMP,
        CAP_NET_FETCH,
        CAP_DB_READ,
        CAP_DB_WRITE,
      ],
    });

    log.info(`Organism "${this.name}" fully integrated with all 8 brain modules.`);
  }

  /**
   * Initialize persistent database connections and schemas across modules.
   * 
   * @returns {Promise<{ success: boolean, initialized: boolean }>}
   */
  async initialize() {
    log.info(`Initializing persistent substrates for "${this.name}"...`);
    try {
      await Promise.all([
        this.basalGanglia.executor.initDb(),
        this.hippocampus.initialize(),
      ]);
      log.info(`Organism "${this.name}" substrate initialized successfully.`);
      return { success: true, initialized: true };
    } catch (err) {
      log.error(`Organism initialization error: ${err.message}`);
      return { success: false, initialized: false, error: err.message };
    }
  }

  // High-Level Cognitive Facade APIs

  /**
   * Observe an external stimulus (URL, file, terminal output, or text) and mark taint.
   * 
   * @param {string} target - URL, file path, or raw output
   * @param {'web'|'file'|'terminal'|'auto'} [type='auto']
   * @returns {Promise<Object>} Structured observation result
   */
  async observe(target, type = 'auto') {
    let observation = null;
    let detectedType = type;

    if (detectedType === 'auto') {
      if (typeof target === 'string' && /^https?:\/\//i.test(target)) {
        detectedType = 'web';
      } else if (typeof target === 'string' && (target.includes('/') || target.includes('.')) && !target.includes('\n')) {
        detectedType = 'file';
      } else {
        detectedType = 'terminal';
      }
    }

    if (detectedType === 'web') {
      observation = await this.retina.observeWebPage(target);
      this.amygdala.markTainted(observation, target, 0.2, { type: 'web_observation' });
    } else if (detectedType === 'file') {
      observation = await this.retina.observeFile(target);
      this.amygdala.markTainted(observation, target, 0.7, { type: 'file_observation' });
    } else {
      observation = this.retina.observeTerminalOutput(target);
      this.amygdala.markTainted(observation, 'terminal_stdout', 0.5, { type: 'terminal_observation' });
    }

    return observation;
  }

  /**
   * Route and execute a cognitive task through the Thalamus.
   * Pre-screens prompt and security with the Amygdala.
   * 
   * @param {string|Object} task 
   * @param {Object} [options] 
   * @returns {Promise<Object>}
   */
  async route(task, options = {}) {
    // Amygdala safety verification before routing
    const safety = this.amygdala.evaluateSafety({
      agentId: this.name,
      action: 'route_task',
      data: typeof task === 'string' ? task : task.prompt,
    });

    if (!safety.safe) {
      log.warn(`Organism route halted by Amygdala: ${safety.reason}`);
      return {
        success: false,
        blocked: true,
        reason: safety.reason,
        latencyMs: 1,
        cost: 0,
        result: null,
      };
    }

    return await this.thalamus.route(task, options);
  }

  /**
   * Schedule an asynchronous task with priority and optional deadline.
   * 
   * @param {string|Object|Function} task 
   * @param {number} [priority=5] 
   * @param {Date|number|null} [deadline=null] 
   * @returns {string} taskId
   */
  schedule(task, priority = 5, deadline = null) {
    return this.thalamus.enqueue(task, priority, deadline);
  }

  /**
   * Execute a durable, checkpointed workflow via the Basal Ganglia.
   * 
   * @param {string} workflowId 
   * @param {Array<Function|Object>} steps 
   * @param {Object} [initialContext={}] 
   * @returns {Promise<Object>}
   */
  async executeWorkflow(workflowId, steps, initialContext = {}) {
    return await this.basalGanglia.startWorkflow(workflowId, steps, initialContext);
  }

  /**
   * Formulate an executive plan to reach a goal via the Cortex Planner.
   * 
   * @param {string} goal 
   * @param {Object} [options] 
   * @returns {Promise<Object>}
   */
  async plan(goal, options = {}) {
    return await this.cortex.planner.plan(goal, options);
  }

  /**
   * Store an experience across working, episodic, and semantic memory in Hippocampus.
   * 
   * @param {Object} experience 
   * @returns {Promise<Object>}
   */
  async remember(experience) {
    return await this.hippocampus.remember({
      agentId: this.name,
      ...experience,
    });
  }

  /**
   * Unified recall of past memories, semantic knowledge, and compiled tools.
   * 
   * @param {string} query 
   * @param {Object} [options] 
   * @returns {Promise<Object>}
   */
  async recall(query, options = {}) {
    return await this.hippocampus.recall(query, {
      agentId: this.name,
      ...options,
    });
  }

  /**
   * JIT-compile a task into a zero-token native tool via Cerebellum.
   * 
   * @param {Object} spec 
   * @returns {Promise<Object>}
   */
  async compileTool(spec) {
    return await this.cerebellum.compileAndRegister(spec);
  }

  /**
   * Autonomously heal a malfunctioning tool via Cerebellum Mutation.
   * 
   * @param {string} toolName 
   * @param {string} error 
   * @returns {Promise<Object>}
   */
  async healTool(toolName, error) {
    return await this.cerebellum.healTool(toolName, error);
  }

  /**
   * Cleanly shut down active timers, scheduler loops, and persistent pools.
   */
  async shutdown() {
    log.info(`Shutting down Organism "${this.name}"...`);
    // Clear scheduled queue
    if (this.thalamus?.scheduler) {
      for (const t of this.thalamus.scheduler.queue) {
        this.thalamus.scheduler.cancel(t.taskId);
      }
    }
    // Close local db connection if open
    try {
      const db = await getDb();
      if (db && typeof db.close === 'function') {
        await db.close();
      }
    } catch (_) {}
    log.info(`Organism "${this.name}" entered quiescent state.`);
  }
}

/**
 * Factory function to instantiate and initialize a Thinking Organism.
 * 
 * @param {Object} [config={}] - Organism configuration parameters
 * @returns {Organism} Configured Organism instance
 */
export function createOrganism(config = {}) {
  return new Organism(config);
}

// Module bundle exports
export const amygdala = {
  Amygdala,
  CAPABILITIES,
  CAP_PURE_COMPUTE,
  CAP_FS_READ,
  CAP_FS_WRITE,
  CAP_FS_TEMP,
  CAP_NET_FETCH,
  CAP_NET_LISTEN,
  CAP_PROCESS_SPAWN,
  CAP_DB_READ,
  CAP_DB_WRITE,
  FORBIDDEN_TOKENS,
  registerAgent,
  grantCapabilities,
  revokeCapabilities,
  checkCapability,
  getAgentCapabilities,
  resetCapabilities,
  auditCodeCapabilities,
  INJECTION_PATTERNS,
  detectPromptInjection,
  quarantine,
  TaintTracker,
  LeadReviewSchema,
  normalizeSecurityText,
};

export const thalamus = {
  Thalamus,
  ModelRouter,
  TaskScheduler,
  MODEL_CATALOG,
};

export const basalGanglia = {
  BasalGanglia,
  DurableExecutor,
};

export const retina = {
  Retina,
  Observer,
  WebObservationSchema,
  TerminalObservationSchema,
  EntityExtractionSchema,
  ContentClassificationSchema,
};

export const cortex = {
  createCortex,
  Planner,
  WorldModel,
  SubgoalSchema,
  PlanSchema,
  PlanEvaluationSchema,
  TransitionRuleSchema,
};

export const cerebellum = Cerebellum;

export const hippocampus = {
  Hippocampus,
  createHippocampus,
  WorkingMemory,
  EpisodicMemory,
  SemanticMemory,
  ProceduralMemory,
};

export const broca = {
  MCPClient,
  MCPServer,
  generateAgentCard,
  handleA2ARequest,
  listA2ATasks,
  clearA2ATasks,
  AgentCardSchema,
};

// Top-level Named Exports
export {
  // Amygdala
  Amygdala,
  CAPABILITIES,
  CAP_PURE_COMPUTE,
  CAP_FS_READ,
  CAP_FS_WRITE,
  CAP_FS_TEMP,
  CAP_NET_FETCH,
  CAP_NET_LISTEN,
  CAP_PROCESS_SPAWN,
  CAP_DB_READ,
  CAP_DB_WRITE,
  FORBIDDEN_TOKENS,
  registerAgent,
  grantCapabilities,
  revokeCapabilities,
  checkCapability,
  getAgentCapabilities,
  resetCapabilities,
  auditCodeCapabilities,
  INJECTION_PATTERNS,
  detectPromptInjection,
  quarantine,
  TaintTracker,
  LeadReviewSchema,
  normalizeSecurityText,

  // Thalamus
  Thalamus,
  ModelRouter,
  TaskScheduler,
  MODEL_CATALOG,

  // Basal Ganglia
  BasalGanglia,
  DurableExecutor,

  // Retina
  Retina,
  Observer,
  WebObservationSchema,
  TerminalObservationSchema,
  EntityExtractionSchema,
  ContentClassificationSchema,

  // Cortex
  createCortex,
  Planner,
  WorldModel,
  SubgoalSchema,
  PlanSchema,
  PlanEvaluationSchema,
  TransitionRuleSchema,

  // Cerebellum
  Cerebellum,
  compileTool,
  compileAndRegister,
  healTool,
  redTeamVerifyTool,
  formalVerify,
  executeInSandbox,
  hasTool,
  executeTool,

  // Hippocampus
  Hippocampus,
  createHippocampus,
  WorkingMemory,
  EpisodicMemory,
  SemanticMemory,
  ProceduralMemory,

  // Broca
  MCPClient,
  MCPServer,
  generateAgentCard,
  handleA2ARequest,
  listA2ATasks,
  clearA2ATasks,
  AgentCardSchema,

  // Mathematics Engine & Formal Solvers
  MathSubstrate,

  // Self-Evolution Engine
  Evolution,
  createEvolution,
};

export default {
  Organism,
  createOrganism,
  amygdala,
  thalamus,
  basalGanglia,
  retina,
  cortex,
  cerebellum,
  hippocampus,
  broca,
  math: MathSubstrate,
  evolution: Evolution,
};
