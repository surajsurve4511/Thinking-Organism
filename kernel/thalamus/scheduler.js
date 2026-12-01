/**
 * Thinking Organism 2.0 — Thalamus: Priority Task Scheduler
 * 
 * Neuroscience Metaphor:
 * The Thalamic Reticular Nucleus (TRN) acts as the attentional gatekeeper of the
 * thalamocortical network. It modulates oscillatory rhythms (alpha/gamma synchrony)
 * to allocate cognitive bandwidth, prioritize urgent sensory-motor challenges, and
 * prevent cognitive thrashing by multiplexing tasks into serial and parallel processing
 * streams based on salience and biological survival deadlines.
 * 
 * Research Basis:
 * - Earliest Deadline First (EDF) dynamic priority scheduling (Liu & Layland, 1973)
 * - Multi-Level Feedback Queue with Dynamic Attenuation (MLFQ)
 * - Token-Bucket Rate & Concurrency Limiting
 * - Asynchronous Event-Driven Task Lifecycle Management
 */

import crypto from 'crypto';
import { EventEmitter } from 'events';
import { createLogger } from '../../src/shared/logger.js';
import { ModelRouter } from './router.js';

const log = createLogger('THALAMUS:SCHEDULER');

/**
 * TaskScheduler Class
 * 
 * Manages prioritized, deadline-aware task execution with strict concurrency bounds.
 */
export class TaskScheduler extends EventEmitter {
  /**
   * @param {Object} [options]
   * @param {number} [options.maxConcurrent=5] - Maximum tasks running in parallel
   * @param {ModelRouter} [options.router] - Optional ModelRouter instance for automated execution
   * @param {number} [options.deadlineEscalationWindowMs=60000] - Window inside which priority escalates (default 60s)
   */
  constructor(options = {}) {
    super();
    this.maxConcurrent = Math.max(1, options.maxConcurrent || 5);
    this.router = options.router || new ModelRouter();
    this.deadlineEscalationWindowMs = options.deadlineEscalationWindowMs || 60000;

    // Queue storage
    this.queue = [];
    // Running tasks: Map<taskId, taskRecord>
    this.running = new Map();
    // Task records archive / registry: Map<taskId, taskRecord>
    this.tasks = new Map();

    // Cumulative stats
    this.stats = {
      enqueued: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      totalWaitTimeMs: 0,
      totalExecutionTimeMs: 0,
    };

    this.isProcessing = false;
    log.info(`TaskScheduler initialized with max concurrency: ${this.maxConcurrent}`);
  }

  /**
   * Enqueue a new task into the priority queue.
   * 
   * @param {Object|string|Function} task - Task payload, string prompt, or executable function
   * @param {number} [priority=5] - Priority from 0 (lowest) to 10 (highest)
   * @param {Date|number|null} [deadline=null] - Optional completion deadline
   * @returns {string} Unique taskId
   */
  enqueue(task, priority = 5, deadline = null) {
    const taskId = `task_${crypto.randomUUID()}`;
    const clampedPriority = Math.max(0, Math.min(10, Math.round(Number(priority) || 5)));
    const deadlineMs = deadline instanceof Date ? deadline.getTime() : (typeof deadline === 'number' ? deadline : null);

    const taskRecord = {
      taskId,
      task,
      priority: clampedPriority,
      deadline: deadlineMs,
      status: 'queued',
      enqueuedAt: Date.now(),
      startedAt: null,
      completedAt: null,
      result: null,
      error: null,
      abortController: new AbortController(),
    };

    this.tasks.set(taskId, taskRecord);
    this.queue.push(taskRecord);
    this.stats.enqueued += 1;

    log.info(`Enqueued task "${taskId}" with priority ${clampedPriority}${deadlineMs ? ` (deadline: ${new Date(deadlineMs).toISOString()})` : ''}`);

    // Trigger processing
    this._processNext();
    return taskId;
  }

