// #261 part 3: the nightly off-site backup (.github/workflows/backup.yml), checked on the file.
// It runs on a schedule and by hand, backs up production (npm run backup), checks the copy
// (npm run backup:verify), encrypts the folder with `age` to a public key kept in the repository's
// settings (KSM_BACKUP_AGE_RECIPIENT), and uploads only the encrypted file, kept 90 days. The repo is
// public, so an unencrypted upload would hand every record to any signed-in GitHub user. The
// read-only backup secret (KSM_BACKUP_SECRET) comes only from secrets.*, and the job can only read.
import { readRepoFile } from './lib/ksm-source.mjs';

const checks = [];
const check = (ok, name) => checks.push([ok, name]);

let yml = '';
try { yml = readRepoFile('.github/workflows/backup.yml'); } catch (_) {}
check(yml.length > 0, '.github/workflows/backup.yml exists');

const on = yml.slice(yml.indexOf('\non:'), yml.search(/\n(?:permissions|jobs|env|concurrency|run-name):/));
check(/\n  schedule:\n\s+- cron: ['"][^'"]+['"]/.test(on) && /\n  workflow_dispatch:/.test(on),
  'triggers: a nightly schedule (cron) and workflow_dispatch');
check(!/pull_request|\n  push:/.test(on), 'never runs on pushes or pull requests (a fork PR must not reach the secret)');

// Only read access for the job token: top-level contents: read, nothing written anywhere.
check(/\npermissions:\n  contents: read\n/.test(yml) && !/:\s*write\b/.test(yml) && !/permissions:\s*write-all/.test(yml),
  'permissions: contents: read only, no write scope');

// The steps in order: backup production, verify, encrypt, upload.
const at = re => { const m = yml.match(re); return m ? m.index : -1; };
const backup = at(/npm run backup -- "?\$\{?\{? ?(?:vars\.)?PRODUCTION_URL/);
const verify = at(/npm run backup:verify -- /);
const encrypt = at(/\bage\b[^\n]*(?:-r|--recipient|-R|--recipients-file)\b/);
const upload = at(/uses: actions\/upload-artifact@/);
check(backup >= 0, 'runs npm run backup against production (PRODUCTION_URL)');
check(/PRODUCTION_URL: \$\{\{ vars\.PRODUCTION_URL \}\}/.test(yml), 'the production address comes from the PRODUCTION_URL repository variable, as in deploy.yml');
check(verify > backup && backup >= 0, 'then npm run backup:verify on the new folder');
check(encrypt > verify && verify >= 0, 'then encrypts with age to a recipient (public key)');
check(upload > encrypt && encrypt >= 0, 'and only then uploads');
check(/\$\{\{ (?:secrets|vars)\.KSM_BACKUP_AGE_RECIPIENT \}\}/.test(yml) && /KSM_BACKUP_AGE_RECIPIENT/.test(yml.slice(encrypt - 400, encrypt + 400)),
  'the age recipient is KSM_BACKUP_AGE_RECIPIENT from the repository settings, not written in the file');
check(!/\bage\b[^\n]*(?:-p\b|--passphrase|-i\b|--identity|-d\b|--decrypt)/.test(yml), 'age encrypts to a public key only: no passphrase, identity (private key) or decrypt in CI');

// The upload: one step, its path the encrypted file only, kept 90 days.
const uploads = [...yml.matchAll(/uses: actions\/upload-artifact@/g)];
check(uploads.length === 1, 'exactly one upload-artifact step');
// The step runs to the next list item (- name/uses/run) or the end of the file.
const rest = upload >= 0 ? yml.slice(upload) : '';
const next = rest.slice(1).search(/\n\s+- (?:name|uses|run):/);
const step = next >= 0 ? rest.slice(0, next + 1) : rest;
const pathLine = step.match(/\n\s+path: ([^\n]*)/)?.[1]?.trim() || '';
check(/\.age['"]?$/.test(pathLine) && !/[*|>]/.test(pathLine) && !/\n\s+path: [|>]/.test(step),
  `the upload's path is the single encrypted .age file (${pathLine || 'none'})`);
check(/\n\s+retention-days: 90\b/.test(step), 'the artifact is kept 90 days (retention-days: 90)');
check(!/actions\/cache@/.test(yml), 'no cache step (it would keep the unencrypted folder)');

// #261 second review: a night where a tournament fails still keeps its encrypted copy (with the manifest
// that names the failure), and the public log of the verify step holds counts only.
// The whole step (from its "      - " line to the next one) that holds the given index.
const stepAt = index => {
  if (index < 0) return '';
  const start = yml.lastIndexOf('\n      - ', index), next = yml.indexOf('\n      - ', index + 1);
  return yml.slice(start, next < 0 ? yml.length : next);
};
check(/if: \$\{\{ !cancelled\(\) \}\}/.test(stepAt(encrypt)) && /if: \$\{\{ !cancelled\(\) \}\}/.test(stepAt(upload)),
  'encrypt and upload still run when the backup or check step failed (if: ${{ !cancelled() }}), the job stays red');
check(/npm run backup:verify -- [^\n]*--counts-only/.test(yml), 'the verify step prints counts only (--counts-only): no tournament ids in the public log');
// #261 review: `tar | age` must fail the step when tar fails (bash -eo pipefail, or set -o pipefail).
const encryptStep = encrypt >= 0 ? yml.slice(yml.lastIndexOf('- name:', encrypt), encrypt) : '';
check(/\ndefaults:\n\s+run:\n\s+shell: bash\s*\n/.test(yml) || /set -[a-z]*o pipefail|set -o pipefail/.test(encryptStep),
  'the encrypt pipe runs with pipefail (defaults: run: shell: bash, or set -o pipefail in the step)');

// The backup credential: only from secrets.*, never inline; no token-looking literals.
const secretUses = [...yml.matchAll(/KSM_BACKUP_SECRET:\s*([^\n]*)/g)].map(m => m[1].trim());
check(secretUses.length > 0 && secretUses.every(v => v === '${{ secrets.KSM_BACKUP_SECRET }}'),
  'KSM_BACKUP_SECRET is set only as ${{ secrets.KSM_BACKUP_SECRET }}');
check(!/KSM_BACKUP_SECRET[^\n]*\becho\b|\becho\b[^\n]*KSM_BACKUP_SECRET/.test(yml), 'the secret is never echoed');
check(!/--secret|x-ksm-backup-secret/i.test(yml), 'the secret is passed in the environment, not on a command line or as a header in the file');
for (const [, name, value] of yml.matchAll(/\n\s+([A-Z0-9_]*(?:SECRET|TOKEN|KEY|PASSWORD)[A-Z0-9_]*):\s*([^\n]*)/g)) {
  check(/^\$\{\{ secrets\.[A-Z0-9_]+ \}\}$/.test(value.trim()), `${name} comes from secrets.* (${value.trim().slice(0, 40)})`);
}

let failed = 0;
for (const [ok, name] of checks) { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed++; }
if (failed) process.exit(1);
