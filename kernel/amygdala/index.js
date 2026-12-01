/**
 * Thinking Organism 2.0 — Amygdala: Security, Threat Detection & Boundary Sentinel
 * 
 * Neuroscience Metaphor:
 * The Amygdala constitutes the core of the limbic system's rapid threat evaluation
 * circuitry. It continuously scans afferent sensory inputs for danger, halts hazardous
 * motor initiatives before execution (capability firewall), and tags untrusted external
 * stimuli with negative emotional valence (taint tracking). In AgentOS, the Amygdala
 * acts as an impenetrable immune barrier safeguarding the organism against prompt injection,
 * unauthorized privilege escalation, and data exfiltration.
 * 
 * Research Basis:
 * - Dual-route theory of emotion and fear conditioning (LeDoux, 1996)
 * - Object-Capability Security Architecture (Miller et al., 2003)
 * - Dynamic Information Flow & Taint Tracking (Newsome & Song, 2005)
 * - 2026 Frontier AI Safety & Alignment Guidelines (OWASP LLM Top 10)
 */

import {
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
} from './capabilities.js';

import {
  INJECTION_PATTERNS,
  detectPromptInjection,
  quarantine,
  TaintTracker,
  LeadReviewSchema,
  normalizeSecurityText,
} from './taint.js';

import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('AMYGDALA:CORE');

/**
 * Unified Amygdala Security Controller
 */
export class Amygdala {
  /**
   * @param {Object} [options]
   * @param {string} [options.policy='strict'] - Security enforcement policy ('strict' | 'permissive')
   */
  constructor(options = {}) {
    this.policy = options.policy || 'strict';
    this.taintTracker = new TaintTracker();
    log.info(`Amygdala initialized with [${this.policy.toUpperCase()}] security policy.`);
  }

  // Capability methods
  registerAgent(agentId, options) {
    return registerAgent(agentId, options);
  }

  grantCapabilities(agentId, capabilities) {
    return grantCapabilities(agentId, capabilities);
  }

  revokeCapabilities(agentId, capabilities) {
    return revokeCapabilities(agentId, capabilities);
  }

  checkCapability(agentId, capability) {
    return checkCapability(agentId, capability);
  }

  getAgentCapabilities(agentId) {
    return getAgentCapabilities(agentId);
  }

  auditCode(code, allowedCapabilities) {
    return auditCodeCapabilities(code, allowedCapabilities);
  }

  // Taint & Injection methods
  markTainted(data, source, trustLevel = 0.0, metadata = {}) {
    return this.taintTracker.markTainted(data, source, trustLevel, metadata);
  }

  isTainted(data) {
    return this.taintTracker.isTainted(data);
  }

  getTaintInfo(data) {
    return this.taintTracker.getTaintInfo(data);
  }

  sanitize(data, schema) {
    return this.taintTracker.sanitize(data, schema);
  }

  detectPromptInjection(text) {
    return detectPromptInjection(text);
  }

  quarantine(rawData, schema) {
    return quarantine(rawData, schema);
  }

  /**
   * Comprehensive safety evaluation for an action, agent, code block, or payload.
   * 
   * @param {Object} params
   * @param {string} [params.agentId]
   * @param {string} [params.action]
   * @param {string} [params.code]
   * @param {any} [params.data]
   * @param {string[]} [params.requiredCapabilities]
   * @returns {{ safe: boolean, reason?: string, details: Object }}
   */
  evaluateSafety({ agentId, action = 'execute', code = null, data = null, requiredCapabilities = [] } = {}) {
    log.info(`Evaluating safety for action "${action}" by agent "${agentId || 'anonymous'}"`);
    const details = {
      capabilityChecks: [],
      codeAudit: null,
      taintCheck: null,
      injectionCheck: null,
    };

    // 1. Agent capability checks
    if (agentId && requiredCapabilities.length > 0) {
      for (const cap of requiredCapabilities) {
        const check = checkCapability(agentId, cap);
        details.capabilityChecks.push(check);
        if (!check.allowed) {
          log.warn(`🚨 Amygdala blocked action: Missing capability ${cap} for ${agentId}`);
          return { safe: false, reason: check.reason, details };
        }
      }
    }

    // 2. Code audit if code is present
    if (code) {
      const allowedCaps = agentId ? getAgentCapabilities(agentId) : [CAP_PURE_COMPUTE];
      const audit = auditCodeCapabilities(code, allowedCaps);
      details.codeAudit = audit;
      if (!audit.allowed) {
        log.warn(`🚨 Amygdala blocked code: Violations detected in code audit.`);
        return { safe: false, reason: `Code failed capability audit: ${audit.violations.join('; ')}`, details };
      }
    }

    // 3. Taint and injection check if data is present
    if (data !== null && data !== undefined) {
      const isTainted = this.taintTracker.isTainted(data);
      details.taintCheck = { isTainted, info: this.taintTracker.getTaintInfo(data) };

      if (typeof data === 'string') {
        const injection = detectPromptInjection(data);
        details.injectionCheck = injection;
        if (injection.isSuspicious && this.policy === 'strict') {
          log.warn(`🚨 Amygdala blocked tainted input: Detected injection pattern.`);
          return {
            safe: false,
            reason: `Data failed security scan: prompt injection signatures detected (${injection.matchedPatterns.join(', ')})`,
            details
          };
        }
      }
    }

    return { safe: true, details };
  }
}

// Named re-exports
export {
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

export default Amygdala;