  /**
   * Dequeue the highest-priority, most time-critical task.
   * Escalates priority if a deadline is approaching or past due.
   * 
   * @returns {Object|null} taskRecord
   */
  dequeue() {
    if (this.queue.length === 0) return null;

    const now = Date.now();

    // Compute effective priority for every queued task
    for (const task of this.queue) {
      let bonus = 0;
      if (task.deadline) {
        const timeRemaining = task.deadline - now;
        if (timeRemaining <= 0) {
          // Deadline expired -> Emergency priority boost
          bonus = 5;
        } else if (timeRemaining < this.deadlineEscalationWindowMs) {
          // Linear escalation as deadline approaches
          const urgency = 1 - (timeRemaining / this.deadlineEscalationWindowMs);
          bonus = Math.ceil(urgency * 4);
        }
      }
      task.effectivePriority = Math.min(10, task.priority + bonus);
    }

    // Sort queue by:
    // 1. effectivePriority descending
    // 2. deadline ascending (nulls last)
    // 3. enqueuedAt ascending (FIFO)
    this.queue.sort((a, b) => {
      if (b.effectivePriority !== a.effectivePriority) {
        return b.effectivePriority - a.effectivePriority;
      }
      if (a.deadline && b.deadline) {
        return a.deadline - b.deadline;
      }
      if (a.deadline && !b.deadline) return -1;
      if (!a.deadline && b.deadline) return 1;
      return a.enqueuedAt - b.enqueuedAt;
    });

    return this.queue.shift();
  }

  /**
   * Execute a single task respecting concurrency limits and error bounds.
   * 
   * @param {Object} taskRecord
   * @returns {Promise<any>}
   */
  async execute(taskRecord) {
    taskRecord.status = 'running';
    taskRecord.startedAt = Date.now();
    this.running.set(taskRecord.taskId, taskRecord);

    const waitTimeMs = taskRecord.startedAt - taskRecord.enqueuedAt;
    this.stats.totalWaitTimeMs += waitTimeMs;

    log.info(`Executing task "${taskRecord.taskId}" (waited ${waitTimeMs}ms). Active running: ${this.running.size}/${this.maxConcurrent}`);
    this.emit('task:started', taskRecord);

    try {
      let executionResult = null;
      const t = taskRecord.task;

      // 1. If task is a callable function: async (context) => result
      if (typeof t === 'function') {
        executionResult = await t({ taskId: taskRecord.taskId, signal: taskRecord.abortController.signal });
      }
      // 2. If task has a run function: { run: async () => ... }
      else if (t && typeof t.run === 'function') {
        executionResult = await t.run({ taskId: taskRecord.taskId, signal: taskRecord.abortController.signal });
      }
      // 3. Otherwise execute through the Thalamus ModelRouter
      else {
        executionResult = await this.router.route(t);
      }

      taskRecord.status = 'completed';
      taskRecord.result = executionResult;
      taskRecord.completedAt = Date.now();
      this.stats.completed += 1;

      const durationMs = taskRecord.completedAt - taskRecord.startedAt;
      this.stats.totalExecutionTimeMs += durationMs;

      log.info(`Task "${taskRecord.taskId}" completed successfully in ${durationMs}ms`);
      this.emit('task:completed', taskRecord);
      return executionResult;
    } catch (err) {
      taskRecord.status = 'failed';
      taskRecord.error = err.message || String(err);
      taskRecord.completedAt = Date.now();
      this.stats.failed += 1;

      log.error(`Task "${taskRecord.taskId}" failed: ${taskRecord.error}`);
      this.emit('task:failed', taskRecord);
      return { error: taskRecord.error };
    } finally {
      this.running.delete(taskRecord.taskId);
      // Trigger execution of subsequent queued tasks
      this._processNext();
    }
  }

  /**
   * Internal scheduler loop: Dispatches available tasks up to maxConcurrent.
   * @private
   */
  _processNext() {
    while (this.running.size < this.maxConcurrent && this.queue.length > 0) {
      const nextTask = this.dequeue();
      if (!nextTask) break;

      // Fire asynchronously without blocking the loop
      this.execute(nextTask).catch(err => {
        log.error(`Unhandled error during scheduler task execution: ${err.message}`);
      });
    }

    if (this.queue.length === 0 && this.running.size === 0) {
      this.emit('drain');
    }
  }

