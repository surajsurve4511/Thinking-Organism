/**
 * Sniper Entry Point — The Copywriter
 * 
 * CLI interface for running the Sniper message drafting pipeline.
 * 
 * Usage:
 *   node src/sniper/index.js                     # Draft all pending
 *   node src/sniper/index.js --dry-run            # Simulate without DB writes
 *   node src/sniper/index.js --project myslug     # Specify project
 *   node src/sniper/index.js --batch-size 3       # Custom batch size
 */

import dotenv from 'dotenv';
dotenv.config();

import { runPipeline } from './pipeline.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('SNIPER');

function parseArgs(argv) {
  const args = argv.slice(2);
  const options = {
    project: 'messmaster',
    dryRun: false,
    batchSize: null,
    maxBatches: null,
  };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--project': case '-p':
        options.project = args[++i]; break;
      case '--dry-run': case '--dry':
        options.dryRun = true; break;
      case '--batch-size':
        options.batchSize = parseInt(args[++i], 10); break;
      case '--max-batches':
        options.maxBatches = parseInt(args[++i], 10); break;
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
║  THINKING ORGANISM — The Sniper                 ║
║  Message Architect v0.1.0                        ║
╚══════════════════════════════════════════════════╝

Usage:
  node src/sniper/index.js [options]

Options:
  --project, -p <slug>     Project slug (default: messmaster)
  --dry-run, --dry         Simulate without database writes
  --batch-size <n>         Leads per batch (default: 3)
  --max-batches <n>        Max batches to process (default: 30)
  --help, -h               Show this help

The Sniper processes ATTACK_PLAN_READY leads:
  1. Reads the Attack Plan from the Strategist
  2. Drafts 3 touchpoint messages (channel-aware)
  3. Runs 5-check quality gate on each draft
  4. Redrafts failures (max 2 attempts) or escalates
  5. Stores in lead_messages, transitions to COPY_DRAFTED

Messages are drafted to survive the 3-second deletion test.
A flawed message is never sent — the Sniper escalates instead.

Requires: GOOGLE_GEMINI_API_KEY in .env
`);
}

function preflight() {
  const required = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'GOOGLE_GEMINI_API_KEY'];
  const missing = required.filter(k => !process.env[k]);

  if (missing.length > 0) {
    log.fatal(`Missing: ${missing.join(', ')}`);
    process.exit(1);
  }
  log.info('Pre-flight checks passed ✓');
}

async function main() {
  const options = parseArgs(process.argv);

  console.log(`
  ╔═══════════════════════════════════════╗
  ║   🎯 THE SNIPER — Message Architect  ║
  ║   Thinking Organism v0.1.0           ║
  ╚═══════════════════════════════════════╝
  `);

  preflight();

  log.info('Configuration:', {
    project: options.project,
    dryRun: options.dryRun,
    batchSize: options.batchSize || 'config default',
  });

  try {
    const report = await runPipeline(options.project, {
      dryRun: options.dryRun,
      batchSize: options.batchSize,
      maxBatches: options.maxBatches,
    });

    log.info('Sniper run complete', {
      messages: report.messages_committed,
      humanScore: report.avg_human_score,
      personalization: report.personalization_levels,
    });

    process.exit(0);
  } catch (err) {
    log.fatal('Sniper terminated', err.message);
    process.exit(1);
  }
}

process.on('SIGINT', () => { log.warn('SIGINT. Shutting down.'); process.exit(0); });
process.on('SIGTERM', () => { log.warn('SIGTERM. Shutting down.'); process.exit(0); });
process.on('unhandledRejection', (r) => { log.fatal('Unhandled rejection', r?.message || r); process.exit(1); });

main();
