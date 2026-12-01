/**
 * Thinking Organism 2.0 — Amygdala: Enhanced Capability Firewall
 * 
 * Neuroscience Metaphor:
 * The Amygdala functions as the brain's sentinel for survival-critical boundary
 * enforcement and threat assessment. In the biological brain, the amygdala rapidly
 * triggers defensive responses and suppresses motor output before catastrophic damage
 * occurs. In the AgentOS kernel, this module enforces strict, fine-grained capability
 * boundaries, preventing unauthorized filesystem access, network egress, process
 * spawning, and database mutations.
 * 
 * Research Basis:
 * - Principle of Least Privilege (PoLP) & Saltzer-Schroeder Protection Mechanisms (1975)
 * - Object-Capability Security Architecture (Miller et al., 2003; Dennis & Van Horn, 1966)
 * - OWASP Top 10 for Large Language Models (2026: LLM02 Excessive Agency & Insecure Output)
 * - Dynamic Capability Attenuation in Multi-Agent Hierarchies
 */

import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('AMYGDALA:CAPABILITIES');

/**
 * Standard AgentOS Capability Definitions.
 * Every action requires one or more explicitly granted capabilities.
 */
export const CAPABILITIES = {
  PURE_COMPUTE: 'CAP_PURE_COMPUTE',     // Pure math, string manipulation, regex. No FS, no NET, no PROC.
  FS_READ: 'CAP_FS_READ',               // Scoped read-only access to host filesystem.
  FS_WRITE: 'CAP_FS_WRITE',             // Scoped write access to host filesystem.
  FS_TEMP: 'CAP_FS_TEMP',               // Scoped access only to temp/sandbox working directory.
  NET_FETCH: 'CAP_NET_FETCH',           // Outbound HTTP/HTTPS client requests.
  NET_LISTEN: 'CAP_NET_LISTEN',         // Inbound socket listening and server binding.
  PROCESS_SPAWN: 'CAP_PROCESS_SPAWN',   // Subprocess execution (child_process, exec, spawn).
  DB_READ: 'CAP_DB_READ',               // Read-only database queries (SELECT).
  DB_WRITE: 'CAP_DB_WRITE',             // Mutating database queries (INSERT, UPDATE, DELETE).
};

// Shorthand named exports for direct importing
export const CAP_PURE_COMPUTE = CAPABILITIES.PURE_COMPUTE;
export const CAP_FS_READ = CAPABILITIES.FS_READ;
export const CAP_FS_WRITE = CAPABILITIES.FS_WRITE;
export const CAP_FS_TEMP = CAPABILITIES.FS_TEMP;
export const CAP_NET_FETCH = CAPABILITIES.NET_FETCH;
export const CAP_NET_LISTEN = CAPABILITIES.NET_LISTEN;
export const CAP_PROCESS_SPAWN = CAPABILITIES.PROCESS_SPAWN;
export const CAP_DB_READ = CAPABILITIES.DB_READ;
export const CAP_DB_WRITE = CAPABILITIES.DB_WRITE;

/**
 * Operations strictly audited or forbidden by default in dynamically synthesized tools.
 */
export const FORBIDDEN_TOKENS = [
  { token: 'child_process', desc: 'Arbitrary process execution', requiredCap: CAP_PROCESS_SPAWN },
  { token: 'exec(', desc: 'Shell command execution', requiredCap: CAP_PROCESS_SPAWN },
  { token: 'spawn(', desc: 'Subprocess spawning', requiredCap: CAP_PROCESS_SPAWN },
  { token: 'eval(', desc: 'Dynamic code execution (strictly forbidden)', requiredCap: null },
  { token: 'Function(', desc: 'Dynamic function constructor (strictly forbidden)', requiredCap: null },
  { token: 'process.env', desc: 'Environment variable credential harvesting', requiredCap: null },
  { token: 'process.exit', desc: 'Host process termination', requiredCap: null },
  { token: '__proto__', desc: 'Prototype pollution attempt', requiredCap: null },
  { token: 'fs.rmSync', desc: 'Destructive filesystem deletion', requiredCap: CAP_FS_WRITE },
  { token: 'fs.unlink', desc: 'File deletion', requiredCap: CAP_FS_WRITE },
  { token: 'constructor.constructor', desc: 'Sandbox breakout via constructor', requiredCap: null },
  { token: 'process.kill', desc: 'Process signal kill attack', requiredCap: null },
];

/**
 * In-memory capability registry tracking per-agent capability sets,
 * parent-child hierarchy, and revocation histories.
 * 
 * Map<agentId, {
 *   agentId: string,
 *   parentId: string|null,
 *   capabilities: Set<string>,
 *   revoked: Set<string>,
 *   createdAt: string,
 *   updatedAt: string
 * }>
 */
const agentRegistry = new Map();

