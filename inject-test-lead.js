import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function injectTestLead() {
  console.log('Injecting test lead...');
  
  // 1. Insert lead
  const { data: lead, error: leadErr } = await supabase
    .from('leads')
    .insert({
      business_name: 'The Great Maratha Mess',
      city: 'Pune',
      state_region: 'Maharashtra',
      phone_raw: '+919876543210',
      business_type: 'restaurant',
      platform_discovered: 'GOOGLE_MAPS',
      platform_url: 'http://test.com',
      project_slug: 'messmaster',
      current_state: 'DISCOVERED'
    })
    .select()
    .single();

  if (leadErr) throw leadErr;
  console.log('Lead inserted:', lead.id);

  // 2. Insert signal
  const { error: sigErr } = await supabase
    .from('lead_signals')
    .insert({
      lead_id: lead.id,
      signal_type: 'NEGATIVE_REVIEW',
      source_platform: 'GOOGLE_MAPS',
      confidence_score: 0.95,
      raw_evidence: 'Food was extremely cold when it arrived. The dal tasted stale. Will not order again.'
    });

  if (sigErr) throw sigErr;
  console.log('Signal inserted for lead.');
  console.log('\nReady for Researcher dry-run!');
}

injectTestLead().catch(console.error);
