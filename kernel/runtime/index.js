import { createHash, randomUUID } from 'node:crypto';
import { getDb } from '../../src/shared/db.js';

// JSON fingerprints bind idempotency and approvals to the exact reviewed artifact.
export function fingerprint(value) {
  const canonical = v => Array.isArray(v) ? v.map(canonical) :
    v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v;
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

export class TaskError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode; }
}

/** Durable, versioned workflows for trusted handlers. External effects are not retried here.
 * Steps may read external sources or compute results. Database writes must be idempotent.
 * A crash between a read and its checkpoint can repeat that read (at-least-once).
 */
export class TaskRuntime {
  constructor({ database = getDb, stepTimeoutMs = 20000, maxAttempts = 3 } = {}) {
    this.database = database;
    this.stepTimeoutMs = stepTimeoutMs;
    this.maxAttempts = maxAttempts;
    this.definitions = new Map();
    this.initialization = null;
  }

  register(definition) {
    if (!definition.kind || !definition.version || !definition.inputSchema || !definition.steps?.length ||
        definition.steps.some(s => !s.id || typeof s.run !== 'function') ||
        new Set(definition.steps.map(s => s.id)).size !== definition.steps.length) {
      throw new Error('A workflow needs a kind, version, input schema and uniquely named steps');
    }
    const key = `${definition.kind}@${definition.version}`;
    if (this.definitions.has(key)) throw new Error(`Workflow already registered: ${key}`);
    this.definitions.set(key, definition);
    return this;
  }

  async initialize() {
    if (!this.initialization) this.initialization = (async () => {
      this.db = await this.database();
      if (!this.db.transaction) throw new Error('The task runtime requires the local transactional database');
      await this.db.transaction(async tx => {
        await tx.query(`CREATE TABLE IF NOT EXISTS agent_tasks (
          id UUID PRIMARY KEY, kind TEXT NOT NULL, version INTEGER NOT NULL,
          idempotency_key TEXT UNIQUE NOT NULL, input_hash TEXT NOT NULL, input JSONB NOT NULL,
          status TEXT NOT NULL DEFAULT 'QUEUED', next_step INTEGER NOT NULL DEFAULT 0,
          state JSONB NOT NULL DEFAULT '{}', result JSONB, result_hash TEXT,
          attempts INTEGER NOT NULL DEFAULT 0, error TEXT,
          lease_owner TEXT, lease_until TIMESTAMPTZ, decision JSONB, outcome JSONB,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`);
        await tx.query(`CREATE TABLE IF NOT EXISTS agent_events (
          id BIGSERIAL PRIMARY KEY, task_id UUID NOT NULL REFERENCES agent_tasks(id),
          type TEXT NOT NULL, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`);
        await tx.query('CREATE INDEX IF NOT EXISTS agent_events_task ON agent_events(task_id, id)');
      });
    })().catch(error => { this.initialization = null; throw error; });
    await this.initialization;
  }

  async event(tx, id, type, data = {}) {
    await tx.query('INSERT INTO agent_events(task_id, type, data) VALUES ($1, $2, $3)', [id, type, JSON.stringify(data)]);
  }