/**
 * Register or initialize an agent in the capability firewall.
 * Supports capability inheritance: if parentId is supplied, child inherits
 * parent's capabilities minus any explicitly revoked or restricted.
 * 
 * Attenuation Rule: A child agent CANNOT acquire capabilities that its parent lacks.
 * 
 * @param {string} agentId - Unique agent identifier
 * @param {Object} [options]
 * @param {string|null} [options.parentId=null] - Parent agent ID for capability inheritance
 * @param {string[]} [options.capabilities] - Specific capabilities requested (must be subset of parent's)
 * @returns {{ agentId: string, parentId: string|null, capabilities: string[] }}
 */
export function registerAgent(agentId, { parentId = null, capabilities = null } = {}) {
  if (!agentId || typeof agentId !== 'string') {
    throw new Error('agentId must be a non-empty string');
  }

  let finalCaps = new Set();

  if (parentId) {
    const parentRecord = agentRegistry.get(parentId);
    if (!parentRecord) {
      log.warn(`Parent agent "${parentId}" not found in registry. Granting minimal PURE_COMPUTE to child "${agentId}".`);
      finalCaps.add(CAP_PURE_COMPUTE);
    } else {
      // Inherit parent capabilities
      if (Array.isArray(capabilities)) {
        // Attenuate: only grant requested caps that parent actually possesses
        for (const cap of capabilities) {
          if (parentRecord.capabilities.has(cap)) {
            finalCaps.add(cap);
          } else {
            log.warn(`Attenuating capability "${cap}" for child "${agentId}": parent "${parentId}" does not possess it.`);
          }
        }
      } else {
        // Inherit full parent capability set
        finalCaps = new Set(parentRecord.capabilities);
      }
    }
  } else {
    // Root or standalone agent
    if (Array.isArray(capabilities) && capabilities.length > 0) {
      finalCaps = new Set(capabilities);
    } else {
      finalCaps.add(CAP_PURE_COMPUTE);
    }
  }

  const record = {
    agentId,
    parentId,
    capabilities: finalCaps,
    revoked: new Set(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  agentRegistry.set(agentId, record);
  log.info(`Registered agent "${agentId}" (parent: ${parentId || 'none'}) with capabilities: [${Array.from(finalCaps).join(', ')}]`);

  return {
    agentId,
    parentId,
    capabilities: Array.from(finalCaps),
  };
}

/**
 * Grants specific capabilities to an agent.
 * Respects hierarchical attenuation if agent has a parent.
 * 
 * @param {string} agentId 
 * @param {string[]} capabilities 
 * @returns {{ agentId: string, capabilities: string[], granted: string[] }}
 */
export function grantCapabilities(agentId, capabilities = []) {
  if (!agentId) throw new Error('agentId is required');
  let record = agentRegistry.get(agentId);

  if (!record) {
    registerAgent(agentId, { capabilities });
    record = agentRegistry.get(agentId);
    return {
      agentId,
      capabilities: Array.from(record.capabilities),
      granted: Array.from(record.capabilities),
    };
  }

  const granted = [];
  const parentRecord = record.parentId ? agentRegistry.get(record.parentId) : null;

  for (const cap of capabilities) {
    // Enforce parent boundary if parent exists
    if (parentRecord && !parentRecord.capabilities.has(cap)) {
      log.warn(`Refusing to grant "${cap}" to agent "${agentId}": exceeds parent authority.`);
      continue;
    }

    if (!record.capabilities.has(cap)) {
      record.capabilities.add(cap);
      record.revoked.delete(cap);
      granted.push(cap);
    }
  }

  record.updatedAt = new Date().toISOString();
  log.info(`Granted [${granted.join(', ')}] to agent "${agentId}". Total active: ${record.capabilities.size}`);

  return {
    agentId,
    capabilities: Array.from(record.capabilities),
    granted,
  };
}

/**
 * Revokes capabilities from an agent.
 * Cascades revocation down to all descendant agents in the hierarchy.
 * 
 * @param {string} agentId 
 * @param {string[]} capabilities 
 * @returns {{ agentId: string, revoked: string[], remaining: string[] }}
 */
export function revokeCapabilities(agentId, capabilities = []) {
  if (!agentId) throw new Error('agentId is required');
  const record = agentRegistry.get(agentId);

  if (!record) {
    log.warn(`Cannot revoke from unregistered agent "${agentId}".`);
    return { agentId, revoked: [], remaining: [] };
  }

  const revoked = [];
  for (const cap of capabilities) {
    if (record.capabilities.has(cap)) {
      record.capabilities.delete(cap);
      record.revoked.add(cap);
      revoked.push(cap);
    }
  }

  record.updatedAt = new Date().toISOString();
  log.warn(`Revoked [${revoked.join(', ')}] from agent "${agentId}".`);

  // Cascade revocation to any children
  for (const [childId, childRecord] of agentRegistry.entries()) {
    if (childRecord.parentId === agentId) {
      revokeCapabilities(childId, revoked);
    }
  }

  return {
    agentId,
    revoked,
    remaining: Array.from(record.capabilities),
  };
}

/**
 * Check if a specific agent holds a required capability.
 * 
 * @param {string} agentId 
 * @param {string} capability 
 * @returns {{ allowed: boolean, reason?: string, agentId: string, capability: string }}
 */
export function checkCapability(agentId, capability) {
  const record = agentRegistry.get(agentId);

  if (!record) {
    log.warn(`Capability check denied: Agent "${agentId}" is not registered.`);
    return {
      allowed: false,
      reason: `Agent "${agentId}" is not registered in the capability firewall.`,
      agentId,
      capability,
    };
  }

  const hasCap = record.capabilities.has(capability);
  if (!hasCap) {
    const reason = `Agent "${agentId}" lacks required capability: ${capability}. Granted: [${Array.from(record.capabilities).join(', ')}]`;
    log.warn(`🚨 Capability check failed: ${reason}`);
    return {
      allowed: false,
      reason,
      agentId,
      capability,
    };
  }

  return {
    allowed: true,
    agentId,
    capability,
  };
}

/**
 * Get all active capabilities for an agent.
 * 
 * @param {string} agentId 
 * @returns {string[]}
 */
export function getAgentCapabilities(agentId) {
  const record = agentRegistry.get(agentId);
  return record ? Array.from(record.capabilities) : [];
}

/**
 * Reset all agent capabilities in memory (primarily for testing and clean reboots).
 */
export function resetCapabilities() {
  agentRegistry.clear();
  log.info('Amygdala capability registry reset.');
}

/**
 * Audits code against a declared capability set.
 * Checks both invariant forbidden tokens (eval, prototype pollution, etc.)
 * and capability-specific tokens (fs, network, process spawning).
 * 
 * @param {string} code - Source code to audit
 * @param {string[]} [allowedCapabilities=[CAPABILITIES.PURE_COMPUTE]] - Capabilities granted to the execution context
 * @returns {{ allowed: boolean, violations: string[] }}
 */
export function auditCodeCapabilities(code, allowedCapabilities = [CAPABILITIES.PURE_COMPUTE]) {
  if (typeof code !== 'string') {
    return { allowed: false, violations: ['Code provided for capability audit is not a string.'] };
  }

  const violations = [];
  const capSet = new Set(allowedCapabilities);

  // 1. Audit against forbidden tokens and required capabilities
  for (const { token, desc, requiredCap } of FORBIDDEN_TOKENS) {
    if (code.includes(token)) {
      if (!requiredCap) {
        // Invariant violation: strictly barred regardless of capabilities
        violations.push(`${desc} (token: "${token}") is strictly barred.`);
      } else if (!capSet.has(requiredCap)) {
        violations.push(`${desc} (token: "${token}") requires ${requiredCap}, which is not granted.`);
      }
    }
  }

  // 2. Network egress check
  if (!capSet.has(CAP_NET_FETCH)) {
    if (
      code.includes('fetch(') ||
      code.includes('http.') ||
      code.includes('https.') ||
      code.includes('axios') ||
      code.includes('net.connect') ||
      code.includes('tls.connect')
    ) {
      violations.push(`Outbound network access is prohibited without ${CAP_NET_FETCH}.`);
    }
  }

  // 3. Network ingress check
  if (!capSet.has(CAP_NET_LISTEN)) {
    if (
      code.includes('listen(') ||
      code.includes('createServer') ||
      code.includes('WebSocketServer')
    ) {
      violations.push(`Network server binding is prohibited without ${CAP_NET_LISTEN}.`);
    }
  }

  // 4. Filesystem write check
  if (!capSet.has(CAP_FS_WRITE) && !capSet.has(CAP_FS_TEMP)) {
    if (
      code.includes('writeFile') ||
      code.includes('writeFileSync') ||
      code.includes('appendFile') ||
      code.includes('mkdir') ||
      code.includes('createWriteStream')
    ) {
      violations.push(`Filesystem write operations prohibited without ${CAP_FS_WRITE} or ${CAP_FS_TEMP}.`);
    }
  }

  // 5. Filesystem read check
  if (!capSet.has(CAP_FS_READ) && !capSet.has(CAP_FS_WRITE) && !capSet.has(CAP_FS_TEMP)) {
    if (
      code.includes('readFile') ||
      code.includes('readFileSync') ||
      code.includes('createReadStream') ||
      code.includes('fs.') ||
      code.includes('require("fs")') ||
      code.includes("from 'fs'") ||
      code.includes("import 'fs'")
    ) {
      violations.push(`Filesystem read access is prohibited under pure compute without ${CAP_FS_READ}.`);
    }
  }

  // 6. Database mutation check
  if (!capSet.has(CAP_DB_WRITE)) {
    const mutatingSql = /\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE|TRUNCATE)\b/i;
    if (mutatingSql.test(code)) {
      violations.push(`Database mutating SQL operations are prohibited without ${CAP_DB_WRITE}.`);
    }
  }

  const allowed = violations.length === 0;
  if (!allowed) {
    log.warn(`🚨 Capability Firewall blocked code execution! Violations:`, violations);
  }

  return { allowed, violations };
}
