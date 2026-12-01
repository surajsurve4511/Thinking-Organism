/**
 * Thinking Organism 2.0 — Retina: Observation & Sensory Parsing Engine
 * 
 * Neuroscience Metaphor:
 * The biological retina performs the primary analog-to-digital sensory transduction
 * of the optical world. Through specialized photoreceptors, horizontal contrast networks,
 * and ganglion edge detectors, the retina discards redundant background static and
 * transmits high-salience semantic features to the central thalamocortical networks.
 * In AgentOS, the Retina parses multimodal raw data (DOM trees, terminal execution logs,
 * network API payloads, disk files, and unstructured text) into validated schema objects.
 * 
 * Research Basis:
 * - Sensory Transduction & Receptive Field Filtering (Hubel & Wiesel, 1962)
 * - Information-Theoretic Feature Extraction & Dimensionality Reduction
 * - Runtime Typed Schema Validation (Zod)
 */

import {
  Observer,
  WebObservationSchema,
  TerminalObservationSchema,
  EntityExtractionSchema,
  ContentClassificationSchema,
} from './observer.js';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('RETINA:CORE');

/**
 * Unified Retina Sensory Subsystem
 */
export class Retina {
  /**
   * @param {Object} [options]
   */
  constructor(options = {}) {
    this.observer = new Observer(options);
    log.info('Retina sensory transduction engine initialized.');
  }

  /**
   * Observe a web page.
   * 
   * @param {string} url 
   * @param {Object} [options] 
   * @returns {Promise<Object>}
   */
  async observeWebPage(url, options) {
    return await this.observer.observeWebPage(url, options);
  }

  /**
   * Observe an API response.
   * 
   * @param {any} response 
   * @returns {Object}
   */
  observeAPIResponse(response) {
    return this.observer.observeAPIResponse(response);
  }

  /**
   * Observe shell / terminal output.
   * 
   * @param {string|Object} output 
   * @param {number} [exitCode=0] 
   * @returns {Object}
   */
  observeTerminalOutput(output, exitCode = 0) {
    return this.observer.observeTerminalOutput(output, exitCode);
  }

  /**
   * Observe a local file.
   * 
   * @param {string} filePath 
   * @returns {Promise<Object>}
   */
  async observeFile(filePath) {
    return await this.observer.observeFile(filePath);
  }

  /**
   * Extract entities from text.
   * 
   * @param {string} text 
   * @returns {Object}
   */
  extractEntities(text) {
    return this.observer.extractEntities(text);
  }

  /**
   * Classify text content type.
   * 
   * @param {string} text 
   * @returns {Object}
   */
  classifyContent(text) {
    return this.observer.classifyContent(text);
  }
}

export {
  Observer,
  WebObservationSchema,
  TerminalObservationSchema,
  EntityExtractionSchema,
  ContentClassificationSchema,
};

export default Retina;
