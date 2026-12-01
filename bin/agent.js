#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { createLeadGenOrganism, presentTask } from '../applications/leadgen/index.js';
const [command = 'help', ...args] = process.argv.slice(2);
const app = createLeadGenOrganism();
try {
  let result;
  switch (command) {
    case 'discover': result = await app.runCycle({ query: args[0] || 'Restaurants', city: args[1] || 'Pune', limit: Number(args[2] || 3) }, { idempotencyKey: args[3] }); break;
    case 'add': result = await app.submitLead(JSON.parse(await readFile(args[0], 'utf8')), { idempotencyKey: args[1] }); break;
    case 'list': result = (await app.runtime.list()).map(presentTask); break;
    case 'show': result = presentTask(await app.runtime.get(args[0])); break;
    case 'history': result = await app.runtime.history(args[0]); break;
    case 'resume': result = await app.resume(args[0]); break;
    case 'approve': case 'reject': result = presentTask(await app.runtime.decide(args[0], { action: command, actor: args[1], resultHash: args[2] })); break;
    case 'outcome': result = await app.runtime.recordOutcome(args[0], { outcome: args[1], actor: args[2], note: args[3] || '' }); break;
    default: result = { usage: ['discover [category] [city] [limit] [idempotency-key]', 'add lead.json [idempotency-key]', 'list', 'show TASK_ID', 'history TASK_ID', 'resume TASK_ID', 'approve TASK_ID REVIEWER RESULT_HASH', 'reject TASK_ID REVIEWER RESULT_HASH', 'outcome TASK_ID CONTACTED|REPLIED|CONVERTED|DECLINED|UNREACHABLE REVIEWER [note]'], note: 'Local single-user runtime. Stop the dashboard before opening the same database from CLI.' };
  }
  console.log(JSON.stringify(result, null, 2));
  if (result?.status === 'FAILED' || result?.task?.status === 'FAILED') process.exitCode = 1;
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { if (app.runtime.db?.close) await app.runtime.db.close(); }
