/**
 * State Controller Entry Point — The Nervous System
 * 
 * CLI interface for the State Controller.
 * Unlike other agents, this runs as a persistent process.
 * 
 * Usage:
 *   node src/state-controller/index.js              # Persistent process
 *   node src/state-controller/index.js --once        # Single tick
 *   node src/state-controller/index.js --dry-run     # Log-only
 *   node src/state-controller/index.js --project x   # Different project
 */

import dotenv from 'dotenv';
dotenv.config();

import { runPipeline, stop } from './pipeline.js';
import { stopStatusEndpoint } from './monitor.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('SC');

function parseArgs(argv) {
  const args = argv.slice(2);
  const options = {
    project: 'messmaster',
    dryRun: false,
    once: false,
  };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--project': case '-p':
        options.project = args[++i]; break;
      case '--dry-run': case '--dry':
        options.dryRun = true; break;
      case '--once':
        options.once = true; break;
      case '--help': case '-h':
        printHelp(); process.exit(0);
      default:
        log.warn(`Unknown argument: ${args[i]}`);
    }
  }
  return options;
}

function printHelp() {
  console.log(`
╔══════════════════════════════════════════════════╗
║  THINKING ORGANISM — State Controller            ║
║  The Nervous System v0.1.0                       ║
╚══════════════════════════════════════════════════╝

Usage:
  node src/state-controller/index.js [options]

Options:
  --project, -p <slug>     Project slug (default: messmaster)
  --dry-run, --dry         Log actions without sending
  --once                   Run a single tick and exit
  --help, -h               Show this help

The State Controller is a PERSISTENT PROCESS that:
  1. Schedules COPY_DRAFTED leads into send windows
  2. Executes sends via WhatsApp/Email (or placeholder)
  3. Manages follow-up cadence (Day 0 → Day 2 → Day 6)
  4. Detects replies and triggers human handover
  5. Monitors pipeline health (status at :3847/status)

Channel modes:
  WHATSAPP: Set WHATSAPP_ACCESS_TOKEN + WHATSAPP_PHONE_NUMBER_ID
  EMAIL: Set SMTP_HOST + SMTP_USER + SMTP_PASS
  Without credentials, channels run in PLACEHOLDER mode (log only)
`);
}

function preflight() {
  const required = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'];
  const missing = required.filter(k => !process.env[k]);

  if (missing.length > 0) {
    log.fatal(`Missing: ${missing.join(', ')}`);
    process.exit(1);
  }

  // Channel status
  const wa = process.env.WHATSAPP_ACCESS_TOKEN ? 'LIVE' : 'PLACEHOLDER';
  const email = process.env.SMTP_HOST ? 'LIVE' : 'PLACEHOLDER';
  log.info(`WhatsApp: ${wa} | Email: ${email}`);
  log.info('Pre-flight checks passed ✓');
}

async function main() {
  const options = parseArgs(process.argv);

  console.log(`
  ╔═══════════════════════════════════════╗
  ║   🧠 STATE CONTROLLER — Nervous Sys  ║
  ║   Thinking Organism v0.1.0           ║
  ╚═══════════════════════════════════════╝
  `);

  preflight();

  log.info('Configuration:', {
    project: options.project,
    dryRun: options.dryRun,
    mode: options.once ? 'ONE-SHOT' : 'PERSISTENT',
  });

  try {
    await runPipeline(options.project, options);

    if (options.once) {
      process.exit(0);
    }
  } catch (err) {
    log.fatal('State Controller terminated', err.message);
    process.exit(1);
  }
}

function shutdown() {
  log.warn('Shutdown signal received');
  stop();
  stopStatusEndpoint();
  setTimeout(() => process.exit(0), 2000);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('unhandledRejection', (r) => {
  log.fatal('Unhandled rejection', r?.message || r);
  shutdown();
});

main();
