// `npm run typecheck` (tsc --noEmit, every project it names) must pass, so type errors fail `npm test`.
// The entry app/main.ts and app/modules: a .js file is checked only if it starts with `// @ts-check`; every .ts file is checked (tsconfig.json:
// checkJs off). app/react: strict TypeScript, all files (app/react/tsconfig.json).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { APP_DIR, ROOT, ENTRY_FILE, moduleFiles } from '../scripts/app-sources.ts';

const checked = [ENTRY_FILE, ...moduleFiles()].filter(f => f.endsWith('.ts') || fs.readFileSync(f, 'utf8').startsWith('// @ts-check'));
const { typecheck } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts;
const projects = [...typecheck.matchAll(/ -p (\S+)/g)].map(m => path.join(ROOT, m[1]));
if (projects.length < 7) { console.log(`FAIL typecheck: expected at least 7 projects in package.json's typecheck, got ${projects.length}`); process.exit(1); }
for (const project of projects) {
  const tsc = spawnSync(process.execPath, [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '-p', project], { cwd: ROOT, encoding: 'utf8' });
  if (tsc.status !== 0) {
    console.log((tsc.stdout || '') + (tsc.stderr || ''));
    console.log(`FAIL typecheck ${path.relative(ROOT, project) || '.'} (npm run typecheck)`);
    process.exit(1);
  }
}
console.log(`PASS typecheck: ${projects.length} projects, and ${checked.length} checked files (${checked.map(f => path.relative(APP_DIR, f)).join(', ')})`);
