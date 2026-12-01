/**
 * Thinking Organism 2.0 — Basal Ganglia: Checkpoint-Based Durable Execution Engine
 * 
 * Neuroscience Metaphor:
 * The Basal Ganglia (striatum, subthalamic nucleus, globus pallidus, substantia nigra)
 * is the brain's procedural execution engine. It automates habitual behavioral chunks,
 * sequences complex motor subroutines, and enforces durable habit execution. Once the
 * prefrontal cortex selects an action program, the basal ganglia drives it step-by-step
 * to completion, checkpointing behavioral state through dopaminergic prediction errors
 * and ensuring that interruption or distraction does not cause procedural collapse.
 * 
 * Research Basis:
 * - Durable Execution & SAGAS pattern (Temporal/Cadence distributed state machine models)
 * - Write-Ahead Logging (WAL) and Event-Sourcing for non-volatile workflow state
 * - Idempotency Keys for deterministic recovery & replay
 * - Human-in-the-Loop & Asynchronous External Event Gating
 */

import { dbQuery } from '../../src/shared/db.js';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('BASAL_GANGLIA:DURABLE_EXECUTOR');

/**
 * Checkpoint record structure in PGlite:
 * workflow_checkpoints (
 *   id SERIAL PRIMARY KEY,
 *   workflow_id TEXT NOT NULL,
 *   step_index INT NOT NULL,
 *   step_id TEXT,
 *   status TEXT NOT NULL,
 *   state JSONB DEFAULT '{}'::jsonb,
 *   result JSONB,
 *   error TEXT,
 *   created_at TIMESTAMPTZ DEFAULT NOW()
 * );
 */

export class DurableExecutor {
  /**
   * @param {Object} [options]
   * @param {boolean} [options.autoInit=true] - Auto-create database checkpoint table
   */
  constructor(options = {}) {
    this.autoInit = options.autoInit !== false;
    this.initialized = false;
    // Registry of active workflows definitions: Map<workflowId, { steps, context } >
    this.workflowRegistry = new Map();
    // In-memory fallback if DB is in transition
    this.memoryCheckpoints = new Map();

    log.info('Basal Ganglia DurableExecutor initialized.');
  }

  /**
   * Initialize the persistent checkpoint storage table in PGlite.
   */
  async initDb() {
    if (this.initialized) return;
    if (this._initPromise) return this._initPromise;

    this._initPromise = (async () => {
      try {
        await dbQuery(`
          CREATE TABLE IF NOT EXISTS workflow_checkpoints (
            id SERIAL PRIMARY KEY,
            workflow_id TEXT NOT NULL,
            step_index INT NOT NULL,
            step_id TEXT,
            status TEXT NOT NULL,
            state JSONB DEFAULT '{}'::jsonb,
            result JSONB,
            error TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW()
          )
        `);
        await dbQuery(`
          CREATE INDEX IF NOT EXISTS idx_workflow_checkpoints_wfid ON workflow_checkpoints(workflow_id)
        `);
        this.initialized = true;
        log.info('Database checkpoint schema verified.');
      } catch (err) {
        log.error(`Failed to initialize checkpoint database: ${err.message}`);
      } finally {
        this._initPromise = null;
      }
    })();

    return this._initPromise;
  }

