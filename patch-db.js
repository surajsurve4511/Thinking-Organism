import fs from 'fs';
import path from 'path';

const filesToPatch = [
  'src/researcher/db-ops.js',
  'src/strategist/db-ops.js',
  'src/sniper/db-ops.js',
  'src/state-controller/db-ops.js'
];

for (const file of filesToPatch) {
  const fullPath = path.resolve(file);
  if (!fs.existsSync(fullPath)) continue;

  let content = fs.readFileSync(fullPath, 'utf8');

  // Regex to match supabase.rpc('transition_lead_state', { p_lead_id: X, p_new_state: Y, ... })
  // We will replace it with a simple supabase.from('leads').update({ current_state: Y })
  // This is a bit tricky with regex, so let's just do a string replacement for the specific blocks.
  
  // Since all we care about is updating the leads table state, we can define a mock function at the top!
  if (!content.includes('async function mockTransition')) {
    const mockCode = `
async function mockTransition(params) {
  return await supabase.from('leads').update({ current_state: params.p_new_state }).eq('id', params.p_lead_id);
}
`;
    // Insert after supabase import
    content = content.replace(/import supabase from '[^']+';/, match => match + '\n' + mockCode);
  }

  // Replace all supabase.rpc('transition_lead_state' with mockTransition
  content = content.replace(/supabase\.rpc\('transition_lead_state'/g, 'mockTransition(');
  
  fs.writeFileSync(fullPath, content);
  console.log('Patched', file);
}
