/**
 * Morphic Dual-Mode Database Engine
 * 
 * Automatically switches between:
 * - 'local': PGlite (In-process WASM PostgreSQL, <0.5ms latency, 100% offline)
 * - 'cloud': Supabase (PostgreSQL cloud persistence for production deployment)
 */

import lockfile from 'proper-lockfile';
import { mkdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { createLogger } from './logger.js';

dotenv.config();
const log = createLogger('DATABASE:ENGINE');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = process.env.DB_DATA_DIR || path.resolve(__dirname, '../../.postgres_data');

const DB_ENV = process.env.DB_ENVIRONMENT || 'local';

let pgliteInstance = null;
let supabaseClient = null;
let initialization = null;
let releaseLock = null;

/**
 * Get or initialize the database connection.
 */
export async function getDb() {
  if (DB_ENV === 'local') {
    if (!initialization) {
      initialization = (async () => {
        log.info(`Initializing Local PGlite database in ${DATA_DIR}`);
        let instance;
        try {
          if (DATA_DIR !== 'memory://') {
            await mkdir(DATA_DIR, { recursive: true });
            releaseLock = await lockfile.lock(DATA_DIR, { stale: 30000, retries: 0 });
          }
          instance = new PGlite(DATA_DIR);
          await initTables(instance);
          pgliteInstance = instance;
        } catch (error) {
          await instance?.close();
          if (releaseLock) { await releaseLock(); releaseLock = null; }
          initialization = null;
          throw error;
        }
      })();
    }
    await initialization;
    const instance = pgliteInstance;
    return {
      type: 'local',
      query: async (sql, params = []) => (await instance.query(sql, params)).rows,
      transaction: async (fn) => instance.transaction(tx => fn({
        query: async (sql, params = []) => (await tx.query(sql, params)).rows,
      })),
      close: async () => {
        if (pgliteInstance === instance) {
          await instance.close();
          pgliteInstance = null;
          initialization = null;
          if (releaseLock) { await releaseLock(); releaseLock = null; }
        }
      },
    };
  } else {
    if (!supabaseClient) {
      log.info('Connecting to Cloud Supabase database...');
      supabaseClient = createClient(
        process.env.SUPABASE_URL,
        process.env.SUPABASE_SERVICE_ROLE_KEY
      );
    }
    return {
      type: 'cloud',
      supabase: supabaseClient,
      query: async (sql, params = []) => {
        // The legacy RPC has no binding contract. Never silently discard values.
        if (params.length) throw new Error('Cloud SQL parameter binding is not configured. Use DB_ENVIRONMENT=local; cloud runtime is not supported yet.');
        const { data, error } = await supabaseClient.rpc('execute_sql_query', { query_text: sql });
        if (error) throw error;
        return data;
      }
    };
  }
}

/**
 * Initialize core tables if they do not exist.
 */
async function initTables(db) {
  const schemaSql = `
    CREATE TABLE IF NOT EXISTS leads (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      business_name TEXT NOT NULL,
      city TEXT,
      state_region TEXT,
      phone_raw TEXT,
      email TEXT,
      website_url TEXT,
      current_state TEXT DEFAULT 'DISCOVERED',
      qualification_score NUMERIC DEFAULT 0,
      metadata JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS lead_signals (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      lead_id UUID REFERENCES leads(id) ON DELETE CASCADE,
      signal_type TEXT NOT NULL,
      source_platform TEXT,
      confidence_score NUMERIC DEFAULT 1.0,
      raw_evidence TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS compiled_tools (
      id SERIAL PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      description TEXT,
      language TEXT DEFAULT 'javascript',
      status TEXT DEFAULT 'ACTIVE',
      execution_count INTEGER DEFAULT 0,
      avg_latency_ms NUMERIC DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS security_audit_log (
      id SERIAL PRIMARY KEY,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      details JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `;

  await db.exec(schemaSql);
  log.info('Local database schema verified & ready.');
}

/**
 * Execute a query on the active database.
 * 
 * @param {string} sql 
 * @param {any[]} [params]
 * @returns {Promise<any[]>}
 */
export async function dbQuery(sql, params = []) {
  const db = await getDb();
  return await db.query(sql, params);
}
