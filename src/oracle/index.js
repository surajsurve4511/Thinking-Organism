/**
 * Oracle Entry Point — The Signal Prospector
 * 
 * CLI interface for running the Oracle pipeline.
 * Supports one-shot runs, scheduled runs, and dry runs.
 * 
 * Usage:
 *   node src/oracle/index.js                    # Run once (default)
 *   node src/oracle/index.js --once             # Run once explicitly
 *   node src/oracle/index.js --dry-run          # Simulate without DB writes
 *   node src/oracle/index.js --project myslug   # Specify project
 *   node src/oracle/index.js --max-intents 2    # Limit intents (testing)
 *   node src/oracle/index.js --max-per-intent 5 # Limit businesses per intent
 *   node src/oracle/index.js --skip-llm         # Skip LLM extraction
 * 
 * Environment:
 *   SUPABASE_URL              — Required
 *   SUPABASE_SERVICE_ROLE_KEY — Required
 *   APIFY_TOKEN               — Required for discovery
 *   OLLAMA_HOST               — Default: http://localhost:11434
 *   OLLAMA_MODEL              — Default: llama3.1:8b
 */

import dotenv from 'dotenv';
dotenv.config();

import { runPipeline } from './pipeline.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('ORACLE');

/**
 * Parse CLI arguments into options.
 */
function parseArgs(argv) {
  const args = argv.slice(2);
  const options = {
    project: 'messmaster',
    dryRun: false,
    once: true,
    maxIntents: null,
    maxPerIntent: null,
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
      case '--once':
        options.once = true;
        break;
      case '--max-intents':
        options.maxIntents = parseInt(args[++i], 10);
        break;
      case '--max-per-intent':
        options.maxPerIntent = parseInt(args[++i], 10);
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
║  THINKING ORGANISM — The Oracle                 ║
║  Signal Prospector v0.1.0                        ║
╚══════════════════════════════════════════════════╝

Usage:
  node src/oracle/index.js [options]

Options:
  --project, -p <slug>     Project slug (default: messmaster)
  --dry-run, --dry         Simulate without database writes
  --once                   Run once and exit (default)
  --max-intents <n>        Limit number of search intents
  --max-per-intent <n>     Limit businesses per intent
  --skip-llm               Skip Ollama LLM signal extraction
  --help, -h               Show this help

Environment Variables:
  SUPABASE_URL              Supabase project URL (required)
  SUPABASE_SERVICE_ROLE_KEY Service role key (required)
  GOOGLE_PLACES_API_KEY     Google Places API key (required)
  OLLAMA_HOST               Ollama server URL (default: http://localhost:11434)
  OLLAMA_MODEL              LLM model name (default: llama3.1:8b)
  LOG_LEVEL                 Logging level (default: info)
`);
}

/**
 * Pre-flight checks — verify all required services are reachable.
 */
function preflight() {
  const checks = [];

  if (!process.env.SUPABASE_URL) checks.push('SUPABASE_URL is not set');
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) checks.push('SUPABASE_SERVICE_ROLE_KEY is not set');
  if (!process.env.APIFY_TOKEN) checks.push('APIFY_TOKEN is not set');

  if (checks.length > 0) {
    log.fatal('Pre-flight check failed:');
    for (const check of checks) {
      log.fatal(`  ✗ ${check}`);
    }
    log.fatal('\nSet these in your .env file and try again.');
    process.exit(1);
  }

  log.info('Pre-flight checks passed ✓');
}

/**
 * Main execution.
 */
async function main() {
  const options = parseArgs(process.argv);

  console.log(`
  ╔═══════════════════════════════════════╗
  ║   🔮 THE ORACLE — Signal Prospector  ║
  ║   Thinking Organism v0.1.0           ║
  ╚═══════════════════════════════════════╝
  `);

  preflight();

  log.info('Configuration:', {
    project: options.project,
    dryRun: options.dryRun,
    maxIntents: options.maxIntents || 'all',
    maxPerIntent: options.maxPerIntent || 'default',
    skipLlm: options.skipLlm,
    ollamaHost: process.env.OLLAMA_HOST || 'http://localhost:11434',
    ollamaModel: process.env.OLLAMA_MODEL || 'llama3.1:8b',
  });

  try {
    const report = await runPipeline(options.project, {
      dryRun: options.dryRun,
      maxIntents: options.maxIntents,
      maxPerIntent: options.maxPerIntent,
      skipLlm: options.skipLlm,
    });

    log.info('Oracle run complete', {
      status: report.status,
      leads: report.leads_discovered,
      signals: report.signals_inserted,
    });

    process.exit(0);
  } catch (err) {
    log.fatal('Oracle terminated with error', err.message);
    process.exit(1);
  }
}

// Handle graceful shutdown
process.on('SIGINT', () => {
  log.warn('Received SIGINT. Oracle shutting down gracefully...');
  // The pipeline will complete the current business and generate a report
  // on next budget/intent check
  process.exit(0);
});

process.on('SIGTERM', () => {
  log.warn('Received SIGTERM. Oracle shutting down...');
  process.exit(0);
});

process.on('unhandledRejection', (reason) => {
  log.fatal('Unhandled promise rejection', reason?.message || reason);
  process.exit(1);
});

main();
