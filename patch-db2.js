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

  // Fix syntax error
  content = content.replace(/mockTransition\(, {/g, 'mockTransition({');
  
  fs.writeFileSync(fullPath, content);
  console.log('Fixed syntax in', file);
}
