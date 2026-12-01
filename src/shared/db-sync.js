/**
 * Morphic Cloud Migration Bridge
 * 
 * Synchronizes verified local PGlite FSM leads, signals, and compiled tools
 * directly up to Supabase Cloud for live production deployment.
 */

import { createClient } from '@supabase/supabase-js';
import { dbQuery, getDb } from './db.js';
import { createLogger } from './logger.js';
import dotenv from 'dotenv';

dotenv.config();
const log = createLogger('DATABASE:SYNC');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

/**
 * Push local PGlite leads and telemetry to Supabase.
 */
export async function pushLocalToCloud() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Supabase credentials (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) not found in .env.');
  }

  log.info('Connecting to Supabase Cloud for database synchronization...');
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  // 1. Fetch leads from local PGlite
  const localLeads = await dbQuery(`SELECT * FROM leads ORDER BY created_at ASC;`);
  log.info(`Found ${localLeads.length} leads in local PGlite.`);

  if (localLeads.length === 0) {
    console.log('No local leads to sync.');
    return { syncedCount: 0 };
  }

  const STATE_MAP = {
    'DISCOVERED': 'DISCOVERED',
    'UNDER_RESEARCH': 'UNDER_RESEARCH',
    'QUALIFIED': 'SIGNAL_CONFIRMED',
    'ANGLED': 'ATTACK_PLAN_READY',
    'AWAITING_SEND_WINDOW': 'AWAITING_SEND_WINDOW',
    'DISQUALIFIED': 'DISQUALIFIED'
  };

  let successCount = 0;
  let index = 0;
  for (const lead of localLeads) {
    index++;
    const cloudState = STATE_MAP[lead.current_state] || 'DISCOVERED';
    const payload = {
      id: lead.id,
      business_name: lead.business_name,
      project_slug: 'messmaster',
      city: lead.city,
      state_region: lead.state_region,
      phone_raw: lead.phone_raw || null,
      email: lead.email,
      website_url: lead.website_url,
      platform_discovered: 'MANUAL',
      current_state: cloudState,
      qualification_score: lead.qualification_score ? Number(lead.qualification_score) : null,
      updated_at: new Date().toISOString()
    };

    const { error } = await supabase
      .from('leads')
      .upsert(payload, { onConflict: 'id' });

    if (error) {
      log.warn(`Failed to sync lead ${lead.business_name}: ${error.message}`);
    } else {
      successCount++;
    }
  }

  log.info(`✅ Successfully synchronized ${successCount}/${localLeads.length} leads to Supabase Cloud.`);
  return { total: localLeads.length, syncedCount: successCount };
}