  async create(kind, input, { version = 1, idempotencyKey = randomUUID() } = {}) {
    const definition = this.definitions.get(`${kind}@${version}`);
    if (!definition) throw new TaskError('Unknown workflow/version');
    const parsed = definition.inputSchema.safeParse(input);
    if (!parsed.success) throw new TaskError(parsed.error.message);
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 300) {
      throw new TaskError('Invalid idempotency key');
    }
    await this.initialize();
    const hash = fingerprint({ kind, version, input: parsed.data });
    return this.db.transaction(async tx => {
      const [existing] = await tx.query('SELECT * FROM agent_tasks WHERE idempotency_key = $1', [idempotencyKey]);
      if (existing) {
        if (existing.input_hash !== hash) throw new TaskError('Idempotency key belongs to different inputs', 409);
        return existing;
      }
      const [task] = await tx.query(`INSERT INTO agent_tasks(id, kind, version, idempotency_key, input_hash, input)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [randomUUID(), kind, version, idempotencyKey, hash, JSON.stringify(parsed.data)]);
      await this.event(tx, task.id, 'CREATED', { kind, version });
      return task;
    });
  }

  async get(id) {
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new TaskError('Invalid task ID');
    }
    await this.initialize();
    const [task] = await this.db.query('SELECT * FROM agent_tasks WHERE id=$1', [id]);
    if (!task) throw new TaskError('Task not found', 404);
    return task;
  }

  async list() {
    await this.initialize();
    return this.db.query('SELECT * FROM agent_tasks ORDER BY created_at DESC, id LIMIT 100');
  }

  async history(id) {
    await this.get(id);
    return this.db.query('SELECT * FROM agent_events WHERE task_id=$1 ORDER BY id', [id]);
  }

  async run(id) {
    const original = await this.get(id);
    if (['AWAITING_REVIEW', 'APPROVED', 'REJECTED', 'COMPLETED'].includes(original.status)) return original;
    const definition = this.definitions.get(`${original.kind}@${original.version}`);
    if (!definition) throw new TaskError('This workflow version is not installed; cannot resume', 409);
    const owner = randomUUID();
    const leaseMs = Math.max(60000, this.stepTimeoutMs * 3);
    let task = await this.db.transaction(async tx => {
      const [claimed] = await tx.query(`UPDATE agent_tasks SET status='RUNNING', lease_owner=$2,
        lease_until=NOW() + $3 * INTERVAL '1 millisecond', attempts=attempts+1, error=NULL, updated_at=NOW()
        WHERE id=$1 AND (status IN ('QUEUED','FAILED') OR (status='RUNNING' AND lease_until<NOW()))
        AND attempts<$4 RETURNING *`, [id, owner, leaseMs, this.maxAttempts]);
      if (!claimed) throw new TaskError('Task is already running or its retry budget is exhausted', 409);
      await this.event(tx, id, 'STARTED', { attempt: claimed.attempts, nextStep: claimed.next_step });
      return claimed;
    });
    try {
      for (let i = task.next_step; i < definition.steps.length; i++) {
        const step = definition.steps[i];
        const started = Date.now();
        const abort = new AbortController();
        let timer;
        let output;
        try {
          output = await Promise.race([
            Promise.resolve().then(() => step.run({ input: structuredClone(task.input),
              state: structuredClone(task.state), taskId: id, signal: abort.signal })),
            new Promise((_, reject) => { timer = setTimeout(() => {
              abort.abort(); reject(new Error(`Step ${step.id} exceeded ${this.stepTimeoutMs}ms`));
            }, this.stepTimeoutMs); }),
          ]);
          if (output === undefined) throw new Error(`Step ${step.id} returned no result`);
          // Check JSON serializability before checkpointing.
          output = JSON.parse(JSON.stringify(output));
        } finally { clearTimeout(timer); }
        const state = { ...task.state, [step.id]: output };
        task = await this.db.transaction(async tx => {
          const [saved] = await tx.query(`UPDATE agent_tasks SET state=$3, next_step=$4,
            lease_until=NOW() + $5 * INTERVAL '1 millisecond', updated_at=NOW()
            WHERE id=$1 AND lease_owner=$2 AND status='RUNNING' RETURNING *`,
          [id, owner, JSON.stringify(state), i + 1, leaseMs]);
          if (!saved) throw new Error('Task lease lost');
          await this.event(tx, id, 'STEP_COMPLETED', { step: step.id, durationMs: Date.now() - started });
          return saved;
        });
      }
      const result = task.state[definition.steps.at(-1).id];
      const status = definition.requiresReview?.(result) ? 'AWAITING_REVIEW' : 'COMPLETED';
      return await this.db.transaction(async tx => {
        const [done] = await tx.query(`UPDATE agent_tasks SET status=$3, result=$4, result_hash=$5,
          lease_owner=NULL, lease_until=NULL, updated_at=NOW() WHERE id=$1 AND lease_owner=$2 RETURNING *`,
        [id, owner, status, JSON.stringify(result), fingerprint(result)]);
        if (!done) throw new Error('Task lease lost');
        await this.event(tx, id, status, { resultHash: done.result_hash });
        return done;
      });
    } catch (error) {
      await this.db.transaction(async tx => {
        const rows = await tx.query(`UPDATE agent_tasks SET status='FAILED', error=$3, lease_owner=NULL,
          lease_until=NULL, updated_at=NOW() WHERE id=$1 AND lease_owner=$2 RETURNING id`,
        [id, owner, error.message]);
        if (rows.length) await this.event(tx, id, 'FAILED', { error: error.message });
      });
      return this.get(id);
    }
  }

  async decide(id, { action, actor, resultHash, note = '' }) {
    if (!['approve', 'reject'].includes(action) || typeof actor !== 'string' || !actor.trim() ||
        actor.length > 200 || typeof note !== 'string' || note.length > 2000) throw new TaskError('Invalid review decision');
    await this.get(id);
    return this.db.transaction(async tx => {
      const [task] = await tx.query('SELECT * FROM agent_tasks WHERE id=$1', [id]);
      if (task.status !== 'AWAITING_REVIEW' || resultHash !== task.result_hash) {
        throw new TaskError('Task is not awaiting review or the reviewed artifact has changed', 409);
      }
      const decision = { action, actor: actor.trim(), note, resultHash, at: new Date().toISOString() };
      const [updated] = await tx.query(`UPDATE agent_tasks SET status=$2, decision=$3, updated_at=NOW()
        WHERE id=$1 RETURNING *`, [id, action === 'approve' ? 'APPROVED' : 'REJECTED', JSON.stringify(decision)]);
      await this.event(tx, id, updated.status, decision);
      return updated;
    });
  }

  async recordOutcome(id, { outcome, actor, note = '' }) {
    if (!['CONTACTED', 'REPLIED', 'CONVERTED', 'DECLINED', 'UNREACHABLE'].includes(outcome) ||
        typeof actor !== 'string' || !actor.trim() || actor.length > 200 || typeof note !== 'string' || note.length > 2000) {
      throw new TaskError('Invalid outcome');
    }
    await this.get(id);
    return this.db.transaction(async tx => {
      const value = { outcome, actor: actor.trim(), note, at: new Date().toISOString(), source: 'operator_reported' };
      const [task] = await tx.query(`UPDATE agent_tasks SET outcome=$2, updated_at=NOW()
        WHERE id=$1 AND status='APPROVED' RETURNING *`, [id, JSON.stringify(value)]);
      if (!task) throw new TaskError('Only approved tasks can receive outreach outcomes', 409);
      await this.event(tx, id, 'OUTCOME_RECORDED', value);
      return task;
    });
  }
}
