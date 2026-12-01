/**
 * Python Analytics Bridge
 * 
 * Connects the JS Evolution pipeline to the Python analytics engine.
 * Spawns the Python process, passes arguments, reads JSON output.
 * 
 * The JS pillars become thin wrappers that:
 * 1. Call the Python engine for statistical analysis
 * 2. Merge results into the existing findings format
 * 3. Feed the enriched findings to Gemini for synthesis
 */

import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { createLogger } from '../shared/logger.js';

const log = createLogger('EVO:PYTHON');

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ANALYTICS_DIR = join(__dirname, 'analytics');
const ENGINE_PATH = join(ANALYTICS_DIR, 'engine.py');

/**
 * Run the Python analytics engine with given arguments.
 * Returns parsed JSON output.
 */
export async function runPythonAnalytics(args = []) {
  return new Promise((resolve, reject) => {
    const python = process.env.PYTHON_BIN || 'python3';
    const fullArgs = [ENGINE_PATH, ...args];

    log.info(`Running: ${python} ${fullArgs.join(' ')}`);

    const proc = spawn(python, fullArgs, {
      cwd: ANALYTICS_DIR,
      env: { ...process.env },
      timeout: 120_000, // 2 min max
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (data) => { stdout += data.toString(); });
    proc.stderr.on('data', (data) => { stderr += data.toString(); });

    proc.on('close', (code) => {
      if (code !== 0) {
        log.error(`Python exited with code ${code}`, stderr);
        // Don't reject — return error object for graceful degradation
        resolve({ error: `python_exit_${code}`, stderr: stderr.slice(0, 500) });
        return;
      }

      try {
        const result = JSON.parse(stdout);
        log.info(`Python analysis complete`, {
          pillar: result.pillar,
          findings: result.findings?.length,
          recommendations: result.recommendations?.length,
        });
        resolve(result);
      } catch (parseErr) {
        log.error('Failed to parse Python output', parseErr.message);
        resolve({ error: 'json_parse_failed', raw: stdout.slice(0, 500) });
      }
    });

    proc.on('error', (err) => {
      if (err.code === 'ENOENT') {
        log.warn('Python not found — falling back to JS analytics');
        resolve({ error: 'python_not_found', fallback: true });
      } else {
        resolve({ error: err.message });
      }
    });
  });
}

/**
 * Run pillar analysis via Python.
 */
export async function runPillarAnalysis(projectSlug, pillar, since) {
  return runPythonAnalytics([
    '--project', projectSlug,
    '--pillar', pillar,
    '--since', since,
    '--action', 'pillar',
  ]);
}

/**
 * Run lead scoring model.
 */
export async function runLeadScoring(projectSlug, since) {
  return runPythonAnalytics([
    '--project', projectSlug,
    '--action', 'lead_score',
    '--since', since,
  ]);
}

/**
 * Run regime change detection.
 */
export async function runRegimeChangeDetection(projectSlug, since) {
  return runPythonAnalytics([
    '--project', projectSlug,
    '--action', 'regime_change',
    '--since', since,
  ]);
}

/**
 * Run lead segmentation.
 */
export async function runSegmentation(projectSlug, since) {
  return runPythonAnalytics([
    '--project', projectSlug,
    '--action', 'segment',
    '--since', since,
  ]);
}

/**
 * Check if Python analytics is available.
 */
export async function checkPythonAvailable() {
  const result = await runPythonAnalytics(['--help']);
  return !result.error || result.error !== 'python_not_found';
}

export default {
  runPythonAnalytics, runPillarAnalysis, runLeadScoring,
  runRegimeChangeDetection, runSegmentation, checkPythonAvailable,
};