  /**
   * Saves execution checkpoint to persistent database storage.
   * 
   * @param {string} workflowId 
   * @param {Object} state - Current execution state/context
   * @param {number} [stepIndex=0] 
   * @param {string} [status='checkpoint'] - 'checkpoint' | 'waiting' | 'completed' | 'failed' | 'rolled_back'
   * @param {any} [result=null] 
   * @param {string|null} [error=null] 
   * @param {string|null} [stepId=null] 
   * @returns {Promise<Object>} Saved checkpoint record
   */
  async checkpoint(workflowId, state, stepIndex = 0, status = 'checkpoint', result = null, error = null, stepId = null) {
    await this.initDb();

    const record = {
      workflow_id: workflowId,
      step_index: stepIndex,
      step_id: stepId || `step_${stepIndex}`,
      status,
      state: state || {},
      result: result !== undefined ? result : null,
      error: error || null,
      created_at: new Date().toISOString()
    };

    try {
      const insertSql = `
        INSERT INTO workflow_checkpoints (workflow_id, step_index, step_id, status, state, result, error, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
        RETURNING id, created_at;
      `;
      const rows = await dbQuery(insertSql, [
        workflowId,
        stepIndex,
        record.step_id,
        status,
        JSON.stringify(record.state),
        record.result !== null ? JSON.stringify(record.result) : null,
        record.error
      ]);

      if (rows && rows.length > 0) {
        record.id = rows[0].id;
        record.created_at = rows[0].created_at;
      }
    } catch (err) {
      log.warn(`Could not persist checkpoint to database: ${err.message}. Using in-memory fallback.`);
    }

    // Always maintain in-memory mirror
    if (!this.memoryCheckpoints.has(workflowId)) {
      this.memoryCheckpoints.set(workflowId, []);
    }
    this.memoryCheckpoints.get(workflowId).push(record);

    log.info(`[Workflow: ${workflowId}] Checkpointed Step ${stepIndex} (${record.step_id}) -> Status: ${status}`);
    return record;
  }

  /**
   * Begin executing a workflow sequence with automatic checkpointing and idempotency.
   * 
   * @param {string} workflowId - Unique workflow ID
   * @param {Array<Function|Object>} steps - Array of async steps
   * @param {Object} [initialContext={}] - Initial workflow execution context
   * @returns {Promise<{ workflowId: string, status: string, context: Object, results: Object, stepIndex: number, error?: string }>}
   */
  async startWorkflow(workflowId, steps, initialContext = {}) {
    if (!workflowId) throw new Error('workflowId is required');
    if (!Array.isArray(steps) || steps.length === 0) {
      throw new Error('steps must be a non-empty array of functions or step objects');
    }

    await this.initDb();

    // Register workflow definition for resume capability
    this.workflowRegistry.set(workflowId, {
      steps,
      context: { ...initialContext }
    });

    log.info(`[Workflow: ${workflowId}] Starting durable workflow with ${steps.length} steps.`);

    // Initialize workflow root checkpoint
    const context = {
      workflowId,
      stepResults: {},
      state: { ...initialContext },
      ...initialContext
    };

    await this.checkpoint(workflowId, context, 0, 'started');

    return await this._runSteps(workflowId, steps, context, 0);
  }

  /**
   * Execute steps sequentially from a given stepIndex.
   * @private
   */
  async _runSteps(workflowId, steps, context, startingIndex = 0) {
    const results = context.stepResults || {};

    for (let i = startingIndex; i < steps.length; i++) {
      const stepDef = steps[i];
      const stepFn = typeof stepDef === 'function' ? stepDef : (stepDef.run || stepDef.execute);
      const stepId = typeof stepDef === 'object' && stepDef.id ? stepDef.id : `step_${i + 1}`;
      const stepName = typeof stepDef === 'object' && stepDef.name ? stepDef.name : stepId;
      const idempotentKey = typeof stepDef === 'object' && stepDef.idempotentKey ? stepDef.idempotentKey : stepId;

      // Check Idempotency: Has this step already produced a result in a previous run?
      if (results[idempotentKey] !== undefined) {
        log.info(`[Workflow: ${workflowId}] Step ${i + 1} (${stepName}) already completed in previous checkpoint. Using cached result.`);
        continue;
      }

      log.info(`[Workflow: ${workflowId}] Running Step ${i + 1}/${steps.length}: "${stepName}"`);

      try {
        const stepContext = {
          ...context,
          stepIndex: i + 1,
          stepId,
          stepName,
        };

        const result = await stepFn(stepContext);

        // Check if step requested an asynchronous pause (human approval / external event)
        if (result && typeof result === 'object' && result.status === 'waiting') {
          const waitFor = result.waitFor || 'external_event';
          log.warn(`[Workflow: ${workflowId}] Step ${i + 1} requested pause: Waiting for "${waitFor}"`);

          context.waitingFor = waitFor;
          context.waitingData = result.resumeData || {};
          context.lastCompletedStep = i;

          await this.checkpoint(workflowId, context, i + 1, 'waiting', result, null, stepId);

          return {
            workflowId,
            status: 'waiting',
            waitFor,
            stepIndex: i + 1,
            stepId,
            context,
            waitingData: result.resumeData || {}
          };
        }

        // Normal successful step completion
        results[idempotentKey] = result;
        context.stepResults = results;
        context.lastCompletedStep = i + 1;

        await this.checkpoint(workflowId, context, i + 1, 'checkpoint', result, null, stepId);
      } catch (err) {
        log.error(`[Workflow: ${workflowId}] Step ${i + 1} (${stepName}) threw error: ${err.message}`);
        await this.checkpoint(workflowId, context, i + 1, 'failed', null, err.message, stepId);

        return {
          workflowId,
          status: 'failed',
          failedStep: i + 1,
          stepId,
          error: err.message,
          context,
          results
        };
      }
    }

    // All steps completed successfully
    log.info(`[Workflow: ${workflowId}] Completed all ${steps.length} steps successfully.`);
    await this.checkpoint(workflowId, context, steps.length, 'completed', results, null, 'final');

    return {
      workflowId,
      status: 'completed',
      context,
      results,
      stepIndex: steps.length
    };
  }

