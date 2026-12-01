/**
 * Morphic Capability-Based Execution Firewall
 * 
 * Directly addresses Risk #2 (Critical) from the 2026 Agent Security research:
 * "Excessive permissions: An agent can delete files, leak credentials, or modify production systems."
 */

import { createLogger } from '../shared/logger.js';

const log = createLogger('SECURITY:CAPABILITIES');

export const CAPABILITIES = {
  PURE_COMPUTE: 'CAP_PURE_COMPUTE',   // Math, string parsing, regex. No FS, no NET, no PROC.
  FS_TEMP: 'CAP_FS_TEMP',             // Scoped access only to temp sandbox directory.
  NET_FETCH: 'CAP_NET_FETCH',         // Network requests (HTTP/HTTPS only).
};

// Forbidden operations by default in synthesized tools
const FORBIDDEN_TOKENS = [
  { token: 'child_process', desc: 'Arbitrary process execution' },
  { token: 'exec(', desc: 'Shell command execution' },
  { token: 'spawn(', desc: 'Subprocess spawning' },
  { token: 'eval(', desc: 'Dynamic code execution' },
  { token: 'Function(', desc: 'Dynamic function constructor' },
  { token: 'process.env', desc: 'Environment variable credential harvesting' },
  { token: 'process.exit', desc: 'Host process termination' },
  { token: '__proto__', desc: 'Prototype pollution attempt' },
  { token: 'fs.rmSync', desc: 'Destructive filesystem deletion' },
  { token: 'fs.unlink', desc: 'File deletion' },
];

/**
 * Audits code against a declared capability set.
 * 
 * @param {string} code 
 * @param {string[]} [allowedCapabilities=[CAPABILITIES.PURE_COMPUTE]]
 * @returns {{ allowed: boolean, violations: string[] }}
 */
export function auditCodeCapabilities(code, allowedCapabilities = [CAPABILITIES.PURE_COMPUTE]) {
  const violations = [];

  for (const { token, desc } of FORBIDDEN_TOKENS) {
    if (code.includes(token)) {
      // If capability isn't granted, record violation
      violations.push(`${desc} (token: "${token}") is not permitted.`);
    }
  }

  // Network check
  if (!allowedCapabilities.includes(CAPABILITIES.NET_FETCH)) {
    if (code.includes('fetch(') || code.includes('http.') || code.includes('https.') || code.includes('axios')) {
      violations.push('Network access is prohibited under current capability profile.');
    }
  }

  // Filesystem check
  if (!allowedCapabilities.includes(CAPABILITIES.FS_TEMP)) {
    if (code.includes('fs.') || code.includes('require("fs")') || code.includes("import 'fs'")) {
      violations.push('Direct filesystem access is prohibited under CAP_PURE_COMPUTE.');
    }
  }

  const allowed = violations.length === 0;
  if (!allowed) {
    log.warn(`🚨 Capability Firewall blocked code execution! Violations:`, violations);
  }

  return { allowed, violations };
}
