/**
 * Structured Logger — Every agent speaks through this.
 * Outputs structured, parseable log lines with timestamps,
 * agent identity, and severity levels.
 */

const COLORS = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
};

const LEVEL_CONFIG = {
  debug: { color: COLORS.dim, priority: 0 },
  info: { color: COLORS.cyan, priority: 1 },
  warn: { color: COLORS.yellow, priority: 2 },
  error: { color: COLORS.red, priority: 3 },
  fatal: { color: COLORS.red, priority: 4 },
};

const MIN_LEVEL = process.env.LOG_LEVEL || 'info';
const MIN_PRIORITY = LEVEL_CONFIG[MIN_LEVEL]?.priority ?? 1;

/**
 * Creates a logger scoped to a specific agent.
 * @param {string} agent - Agent name (e.g., 'ORACLE', 'RESEARCHER')
 * @returns {Object} Logger with debug, info, warn, error, fatal methods
 */
export function createLogger(agent) {
  function log(level, message, data = null) {
    const config = LEVEL_CONFIG[level];
    if (!config || config.priority < MIN_PRIORITY) return;

    const timestamp = new Date().toISOString();
    const prefix = `${COLORS.dim}${timestamp}${COLORS.reset} ${config.color}[${level.toUpperCase().padEnd(5)}]${COLORS.reset} ${COLORS.magenta}[${agent}]${COLORS.reset}`;

    if (data !== null && data !== undefined) {
      const dataStr = typeof data === 'object' ? JSON.stringify(data, null, 0) : String(data);
      console.error(`${prefix} ${message} ${COLORS.dim}${dataStr}${COLORS.reset}`);
    } else {
      console.error(`${prefix} ${message}`);
    }
  }

  return {
    debug: (msg, data) => log('debug', msg, data),
    info: (msg, data) => log('info', msg, data),
    warn: (msg, data) => log('warn', msg, data),
    error: (msg, data) => log('error', msg, data),
    fatal: (msg, data) => log('fatal', msg, data),
  };
}

export default createLogger;
