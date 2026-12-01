/**
 * Evolution Node Entry Point — The Self-Optimizer
 * 
 * CLI interface for the weekly Evolution Node analysis.
 * 
 * Usage:
 *   node src/evolution/index.js                   # Full weekly run
 *   node src/evolution/index.js --dry-run          # Analyze without changes
 *   node src/evolution/index.js --pillar ANGLE     # Force specific pillar
 *   node src/evolution/index.js --project slug     # Different project
 */

import dotenv from 'dotenv';
dotenv.config();

import { runPipeline } from './pipeline.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('EVO');

const PILLAR_ALIASES = {
  ANGLE: 'ANGLE_PERFORMANCE',
  SIGNAL: 'SIGNAL_QUALITY',
  TIMING: 'TIMING_CHANNEL',
  QUALITY: 'MESSAGE_QUALITY',
  ANGLE_PERFORMANCE: 'ANGLE_PERFORMANCE',
  SIGNAL_QUALITY: 'SIGNAL_QUALITY',
  TIMING_CHANNEL: 'TIMING_CHANNEL',
  MESSAGE_QUALITY: 'MESSAGE_QUALITY',
};

function parseArgs(argv) {
  const args = argv.slice(2);
  const options = {
    project: 'messmaster',
    dryRun: false,
    pillar: null,
  };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--project': case '-p':
        options.project = args[++i]; break;
      case '--dry-run': case '--dry':
        options.dryRun = true; break;
      case '--pillar':
        const alias = (args[++i] || '').toUpperCase();
        options.pillar = PILLAR_ALIASES[alias] || alias;
        break;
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
║  THINKING ORGANISM — Evolution Node              ║
║  The Self-Optimizer v0.1.0                       ║
╚══════════════════════════════════════════════════╝

Usage:
  node src/evolution/index.js [options]

Options:
  --project, -p <slug>     Project slug (default: messmaster)
  --dry-run, --dry         Analyze without applying changes
  --pillar <PILLAR>        Force specific pillar analysis
  --help, -h               Show this help

Pillars:
  ANGLE    Angle performance analysis (reply/conversion by angle)
  SIGNAL   Signal quality analysis (Oracle signal predictiveness)
  TIMING   Timing & channel performance (when/how to reach leads)
  QUALITY  Message quality correlation (quality gate validation)

The Evolution Node runs weekly, rotating through pillars.
It discovers patterns, proposes config changes, monitors
whether changes work, and rolls back if they don't.

One pillar per run. Conservative changes. Documented reasoning.
Human veto window before implementation.

Requires: GOOGLE_GEMINI_API_KEY in .env
`);
}

function preflight() {
  const required = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'OPENROUTER_API_KEY'];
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
  ║   🧬 EVOLUTION NODE — Self-Optimizer  ║
  ║   Thinking Organism v0.1.0           ║
  ╚═══════════════════════════════════════╝
  `);

  preflight();

  log.info('Configuration:', {
    project: options.project,
    dryRun: options.dryRun,
    pillar: options.pillar || 'auto-rotating',
  });

  try {
    const report = await runPipeline(options.project, {
      dryRun: options.dryRun,
      pillar: options.pillar,
    });

    log.info('Evolution complete', {
      pillar: report.pillar,
      findings: report.findings,
      changes: report.changes_proposed,
    });

    process.exit(0);
  } catch (err) {
    log.fatal('Evolution Node terminated', err.message);
    process.exit(1);
  }
}

process.on('SIGINT', () => { log.warn('SIGINT. Shutting down.'); process.exit(0); });
process.on('SIGTERM', () => { log.warn('SIGTERM. Shutting down.'); process.exit(0); });
process.on('unhandledRejection', (r) => { log.fatal('Unhandled rejection', r?.message || r); process.exit(1); });

main();
