/**
 * Strategist Entry Point — The Context Engine
 * 
 * CLI interface for running the Strategist attack plan pipeline.
 * 
 * Usage:
 *   node src/strategist/index.js                     # Process all pending
 *   node src/strategist/index.js --dry-run            # Simulate without DB writes
 *   node src/strategist/index.js --project myslug     # Specify project
 *   node src/strategist/index.js --batch-size 3       # Custom batch size
 *   node src/strategist/index.js --max-batches 2      # Limit batches
 */

import dotenv from 'dotenv';
dotenv.config();

import { runPipeline } from './pipeline.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('STRATEGIST');

/**
 * Parse CLI arguments.
 */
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
      case '--project':
      case '-p':
        options.project = args[++i];
        break;
      case '--dry-run':
      case '--dry':
        options.dryRun = true;
        break;
      case '--batch-size':
        options.batchSize = parseInt(args[++i], 10);
        break;
      case '--max-batches':
        options.maxBatches = parseInt(args[++i], 10);
        break;
      case '--help':
      case '-h':
        printHelp();
        process.exit(0);
      default:
        log.warn(`Unknown argument: ${args[i]}`);
    }
  }

  return options;
}

function printHelp() {
  console.log(`
╔══════════════════════════════════════════════════╗
║  THINKING ORGANISM — The Strategist             ║
║  Context Engine & Angle Selector v0.1.0          ║
╚══════════════════════════════════════════════════╝

Usage:
  node src/strategist/index.js [options]

Options:
  --project, -p <slug>     Project slug (default: messmaster)
  --dry-run, --dry         Simulate without database writes
  --batch-size <n>         Leads per batch (default: 5)
  --max-batches <n>        Max batches to process (default: 50)
  --help, -h               Show this help

The Strategist processes SIGNAL_CONFIRMED leads:
  1. Checks qualification freshness (>7 days = revalidation)
  2. Runs 5-stage angle selection via Gemini Flash
  3. Assembles complete Attack Plan for the Sniper
  4. Transitions to ANGLE_SELECTED

Requires: GOOGLE_GEMINI_API_KEY in .env
  Get one at: https://aistudio.google.com/apikey
`);
}

/**
 * Pre-flight checks.
 */
function preflight() {
  const required = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'GOOGLE_GEMINI_API_KEY'];
  const missing = required.filter(k => !process.env[k]);

  if (missing.length > 0) {
    log.fatal(`Missing required environment variables: ${missing.join(', ')}`);
    if (missing.includes('GOOGLE_GEMINI_API_KEY')) {
      log.fatal('The Strategist REQUIRES Gemini Flash. Get a key at: https://aistudio.google.com/apikey');
    }
    process.exit(1);
  }

  log.info('Pre-flight checks passed ✓');
}

async function main() {
  const options = parseArgs(process.argv);

  console.log(`
  ╔═══════════════════════════════════════╗
  ║   🎯 THE STRATEGIST — Angle Engine   ║
  ║   Thinking Organism v0.1.0           ║
  ╚═══════════════════════════════════════╝
  `);

  preflight();

  log.info('Configuration:', {
    project: options.project,
    dryRun: options.dryRun,
    batchSize: options.batchSize || 'config default',
    maxBatches: options.maxBatches || 'unlimited',
  });

  try {
    const report = await runPipeline(options.project, {
      dryRun: options.dryRun,
      batchSize: options.batchSize,
      maxBatches: options.maxBatches,
    });

    log.info('Strategist run complete', {
      plans: report.plans_committed,
      avgConfidence: report.avg_confidence,
      angles: report.angles_selected,
    });

    process.exit(0);
  } catch (err) {
    log.fatal('Strategist terminated with error', err.message);
    process.exit(1);
  }
}

process.on('SIGINT', () => {
  log.warn('Received SIGINT. Strategist shutting down...');
  process.exit(0);
});

process.on('SIGTERM', () => {
  log.warn('Received SIGTERM. Strategist shutting down...');
  process.exit(0);
});

process.on('unhandledRejection', (reason) => {
  log.fatal('Unhandled promise rejection', reason?.message || reason);
  process.exit(1);
});

main();
