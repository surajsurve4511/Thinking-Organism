/**
 * Supabase Client — The Neural Foundation's access layer.
 * Uses service_role key to bypass RLS for agent operations.
 * 
 * IMPORTANT: This client has FULL database access.
 * Never expose the service_role key to client-side code.
 */

import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    '[FATAL] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env\n' +
    'The engine cannot operate without its neural foundation.'
  );
  process.exit(1);
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

export default supabase;
