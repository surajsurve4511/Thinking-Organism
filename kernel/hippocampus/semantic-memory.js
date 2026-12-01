/**
 * Semantic Memory — Knowledge Graph & Persistent Factual Store
 * 
 * @module kernel/hippocampus/semantic-memory
 * 
 * Neuroscience Metaphor:
 * Modeled after mammalian neocortical semantic networks (anterior temporal lobe semantic
 * hubs, declarative factual memory consolidation where episodic temporal markers are
 * abstracted away into enduring relational concepts). Represents enduring knowledge
 * structured as subject-predicate-object triples with Bayesian belief confidences,
 * associative spreading activation, and contradiction resolution.
 * 
 * Research Basis:
 * - Collins, A. M., & Loftus, E. F. (1975). A spreading-activation theory of semantic processing.
 * - Gardenfors, P. (1988). Knowledge in Flux: Modeling the Dynamics of Epistemic States.
 * - Doyle, J. (1979). A truth maintenance system. Artificial Intelligence.
 * - Singhal, A. (2012). Introducing the Knowledge Graph: things, not strings.
 */

import { z } from 'zod';
import { dbQuery } from '../../src/shared/db.js';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('HIPPOCAMPUS:SEMANTIC');

/**
 * Zod schema for semantic fact validation.
 */
export const SemanticFactInputSchema = z.object({
  subject: z.string().min(1).trim(),
  predicate: z.string().min(1).trim(),
  object: z.string().min(1).trim(),
  confidence: z.number().min(0.0).max(1.0).default(1.0),
  source: z.string().default('direct_observation'),
  evidence: z.any().optional().default([]),
  category: z.string().default('general')
});

/**
 * SemanticMemory Class
 * 
 * Persistent knowledge graph of facts with confidence weights,
 * in-memory multi-hop associative traversal, and contradiction resolution.
 */
export class SemanticMemory {
  /**
   * Initializes Semantic Memory.
   * 
   * @param {Object} [options]
   * @param {number} [options.autoResolveMargin=0.2] - Confidence difference required to auto-resolve conflicts
   * @param {number} [options.minTraversalConfidence=0.2] - Default confidence floor for graph spreading activation
   */
  constructor(options = {}) {
    this.autoResolveMargin = options.autoResolveMargin ?? 0.2;
    this.minTraversalConfidence = options.minTraversalConfidence ?? 0.2;
    this.schemaInitialized = false;

    /**
     * In-memory adjacency list for sub-millisecond multi-hop graph traversal.
     * Maps normalized entity -> Array<{ target, predicate, factId, confidence, direction }>
     * @type {Map<string, Array<Object>>}
     */
    this.graph = new Map();

    log.info('Semantic Memory subsystem instantiated');
  }

  /**
   * Initializes the database table and loads existing facts into the in-memory graph.
   * 
   * @returns {Promise<{ success: boolean, error?: string }>}
   */
  async initSchema() {
    try {
      const statements = [
        `CREATE TABLE IF NOT EXISTS semantic_facts (
          id SERIAL PRIMARY KEY,
          subject TEXT NOT NULL,
          predicate TEXT NOT NULL,
          object TEXT NOT NULL,
          confidence FLOAT NOT NULL DEFAULT 1.0,
          source TEXT DEFAULT 'direct_observation',
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          evidence JSONB DEFAULT '[]'::jsonb,
          status TEXT DEFAULT 'active',
          category TEXT DEFAULT 'general'
        )`,
        `CREATE INDEX IF NOT EXISTS idx_semantic_subject 
          ON semantic_facts(LOWER(subject))`,
        `CREATE INDEX IF NOT EXISTS idx_semantic_predicate 
          ON semantic_facts(LOWER(predicate))`,
        `CREATE INDEX IF NOT EXISTS idx_semantic_object 
          ON semantic_facts(LOWER(object))`,
        `CREATE INDEX IF NOT EXISTS idx_semantic_spo 
          ON semantic_facts(LOWER(subject), LOWER(predicate), LOWER(object))`
      ];

      for (const stmt of statements) {
        await dbQuery(stmt);
      }

      this.schemaInitialized = true;

      // Warm up in-memory graph cache from existing active facts
      await this.rebuildInMemoryGraph();

      log.info('Semantic Memory database schema verified and in-memory graph loaded');
      return { success: true };
    } catch (err) {
      log.error(`Failed to initialize semantic memory schema: ${err.message}`, { error: err.stack });
      return { success: false, error: err.message };
    }
  }