  /**
   * Resume workflow execution from the last valid checkpoint.
   * Ideal for recovering after server restart or supplying external events.
   * 
   * @param {string} workflowId 
   * @param {any} [resumeData=null] - Injected data (e.g. human approval decision or webhook payload)
   * @param {Array<Function|Object>} [steps=null] - Optional override steps array if not registered in memory
   * @returns {Promise<Object>}
   */
  async resume(workflowId, resumeData = null, steps = null) {
    await this.initDb();

    const currentState = await this.getState(workflowId);
    if (!currentState || !currentState.latest) {
      throw new Error(`Cannot resume workflow "${workflowId}": No checkpoints found.`);
    }

    const latest = currentState.latest;
    if (latest.status === 'completed') {
      log.info(`[Workflow: ${workflowId}] Workflow is already completed.`);
      return {
        workflowId,
        status: 'completed',
        context: latest.state,
        results: latest.result || latest.state?.stepResults || {},
        alreadyCompleted: true
      };
    }

    const reg = this.workflowRegistry.get(workflowId);
    const workflowSteps = steps || reg?.steps;

    if (!workflowSteps || !Array.isArray(workflowSteps)) {
      throw new Error(`Cannot resume workflow "${workflowId}": Step definitions not provided or registered.`);
    }

    log.info(`[Workflow: ${workflowId}] Resuming from Step ${latest.step_index} (Previous status: ${latest.status})`);

    const context = { ...latest.state };
    if (resumeData !== null && resumeData !== undefined) {
      context.resumeData = resumeData;
      if (typeof resumeData === 'object') {
        Object.assign(context, resumeData);
      }
    }

    // Determine the next step to execute
    // If previous status was 'waiting', step_index was the step that paused. Advance to next step (step_index).
    let nextIndex = latest.step_index;
    if (latest.status === 'checkpoint') {
      nextIndex = latest.step_index;
    } else if (latest.status === 'failed') {
      // Retry the failed step
      nextIndex = Math.max(0, latest.step_index - 1);
    }

    await this.checkpoint(workflowId, context, nextIndex, 'resumed', { resumeData });
    return await this._runSteps(workflowId, workflowSteps, context, nextIndex);
  }