  /**
   * Get the current status of a task by ID.
   * 
   * @param {string} taskId 
   * @returns {'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'not_found'}
   */
  getStatus(taskId) {
    const taskRecord = this.tasks.get(taskId);
    if (!taskRecord) return 'not_found';
    return taskRecord.status;
  }

  /**
   * Get full details for a task by ID.
   * 
   * @param {string} taskId 
   * @returns {Object|null}
   */
  getTask(taskId) {
    return this.tasks.get(taskId) || null;
  }

  /**
   * Cancel a queued or running task.
   * 
   * @param {string} taskId 
   * @returns {boolean} True if successfully cancelled
   */
  cancel(taskId) {
    const taskRecord = this.tasks.get(taskId);
    if (!taskRecord) {
      log.warn(`Cannot cancel task "${taskId}": not found.`);
      return false;
    }

    if (taskRecord.status === 'completed' || taskRecord.status === 'failed') {
      log.warn(`Cannot cancel task "${taskId}": already ${taskRecord.status}.`);
      return false;
    }

    if (taskRecord.status === 'queued') {
      const idx = this.queue.findIndex(t => t.taskId === taskId);
      if (idx !== -1) {
        this.queue.splice(idx, 1);
      }
    } else if (taskRecord.status === 'running') {
      taskRecord.abortController.abort();
      this.running.delete(taskId);
    }

    taskRecord.status = 'cancelled';
    taskRecord.completedAt = Date.now();
    this.stats.cancelled += 1;

    log.warn(`Cancelled task "${taskId}".`);
    this.emit('task:cancelled', taskRecord);

    this._processNext();
    return true;
  }

  /**
   * Returns real-time queue metrics and throughput statistics.
   * 
   * @returns {{ queueLength: number, running: number, completed: number, failed: number, cancelled: number, avgWaitTimeMs: number }}
   */
  getQueueStats() {
    const totalFinished = this.stats.completed + this.stats.failed;
    const avgWaitTimeMs = totalFinished > 0 ? Math.round(this.stats.totalWaitTimeMs / totalFinished) : 0;

    return {
      queueLength: this.queue.length,
      running: this.running.size,
      completed: this.stats.completed,
      failed: this.stats.failed,
      cancelled: this.stats.cancelled,
      avgWaitTimeMs,
    };
  }

  /**
   * Wait for a specific task to complete or fail.
   * 
   * @param {string} taskId 
   * @param {number} [timeoutMs=30000]
   * @returns {Promise<any>}
   */
  async waitFor(taskId, timeoutMs = 30000) {
    const taskRecord = this.tasks.get(taskId);
    if (!taskRecord) throw new Error(`Task ${taskId} does not exist`);

    if (taskRecord.status === 'completed') return taskRecord.result;
    if (taskRecord.status === 'failed') throw new Error(taskRecord.error);
    if (taskRecord.status === 'cancelled') throw new Error('Task was cancelled');

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error(`Timeout waiting for task ${taskId}`));
      }, timeoutMs);

      const onCompleted = (record) => {
        if (record.taskId === taskId) {
          cleanup();
          resolve(record.result);
        }
      };

      const onFailed = (record) => {
        if (record.taskId === taskId) {
          cleanup();
          reject(new Error(record.error));
        }
      };

      const onCancelled = (record) => {
        if (record.taskId === taskId) {
          cleanup();
          reject(new Error('Task was cancelled'));
        }
      };

      const cleanup = () => {
        clearTimeout(timeout);
        this.off('task:completed', onCompleted);
        this.off('task:failed', onFailed);
        this.off('task:cancelled', onCancelled);
      };

      this.on('task:completed', onCompleted);
      this.on('task:failed', onFailed);
      this.on('task:cancelled', onCancelled);
    });
  }
}
