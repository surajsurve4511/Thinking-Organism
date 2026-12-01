/**
 * Researcher Entry Point — The Signal Validator
 * 
 * CLI interface for running the Researcher qualification pipeline.
 * 
 * Usage:
 *   node src/researcher/index.js                     # Process all pending
 *   node src/researcher/index.js --dry-run            # Simulate without DB writes
 *   node src/researcher/index.js --project myslug     # Specify project
 *   node src/researcher/index.js --batch-size 5       # Custom batch size
 *   node src/researcher/index.js --max-batches 3      # Limit batches
 *   node src/researcher/index.js --skip-llm           # Deterministic only
 */

import dotenv from 'dotenv';
dotenv.config();

import { runPipeline } from './pipeline.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('RESEARCHER');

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
    skipLlm: false,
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
      case '--skip-llm':
        options.skipLlm = true;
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
║  THINKING ORGANISM — The Researcher             ║
║  Signal Validator & Lead Qualifier v0.1.0        ║
╚══════════════════════════════════════════════════╝

Usage:
  node src/researcher/index.js [options]

Options:
  --project, -p <slug>     Project slug (default: messmaster)
  --dry-run, --dry         Simulate without database writes
  --batch-size <n>         Leads per batch (default: 10)
  --max-batches <n>        Max batches to process (default: 100)
  --skip-llm               Skip LLM tasks, use deterministic logic only
  --help, -h               Show this help

The Researcher processes DISCOVERED leads in priority order:
  1. Claims each lead (DISCOVERED → UNDER_RESEARCH)
  2. Enriches with web/social presence checks
  3. Runs 3-dimension qualification gate
  4. Transitions to SIGNAL_CONFIRMED / DISQUALIFIED / ESCALATED
`);
}

/**
 * Pre-flight checks.
 */
function preflight() {
  if (!process.env.SUPABASE_URL) {
    log.fatal('SUPABASE_URL is not set');
    process.exit(1);
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    log.fatal('SUPABASE_SERVICE_ROLE_KEY is not set');
    process.exit(1);
  }
  log.info('Pre-flight checks passed ✓');
}

async function main() {
  const options = parseArgs(process.argv);

  console.log(`
  ╔═══════════════════════════════════════╗
  ║   🔬 THE RESEARCHER — Qualifier      ║
  ║   Thinking Organism v0.1.0           ║
  ╚═══════════════════════════════════════╝
  `);

  preflight();

  log.info('Configuration:', {
    project: options.project,
    dryRun: options.dryRun,
    batchSize: options.batchSize || 'config default',
    maxBatches: options.maxBatches || 'unlimited',
    skipLlm: options.skipLlm,
  });

  try {
    const report = await runPipeline(options.project, {
      dryRun: options.dryRun,
      batchSize: options.batchSize,
      maxBatches: options.maxBatches,
      skipLlm: options.skipLlm,
    });

    log.info('Researcher run complete', {
      qualified: report.leads_qualified,
      disqualified: report.leads_disqualified,
      escalated: report.leads_escalated,
      rate: `${report.qualification_rate}%`,
    });

    process.exit(0);
  } catch (err) {
    log.fatal('Researcher terminated with error', err.message);
    process.exit(1);
  }
}

process.on('SIGINT', () => {
  log.warn('Received SIGINT. Researcher shutting down...');
  process.exit(0);
});

process.on('SIGTERM', () => {
  log.warn('Received SIGTERM. Researcher shutting down...');
  process.exit(0);
});

process.on('unhandledRejection', (reason) => {
  log.fatal('Unhandled promise rejection', reason?.message || reason);
  process.exit(1);
});

main();