  /**
   * Rebuilds the in-memory graph adjacency index from active database records.
   * @private
   */
  async rebuildInMemoryGraph() {
    try {
      const rows = await dbQuery(`
        SELECT id, subject, predicate, object, confidence, status
        FROM semantic_facts
        WHERE status = 'active' AND confidence >= $1;
      `, [this.minTraversalConfidence]);

      this.graph.clear();

      for (const row of rows) {
        this.addGraphEdge(row.id, row.subject, row.predicate, row.object, row.confidence);
      }

      log.debug(`Rebuilt in-memory semantic graph: ${this.graph.size} entities indexed`);
    } catch (err) {
      log.warn(`Could not warm in-memory graph: ${err.message}`);
    }
  }

  /**
   * Adds an edge into the in-memory bidirectional adjacency graph.
   * @private
   */
  addGraphEdge(factId, subject, predicate, object, confidence) {
    const sNorm = subject.toLowerCase().trim();
    const oNorm = object.toLowerCase().trim();

    // Outgoing edge from subject
    if (!this.graph.has(sNorm)) this.graph.set(sNorm, []);
    this.graph.get(sNorm).push({
      target: object.trim(),
      targetNorm: oNorm,
      predicate: predicate.trim(),
      factId,
      confidence,
      direction: 'out'
    });

    // Incoming edge to object
    if (!this.graph.has(oNorm)) this.graph.set(oNorm, []);
    this.graph.get(oNorm).push({
      target: subject.trim(),
      targetNorm: sNorm,
      predicate: predicate.trim(),
      factId,
      confidence,
      direction: 'in'
    });
  }

  /**
   * Ensures the database schema and graph index are initialized.
   * @private
   */
  async ensureSchema() {
    if (!this.schemaInitialized) {
      await this.initSchema();
    }
  }

