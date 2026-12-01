/**
 * Thinking Organism 2.0 — Basal Ganglia: Durable Execution & Procedural Memory Routines
 * 
 * Neuroscience Metaphor:
 * The Basal Ganglia coordinates the execution of learned behavioral sequences (habits).
 * It translates abstract cognitive goals formulated by the frontal cortex into concrete,
 * uninterrupted motor subroutines. By utilizing dopamine signals to register completion
 * states (reinforcement checkpoints), the basal ganglia prevents behavioral disruption
 * amidst environmental shifts. In AgentOS, this module provides non-volatile, crash-resilient
 * workflow execution, automated checkpointing, rollback, and human-in-the-loop gating.
 * 
 * Research Basis:
 * - Striatal gating and habit formation (Graybiel, 2008)
 * - Temporal / SAGAS distributed durable state engine paradigms
 * - Idempotent replay and crash recovery for autonomous agent workflows
 */

import { DurableExecutor } from './durable-executor.js';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('BASAL_GANGLIA:CORE');

/**
 * Singleton or factory instantiation for Basal Ganglia subsystem.
 */
export class BasalGanglia {
  /**
   * @param {Object} [options]
   */
  constructor(options = {}) {
    this.executor = new DurableExecutor(options);
    log.info('Basal Ganglia durable execution subsystem initialized.');
  }

  /**
   * Start a multi-step durable workflow.
   * 
   * @param {string} workflowId 
   * @param {Array<Function|Object>} steps 
   * @param {Object} [initialContext={}] 
   * @returns {Promise<Object>}
   */
  async startWorkflow(workflowId, steps, initialContext = {}) {
    return await this.executor.startWorkflow(workflowId, steps, initialContext);
  }

  /**
   * Resume an existing or interrupted workflow.
   * 
   * @param {string} workflowId 
   * @param {any} [resumeData] 
   * @param {Array} [steps] 
   * @returns {Promise<Object>}
   */
  async resume(workflowId, resumeData, steps) {
    return await this.executor.resume(workflowId, resumeData, steps);
  }

  /**
   * Rollback workflow to previous step.
   * 
   * @param {string} workflowId 
   * @param {number|null} [toStep] 
   * @returns {Promise<Object>}
   */
  async rollback(workflowId, toStep) {
    return await this.executor.rollback(workflowId, toStep);
  }

  /**
   * Get workflow state and checkpoint history.
   * 
   * @param {string} workflowId 
   * @returns {Promise<Object>}
   */
  async getState(workflowId) {
    return await this.executor.getState(workflowId);
  }

  /**
   * List workflows.
   * 
   * @param {string} [status] 
   * @returns {Promise<Array>}
   */
  async listWorkflows(status) {
    return await this.executor.listWorkflows(status);
  }

  /**
   * Approve a waiting workflow.
   * 
   * @param {string} workflowId 
   * @param {Object} approvalData 
   * @returns {Promise<Object>}
   */
  async approveWorkflow(workflowId, approvalData) {
    return await this.executor.approveWorkflow(workflowId, approvalData);
  }

  /**
   * Provide external event to waiting workflow.
   * 
   * @param {string} workflowId 
   * @param {Object} eventData 
   * @returns {Promise<Object>}
   */
  async provideEvent(workflowId, eventData) {
    return await this.executor.provideEvent(workflowId, eventData);
  }
}

export {
  DurableExecutor,
};

export default BasalGanglia;
