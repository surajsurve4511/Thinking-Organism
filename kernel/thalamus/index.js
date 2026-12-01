/**
 * Thinking Organism 2.0 — Thalamus: Routing, Scheduling & Sensory Relay
 * 
 * Neuroscience Metaphor:
 * The Thalamus acts as the brain's central relay station and rhythmic pacemaker.
 * It gates, filters, and prioritizes signals traveling between subcortical structures
 * and the cerebral cortex. In AgentOS, the Thalamus dynamically balances cognitive load,
 * selects the optimal LLM or compiled tool for any given task complexity (ModelRouter),
 * and sequences asynchronous execution streams with priority and deadline constraints (TaskScheduler).
 * 
 * Research Basis:
 * - Thalamocortical resonance and attentional gating (Llinás, 1988)
 * - Earliest Deadline First (EDF) dynamic real-time scheduling
 * - Mixture of Agents (MoA) & LLM Cascade Optimization (FrugalGPT)
 */

import { ModelRouter, MODEL_CATALOG } from './router.js';
import { TaskScheduler } from './scheduler.js';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('THALAMUS:CORE');

/**
 * Unified Thalamus Subsystem
 */
export class Thalamus {
  /**
   * @param {Object} [options]
   * @param {number} [options.maxConcurrent=5] - Scheduler concurrency bound
   * @param {Object} [options.modelCatalog] - Custom model catalog
   * @param {string} [options.defaultProvider='google'] - Default LLM provider
   */
  constructor(options = {}) {
    this.router = new ModelRouter({
      customCatalog: options.modelCatalog,
      defaultProvider: options.defaultProvider
    });

    this.scheduler = new TaskScheduler({
      maxConcurrent: options.maxConcurrent || 5,
      router: this.router
    });

    log.info('Thalamus relay & scheduling hub initialized.');
  }

  /**
   * Route and execute a task through the ModelRouter immediately.
   * 
   * @param {string|Object} task 
   * @param {Object} [options] 
   * @returns {Promise<Object>}
   */
  async route(task, options = {}) {
    return await this.router.route(task, options);
  }

  /**
   * Enqueue a task to be processed asynchronously by the scheduler.
   * 
   * @param {string|Object|Function} task 
   * @param {number} [priority=5] 
   * @param {Date|number|null} [deadline=null] 
   * @returns {string} taskId
   */
  enqueue(task, priority = 5, deadline = null) {
    return this.scheduler.enqueue(task, priority, deadline);
  }

  /**
   * Wait for a scheduled task to complete.
   * 
   * @param {string} taskId 
   * @param {number} [timeoutMs=30000] 
   * @returns {Promise<any>}
   */
  async waitFor(taskId, timeoutMs = 30000) {
    return await this.scheduler.waitFor(taskId, timeoutMs);
  }

  /**
   * Classify cognitive complexity of a task.
   * 
   * @param {string|Object} task 
   * @returns {'trivial' | 'simple' | 'moderate' | 'complex' | 'critical'}
   */
  classifyComplexity(task) {
    return this.router.classifyComplexity(task);
  }

  /**
   * Select optimal model without executing.
   * 
   * @param {string|Object} task 
   * @param {Object} [options] 
   * @returns {Object}
   */
  selectModel(task, options = {}) {
    return this.router.selectModel(task, options);
  }

  /**
   * Get queue and router stats.
   * 
   * @returns {{ queue: Object, routerStats: Object }}
   */
  getStats() {
    return {
      queue: this.scheduler.getQueueStats(),
      models: Object.fromEntries(this.router.stats),
    };
  }

  /**
   * Cancel a task.
   * 
   * @param {string} taskId 
   * @returns {boolean}
   */
  cancel(taskId) {
    return this.scheduler.cancel(taskId);
  }
}

export {
  ModelRouter,
  TaskScheduler,
  MODEL_CATALOG,
};

export default Thalamus;