  /**
   * Adds a factual knowledge triple (Subject, Predicate, Object) into semantic memory.
   * If the triple exists, updates confidence and appends evidence.
   * If a contradictory fact is detected, performs contradiction evaluation.
   * 
   * @param {string} subject - Subject entity (e.g. 'Stripe', 'UserEmail')
   * @param {string} predicate - Relational predicate (e.g. 'requires_auth', 'has_preferred_channel')
   * @param {string} object - Object value or entity (e.g. 'BearerToken', 'WhatsApp')
   * @param {number} [confidence=1.0] - Belief confidence score (0.0 to 1.0)
   * @param {string} [source='direct_observation'] - Provenance attribution
   * @param {any} [evidence=null] - Supporting evidence note, snippet, or trace
   * @param {string} [category='general'] - Domain classification category
   * @returns {Promise<{ success: boolean, factId?: number, action?: string, fact?: Object, error?: string }>}
   */
  async addFact(subject, predicate, object, confidence = 1.0, source = 'direct_observation', evidence = null, category = 'general') {
    try {
      await this.ensureSchema();

      const parsed = SemanticFactInputSchema.safeParse({
        subject,
        predicate,
        object,
        confidence,
        source,
        evidence: evidence ? [evidence] : [],
        category
      });

      if (!parsed.success) {
        return {
          success: false,
          error: `Invalid fact payload: ${parsed.error.issues.map(i => i.message).join(', ')}`
        };
      }

      const f = parsed.data;
      const sTrim = f.subject.trim();
      const pTrim = f.predicate.trim();
      const oTrim = f.object.trim();

      // Check for exact matching fact (same subject, predicate, object)
      const existingRows = await dbQuery(`
        SELECT id, subject, predicate, object, confidence, evidence, status
        FROM semantic_facts
        WHERE LOWER(subject) = LOWER($1)
          AND LOWER(predicate) = LOWER($2)
          AND LOWER(object) = LOWER($3)
        LIMIT 1;
      `, [sTrim, pTrim, oTrim]);

      if (existingRows && existingRows.length > 0) {
        const existing = existingRows[0];
        // Reinforce belief confidence via Bayesian-inspired asymptotic update
        const updatedConfidence = Math.min(1.0, existing.confidence + (1.0 - existing.confidence) * 0.2);
        
        let existingEvidence = [];
        if (Array.isArray(existing.evidence)) {
          existingEvidence = existing.evidence;
        } else if (typeof existing.evidence === 'string') {
          try { existingEvidence = JSON.parse(existing.evidence); } catch (_) {}
        }

        if (evidence) {
          existingEvidence.push({
            timestamp: new Date().toISOString(),
            source: f.source,
            note: evidence
          });
        }

        await dbQuery(`
          UPDATE semantic_facts
          SET confidence = $1, evidence = $2, updated_at = NOW(), status = 'active'
          WHERE id = $3;
        `, [updatedConfidence, JSON.stringify(existingEvidence), existing.id]);

        // Update in-memory graph edge
        this.addGraphEdge(existing.id, sTrim, pTrim, oTrim, updatedConfidence);

        log.debug(`Reinforced existing fact #${existing.id} confidence to ${updatedConfidence.toFixed(2)}`);

        return {
          success: true,
          factId: existing.id,
          action: 'reinforced',
          fact: {
            id: existing.id,
            subject: sTrim,
            predicate: pTrim,
            object: oTrim,
            confidence: updatedConfidence,
            status: 'active'
          }
        };
      }

      // Check for potential contradictions: same subject and predicate with different object
      const conflictingRows = await dbQuery(`
        SELECT id, subject, predicate, object, confidence, evidence, status
        FROM semantic_facts
        WHERE LOWER(subject) = LOWER($1)
          AND LOWER(predicate) = LOWER($2)
          AND LOWER(object) != LOWER($3)
          AND status = 'active'
        LIMIT 1;
      `, [sTrim, pTrim, oTrim]);

      let initialStatus = 'active';

      if (conflictingRows && conflictingRows.length > 0) {
        const existingConflict = conflictingRows[0];
        log.warn(`Detected potential contradiction: [${sTrim} ${pTrim} ${oTrim}] vs existing [${existingConflict.subject} ${existingConflict.predicate} ${existingConflict.object}]`);

        const conflictResolution = await this.resolveContradiction(existingConflict, {
          subject: sTrim,
          predicate: pTrim,
          object: oTrim,
          confidence: f.confidence,
          evidence: f.evidence
        });

        if (conflictResolution.success && conflictResolution.resolution === 'auto_resolved') {
          if (conflictResolution.winner === existingConflict) {
            // Existing fact won; insert new candidate as deprecated
            initialStatus = 'deprecated';
          } else {
            // New fact won; deprecate existing
            await dbQuery(`UPDATE semantic_facts SET status = 'deprecated', updated_at = NOW() WHERE id = $1;`, [existingConflict.id]);
          }
        } else if (conflictResolution.resolution === 'disputed') {
          // Flag both as disputed
          initialStatus = 'disputed';
          await dbQuery(`UPDATE semantic_facts SET status = 'disputed', updated_at = NOW() WHERE id = $1;`, [existingConflict.id]);
        }
      }

      // Insert new fact
      const initialEvidence = evidence ? [{ timestamp: new Date().toISOString(), source: f.source, note: evidence }] : [];

      const insertSql = `
        INSERT INTO semantic_facts (
          subject, predicate, object, confidence, source, evidence, status, category
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id, subject, predicate, object, confidence, status, created_at;
      `;

      const insertRows = await dbQuery(insertSql, [
        sTrim,
        pTrim,
        oTrim,
        f.confidence,
        f.source,
        JSON.stringify(initialEvidence),
        initialStatus,
        f.category
      ]);

      const inserted = insertRows[0];

      if (initialStatus === 'active') {
        this.addGraphEdge(inserted.id, sTrim, pTrim, oTrim, f.confidence);
      }

      log.info(`Added semantic fact #${inserted.id} [${sTrim} -(${pTrim})-> ${oTrim}] (confidence: ${f.confidence}, status: ${initialStatus})`);

      return {
        success: true,
        factId: inserted.id,
        action: 'created',
        fact: inserted
      };
    } catch (err) {
      log.error(`Failed to add semantic fact: ${err.message}`, { error: err.stack });
      return { success: false, error: err.message };
    }
  }

