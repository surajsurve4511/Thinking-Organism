import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function checkDb() {
  console.log('Checking connection...');
  
  // Try to query the view
  const { data, error } = await supabase
    .from('v_researcher_queue')
    .select('*')
    .limit(1);
    
  if (error) {
    console.error('Error querying v_researcher_queue:', error);
  } else {
    console.log('Success querying v_researcher_queue:', data);
  }
  
  // Try to query leads table
  const { data: leads, error: leadsErr } = await supabase
    .from('leads')
    .select('id, business_name, current_state')
    .limit(1);
    
  if (leadsErr) {
    console.error('Error querying leads:', leadsErr);
  } else {
    console.log('Success querying leads:', leads);
  }
}

checkDb();