  /**
   * Revert workflow execution state to a prior step checkpoint.
   * 
   * @param {string} workflowId 
   * @param {number|null} [toStep=null] - Step index to revert to (null reverts to immediately preceding step)
   * @returns {Promise<{ workflowId: string, rolledBackTo: number, state: Object }>}
   */
  async rollback(workflowId, toStep = null) {
    await this.initDb();

    const currentState = await this.getState(workflowId);
    if (!currentState || !currentState.latest) {
      throw new Error(`Cannot rollback workflow "${workflowId}": No checkpoints found.`);
    }

    const checkpoints = currentState.checkpoints;
    const targetStep = toStep !== null ? toStep : Math.max(0, currentState.latest.step_index - 1);

    // Find the checkpoint matching targetStep
    const targetCheckpoint = [...checkpoints].reverse().find(cp => cp.step_index === targetStep);
    if (!targetCheckpoint) {
      throw new Error(`Target step ${targetStep} not found in checkpoint history for workflow ${workflowId}`);
    }

    const restoredState = targetCheckpoint.state;

    // Record rollback event in database
    await this.checkpoint(workflowId, restoredState, targetStep, 'rolled_back', {
      previousStep: currentState.latest.step_index,
      targetStep
    });

    log.warn(`[Workflow: ${workflowId}] Rolled back from step ${currentState.latest.step_index} to step ${targetStep}.`);

    return {
      workflowId,
      rolledBackTo: targetStep,
      state: restoredState
    };
  }

  /**
   * Retrieve the current state and full checkpoint history of a workflow.
   * 
   * @param {string} workflowId 
   * @returns {Promise<{ workflowId: string, latest: Object, checkpoints: Object[], status: string }>}
   */
  async getState(workflowId) {
    await this.initDb();

    let checkpoints = [];

    try {
      const sql = `
        SELECT id, workflow_id, step_index, step_id, status, state, result, error, created_at
        FROM workflow_checkpoints
        WHERE workflow_id = $1
        ORDER BY id ASC;
      `;
      const rows = await dbQuery(sql, [workflowId]);
      checkpoints = rows || [];
    } catch (_) {
      checkpoints = this.memoryCheckpoints.get(workflowId) || [];
    }

    if (checkpoints.length === 0) {
      checkpoints = this.memoryCheckpoints.get(workflowId) || [];
    }

    const latest = checkpoints.length > 0 ? checkpoints[checkpoints.length - 1] : null;

    return {
      workflowId,
      status: latest ? latest.status : 'not_found',
      stepIndex: latest ? latest.step_index : 0,
      latest,
      checkpoints,
    };
  }

  /**
   * List all stored workflows, optionally filtered by current status.
   * 
   * @param {string} [filterStatus=null] 
   * @returns {Promise<Array<{ workflow_id: string, status: string, step_index: number, last_updated: string }>>}
   */
  async listWorkflows(filterStatus = null) {
    await this.initDb();

    try {
      let sql = `
        SELECT DISTINCT ON (workflow_id)
          workflow_id,
          status,
          step_index,
          created_at as last_updated
        FROM workflow_checkpoints
        ORDER BY workflow_id, id DESC;
      `;
      const rows = await dbQuery(sql);

      let list = rows || [];
      if (filterStatus) {
        list = list.filter(w => w.status === filterStatus);
      }
      return list;
    } catch (err) {
      log.warn(`Could not query workflows from database: ${err.message}. Using memory list.`);
      const list = [];
      for (const [wfId, cps] of this.memoryCheckpoints.entries()) {
        const latest = cps[cps.length - 1];
        if (!filterStatus || latest.status === filterStatus) {
          list.push({
            workflow_id: wfId,
            status: latest.status,
            step_index: latest.step_index,
            last_updated: latest.created_at
          });
        }
      }
      return list;
    }
  }

  /**
   * Convenience helper to approve a paused workflow waiting for human approval.
   * 
   * @param {string} workflowId 
   * @param {Object} approvalData 
   * @returns {Promise<Object>}
   */
  async approveWorkflow(workflowId, approvalData = {}) {
    log.info(`[Workflow: ${workflowId}] Human approval provided. Resuming workflow.`);
    return await this.resume(workflowId, { approved: true, approvedAt: new Date().toISOString(), ...approvalData });
  }

  /**
   * Convenience helper to supply external event data to a waiting workflow.
   * 
   * @param {string} workflowId 
   * @param {Object} eventData 
   * @returns {Promise<Object>}
   */
  async provideEvent(workflowId, eventData = {}) {
    log.info(`[Workflow: ${workflowId}] External event data supplied. Resuming workflow.`);
    return await this.resume(workflowId, { event: eventData, eventReceivedAt: new Date().toISOString() });
  }
}