  /**
   * Queries facts using pattern matching over knowledge triples (?subject, ?predicate, ?object).
   * 
   * @param {string} [subject=null] - Subject pattern filter
   * @param {string} [predicate=null] - Predicate pattern filter
   * @param {string} [object=null] - Object pattern filter
   * @param {Object} [options={}] - Query options
   * @param {number} [options.minConfidence=0.0] - Minimum confidence threshold
   * @param {string} [options.status='active'] - Status filter ('active', 'disputed', 'all')
   * @param {string} [options.category=null] - Category filter
   * @param {number} [options.limit=100] - Result limit
   * @returns {Promise<{ success: boolean, facts?: Object[], count?: number, error?: string }>}
   */
  async queryFacts(subject = null, predicate = null, object = null, options = {}) {
    try {
      await this.ensureSchema();

      const {
        minConfidence = 0.0,
        status = 'active',
        category = null,
        limit = 100
      } = options;

      const conditions = [];
      const params = [];

      if (subject) {
        params.push(subject.trim());
        conditions.push(`LOWER(subject) = LOWER($${params.length})`);
      }

      if (predicate) {
        params.push(predicate.trim());
        conditions.push(`LOWER(predicate) = LOWER($${params.length})`);
      }

      if (object) {
        params.push(object.trim());
        conditions.push(`LOWER(object) = LOWER($${params.length})`);
      }

      if (minConfidence > 0) {
        params.push(minConfidence);
        conditions.push(`confidence >= $${params.length}`);
      }

      if (status && status !== 'all') {
        params.push(status);
        conditions.push(`status = $${params.length}`);
      }

      if (category) {
        params.push(category);
        conditions.push(`category = $${params.length}`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      params.push(limit);

      const querySql = `
        SELECT id, subject, predicate, object, confidence, source, evidence, status, category, updated_at
        FROM semantic_facts
        ${whereClause}
        ORDER BY confidence DESC, updated_at DESC
        LIMIT $${params.length};
      `;

      const rows = await dbQuery(querySql, params);

      return {
        success: true,
        facts: rows || [],
        count: rows ? rows.length : 0
      };
    } catch (err) {
      log.error(`Semantic fact query error: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Traverses the knowledge graph N hops out from an entity via in-memory spreading activation.
   * Returns discovered associative nodes, connecting edges, and traversal paths.
   * 
   * @param {string} entity - Origin entity name to traverse from
   * @param {number} [depth=2] - Maximum hops (1 = direct connections, 2 = 2 hops, max 5)
   * @param {Object} [options={}] - Traversal options
   * @param {number} [options.minConfidence=0.2] - Confidence threshold for traversed edges
   * @param {number} [options.maxNodes=50] - Maximum nodes to discover
   * @param {'both'|'outgoing'|'incoming'} [options.direction='both'] - Edge traversal direction
   * @returns {Promise<{ success: boolean, entity: string, depth: number, nodes?: Object[], edges?: Object[], paths?: Object[], error?: string }>}
   */
  async findRelated(entity, depth = 2, options = {}) {
    try {
      await this.ensureSchema();

      if (!entity || typeof entity !== 'string') {
        return { success: false, entity: '', depth: 0, error: 'Entity string required' };
      }

      const startEntity = entity.trim();
      const startNorm = startEntity.toLowerCase();
      const maxHops = Math.min(5, Math.max(1, depth));
      const minConfidence = options.minConfidence ?? this.minTraversalConfidence;
      const maxNodes = options.maxNodes ?? 50;
      const direction = options.direction ?? 'both';

      const visited = new Set([startNorm]);
      const discoveredNodes = [];
      const discoveredEdges = [];
      const traversalPaths = [];

      // Queue items: { entity, entityNorm, currentDepth, path: [{ entity, predicate }], cumulativeConfidence }
      const queue = [{
        entity: startEntity,
        entityNorm: startNorm,
        currentDepth: 0,
        path: [startEntity],
        cumulativeConfidence: 1.0
      }];

      while (queue.length > 0) {
        const current = queue.shift();

        if (current.currentDepth >= maxHops) {
          continue;
        }

        const adjacentEdges = this.graph.get(current.entityNorm) || [];

        for (const edge of adjacentEdges) {
          if (edge.confidence < minConfidence) continue;

          // Check direction filter
          if (direction === 'outgoing' && edge.direction !== 'out') continue;
          if (direction === 'incoming' && edge.direction !== 'in') continue;

          const targetNorm = edge.targetNorm;
          const isTargetVisited = visited.has(targetNorm);

          // Record edge
          discoveredEdges.push({
            from: current.entity,
            to: edge.target,
            predicate: edge.predicate,
            confidence: edge.confidence,
            direction: edge.direction,
            factId: edge.factId
          });

          const newCumulativeConfidence = Number((current.cumulativeConfidence * edge.confidence).toFixed(4));
          const newPath = [...current.path, `(${edge.predicate})`, edge.target];

          traversalPaths.push({
            target: edge.target,
            depth: current.currentDepth + 1,
            path: newPath,
            pathConfidence: newCumulativeConfidence
          });

          if (!isTargetVisited) {
            visited.add(targetNorm);

            discoveredNodes.push({
              entity: edge.target,
              depth: current.currentDepth + 1,
              confidence: edge.confidence,
              pathConfidence: newCumulativeConfidence
            });

            if (discoveredNodes.length >= maxNodes) {
              break;
            }

            queue.push({
              entity: edge.target,
              entityNorm: targetNorm,
              currentDepth: current.currentDepth + 1,
              path: [...current.path, edge.target],
              cumulativeConfidence: newCumulativeConfidence
            });
          }
        }

        if (discoveredNodes.length >= maxNodes) {
          break;
        }
      }

      log.info(`Graph traversal from "${startEntity}" (depth ${maxHops}): discovered ${discoveredNodes.length} nodes, ${discoveredEdges.length} edges`);

      return {
        success: true,
        entity: startEntity,
        depth: maxHops,
        nodes: discoveredNodes,
        edges: discoveredEdges,
        paths: traversalPaths
      };
    } catch (err) {
      log.error(`Semantic graph traversal error: ${err.message}`, { error: err.stack });
      return { success: false, entity, depth, error: err.message };
    }
  }

  /**
   * Updates belief strength and evidence for an existing fact.
   * 
   * @param {number} factId - The fact ID to update
   * @param {number} newConfidence - New confidence level (0.0 to 1.0)
   * @param {any} [evidence=null] - Additional evidence note or structure
   * @returns {Promise<{ success: boolean, factId?: number, oldConfidence?: number, newConfidence?: number, fact?: Object, error?: string }>}
   */
  async updateConfidence(factId, newConfidence, evidence = null) {
    try {
      await this.ensureSchema();

      const clampedConfidence = Math.max(0.0, Math.min(1.0, Number(newConfidence)));

      const rows = await dbQuery(`
        SELECT id, subject, predicate, object, confidence, evidence, status
        FROM semantic_facts
        WHERE id = $1;
      `, [factId]);

      if (!rows || rows.length === 0) {
        return { success: false, error: `Fact #${factId} not found` };
      }

      const fact = rows[0];
      const oldConfidence = fact.confidence;

      let evidenceArray = [];
      if (Array.isArray(fact.evidence)) {
        evidenceArray = fact.evidence;
      } else if (typeof fact.evidence === 'string') {
        try { evidenceArray = JSON.parse(fact.evidence); } catch (_) {}
      }

      if (evidence) {
        evidenceArray.push({
          timestamp: new Date().toISOString(),
          confidenceUpdate: { from: oldConfidence, to: clampedConfidence },
          evidence
        });
      }

      const updateSql = `
        UPDATE semantic_facts
        SET confidence = $1, evidence = $2, updated_at = NOW()
        WHERE id = $3
        RETURNING id, subject, predicate, object, confidence, status, updated_at;
      `;

      const updatedRows = await dbQuery(updateSql, [
        clampedConfidence,
        JSON.stringify(evidenceArray),
        factId
      ]);

      // Rebuild affected in-memory edge
      this.addGraphEdge(factId, fact.subject, fact.predicate, fact.object, clampedConfidence);

      log.info(`Updated fact #${factId} confidence from ${oldConfidence} to ${clampedConfidence}`);

      return {
        success: true,
        factId,
        oldConfidence,
        newConfidence: clampedConfidence,
        fact: updatedRows[0]
      };
    } catch (err) {
      log.error(`Failed to update confidence on fact #${factId}: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Resolves contradictions between two conflicting facts.
   * Compares confidence scores and evidence weight.
   * Auto-resolves if difference exceeds autoResolveMargin, otherwise flags as disputed.
   * 
   * @param {Object|number} factA - First fact object or ID
   * @param {Object|number} factB - Second fact object or ID
   * @returns {Promise<{ success: boolean, resolution: 'auto_resolved'|'disputed', winner?: Object|null, loser?: Object|null, margin?: number, reasoning: string, error?: string }>}
   */
  async resolveContradiction(factA, factB) {
    try {
      await this.ensureSchema();

      let a = factA;
      let b = factB;

      if (typeof factA === 'number') {
        const rowsA = await dbQuery(`SELECT * FROM semantic_facts WHERE id = $1;`, [factA]);
        a = rowsA[0];
      }

      if (typeof factB === 'number') {
        const rowsB = await dbQuery(`SELECT * FROM semantic_facts WHERE id = $1;`, [factB]);
        b = rowsB[0];
      }

      if (!a || !b) {
        return {
          success: false,
          resolution: 'disputed',
          reasoning: 'One or both facts could not be resolved from inputs',
          error: 'Fact not found'
        };
      }

      const confA = Number(a.confidence) || 0.5;
      const confB = Number(b.confidence) || 0.5;
      const diff = Math.abs(confA - confB);

      // Check evidence depth
      const countEvidence = (obj) => {
        if (Array.isArray(obj.evidence)) return obj.evidence.length;
        if (typeof obj.evidence === 'string') {
          try { return JSON.parse(obj.evidence).length; } catch (_) {}
        }
        return 0;
      };

      const evCountA = countEvidence(a);
      const evCountB = countEvidence(b);

      if (diff >= this.autoResolveMargin) {
        const winner = confA > confB ? a : b;
        const loser = confA > confB ? b : a;

        const reasoning = `Auto-resolved: Winner [${winner.subject} ${winner.predicate} ${winner.object}] has significantly higher confidence (${Math.max(confA, confB)}) vs (${Math.min(confA, confB)}, margin: ${diff.toFixed(2)} >= ${this.autoResolveMargin}).`;

        log.info(`Contradiction auto-resolved: ${reasoning}`);

        return {
          success: true,
          resolution: 'auto_resolved',
          winner,
          loser,
          margin: Number(diff.toFixed(2)),
          reasoning
        };
      } else {
        // Tie-break with evidence counts if significant
        if (Math.abs(evCountA - evCountB) >= 2) {
          const winner = evCountA > evCountB ? a : b;
          const loser = evCountA > evCountB ? b : a;
          const reasoning = `Auto-resolved by empirical evidence count: [${winner.subject} ${winner.predicate} ${winner.object}] has ${Math.max(evCountA, evCountB)} evidence traces vs ${Math.min(evCountA, evCountB)}.`;

          log.info(`Contradiction auto-resolved via evidence: ${reasoning}`);

          return {
            success: true,
            resolution: 'auto_resolved',
            winner,
            loser,
            margin: Number(diff.toFixed(2)),
            reasoning
          };
        }

        const reasoning = `Disputed: Facts [${a.subject} ${a.predicate} ${a.object}] (conf: ${confA}) and [${b.subject} ${b.predicate} ${b.object}] (conf: ${confB}) have close confidence delta (${diff.toFixed(2)} < margin ${this.autoResolveMargin}) and similar evidence depth. Flagged for review.`;

        log.warn(`Contradiction flagged as disputed: ${reasoning}`);

        return {
          success: true,
          resolution: 'disputed',
          winner: null,
          loser: null,
          margin: Number(diff.toFixed(2)),
          reasoning
        };
      }
    } catch (err) {
      log.error(`Contradiction resolution error: ${err.message}`, { error: err.stack });
      return {
        success: false,
        resolution: 'disputed',
        reasoning: `Error occurred during resolution: ${err.message}`,
        error: err.message
      };
    }
  }

  /**
   * Lists facts matching optional filters for category, confidence, and status.
   * 
   * @param {Object} [filter={}] - Filter criteria
   * @param {string} [filter.category] - Category filter
   * @param {number} [filter.minConfidence=0.0] - Minimum confidence floor
   * @param {string} [filter.status='active'] - Status filter ('active', 'disputed', 'deprecated', 'all')
   * @param {number} [filter.limit=100] - Limit
   * @param {number} [filter.offset=0] - Offset
   * @returns {Promise<{ success: boolean, facts?: Object[], total?: number, error?: string }>}
   */
  async getFacts(filter = {}) {
    try {
      await this.ensureSchema();

      const {
        category,
        minConfidence = 0.0,
        status = 'active',
        limit = 100,
        offset = 0
      } = filter;

      const conditions = [];
      const params = [];

      if (category) {
        params.push(category);
        conditions.push(`category = $${params.length}`);
      }

      if (minConfidence > 0) {
        params.push(minConfidence);
        conditions.push(`confidence >= $${params.length}`);
      }

      if (status && status !== 'all') {
        params.push(status);
        conditions.push(`status = $${params.length}`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      
      const countSql = `SELECT COUNT(*)::int as total FROM semantic_facts ${whereClause};`;
      const countRows = await dbQuery(countSql, params);
      const total = countRows[0]?.total || 0;

      params.push(limit);
      const limitParamIdx = params.length;
      params.push(offset);
      const offsetParamIdx = params.length;

      const fetchSql = `
        SELECT id, subject, predicate, object, confidence, source, status, category, updated_at
        FROM semantic_facts
        ${whereClause}
        ORDER BY confidence DESC, updated_at DESC
        LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx};
      `;

      const facts = await dbQuery(fetchSql, params);

      return {
        success: true,
        facts: facts || [],
        total
      };
    } catch (err) {
      log.error(`Failed to get facts: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Deletes or deprecates a semantic fact.
   * 
   * @param {number} factId - The fact ID
   * @param {boolean} [hardDelete=false] - Whether to permanently remove or soft-deprecate
   * @returns {Promise<{ success: boolean, factId?: number, hardDelete?: boolean, error?: string }>}
   */
  async deleteFact(factId, hardDelete = false) {
    try {
      await this.ensureSchema();

      if (hardDelete) {
        await dbQuery(`DELETE FROM semantic_facts WHERE id = $1;`, [factId]);
      } else {
        await dbQuery(`UPDATE semantic_facts SET status = 'deprecated', updated_at = NOW() WHERE id = $1;`, [factId]);
      }

      // Rebuild in-memory graph
      await this.rebuildInMemoryGraph();

      log.info(`Fact #${factId} ${hardDelete ? 'permanently deleted' : 'soft-deprecated'}`);

      return { success: true, factId, hardDelete };
    } catch (err) {
      log.error(`Failed to delete fact #${factId}: ${err.message}`);
      return { success: false, error: err.message };
    }
  }
}

export default SemanticMemory;
