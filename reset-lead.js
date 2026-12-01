import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function reset() {
  const { error } = await supabase.from('leads')
    .update({ current_state: 'SIGNAL_CONFIRMED' })
    .eq('phone_normalized', '+919876543210');
  
  if (error) console.error(error);
  else console.log('Lead reset successfully!');
}

reset();
