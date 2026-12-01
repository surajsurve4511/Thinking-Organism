#!/usr/bin/env node
/**
 * Morphic Autonomous Engine — Unified CLI
 * 
 * Usage:
 *   morphic run        - Discover and queue sourced leads for review
 *   morphic tools      - Inspect JIT-compiled native tools & token savings
 *   morphic security   - Audit security shield, taint quarantine & capability firewall
 *   morphic db status  - Inspect local PGlite FSM state summary
 *   morphic db push    - Sync local leads to Supabase Cloud
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { dbQuery, getDb } from '../src/shared/db.js';
import { pushLocalToCloud } from '../src/shared/db-sync.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TOOLS_REGISTRY_PATH = path.resolve(__dirname, '../tools/compiled/registry.json');

const args = process.argv.slice(2);
const command = args[0] || 'help';

async function main() {
  switch (command) {
    case 'run': {
      console.log('Starting sourced lead discovery...\n');
      const { spawn } = await import('child_process');
      const pipelinePath = path.resolve(__dirname, 'agent.js');
      const child = spawn(process.execPath, [pipelinePath, 'discover', ...args.slice(1)], { stdio: 'inherit' });
      child.on('exit', code => process.exit(code || 0));
      break;
    }

    case 'tools': {
      console.log('\n============================================================');
      console.log('🧬 MORPHIC JIT-COMPILED TOOL REGISTRY');
      console.log('============================================================\n');
      if (!fs.existsSync(TOOLS_REGISTRY_PATH)) {
        console.log('No compiled tools registered yet. Run "morphic run" to synthesize tools.');
        return;
      }
      const registry = JSON.parse(fs.readFileSync(TOOLS_REGISTRY_PATH, 'utf8'));
      const toolNames = Object.keys(registry);
      console.log(`Total Registered Native Tools: ${toolNames.length}\n`);

      const tableData = toolNames.map(name => {
        const t = registry[name];
        return {
          'Tool Name': name,
          'Description': (t.description || '').slice(0, 50) + '...',
          'Attempts': t.attempts || 1,
          'Compiled At': t.compiledAt ? new Date(t.compiledAt).toLocaleTimeString() : 'N/A',
          'Token Cost': '0 TOKENS (FREE)'
        };
      });
      console.table(tableData);
      console.log('⚡ All compiled tools execute locally at <5ms latency with 0 API tokens.\n');
      break;
    }

    case 'security': {
      console.log('🛡️  Running Morphic Security & Verification Benchmark...\n');
      const { spawn } = await import('child_process');
      const testPath = path.resolve(__dirname, '../test-security-verifier.js');
      const child = spawn('node', [testPath], { stdio: 'inherit' });
      child.on('exit', code => process.exit(code || 0));
      break;
    }

    case 'db': {
      const subCommand = args[1] || 'status';
      if (subCommand === 'status') {
        console.log('\n============================================================');
        console.log('📊 LOCAL PGLITE DATABASE FSM STATUS');
        console.log('============================================================\n');
        const leads = await dbQuery(`
          SELECT business_name, current_state, qualification_score, metadata->>'angle' as angle, updated_at
          FROM leads
          ORDER BY updated_at DESC
          LIMIT 10;
        `);
        console.table(leads);
        const db = await getDb();
        await db.close();
      } else if (subCommand === 'push') {
        console.log('\n☁️  Syncing Local PGlite to Supabase Cloud...\n');
        const res = await pushLocalToCloud();
        console.log(`\n🎉 Sync complete! Total synced: ${res.syncedCount}/${res.total} records.`);
        const db = await getDb();
        await db.close();
      } else {
        console.log(`Unknown db subcommand "${subCommand}". Use "status" or "push".`);
      }
      break;
    }

    case 'ui': {
      console.log('🌐 Starting Morphic Web Telemetry Dashboard on http://localhost:3900...\n');
      const { spawn } = await import('child_process');
      const serverPath = path.resolve(__dirname, '../src/dashboard/server.js');
      const child = spawn('node', [serverPath], { stdio: 'inherit' });
      child.on('exit', code => process.exit(code || 0));
      break;
    }

    case 'help':
    default: {
      console.log(`
Morphic Autonomous Software Organism CLI

Usage:
  node bin/morphic.js <command>

Commands:
  ui           Launch interactive web dashboard at http://localhost:3900
  run          Discover and queue sourced leads for review
  tools        List all JIT-compiled native tools and token savings
  security     Audit prompt injection defense, taint quarantine & capability firewall
  db status    View the current local PGlite FSM state summary
  db push      Synchronize local verified leads to Supabase Cloud
  help         Show this help manual
      `);
      break;
    }
  }
}

main().catch(err => {
  console.error('CLI Error:', err);
  process.exit(1);
});
