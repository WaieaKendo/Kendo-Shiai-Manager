# KSM Cloud Operations — v3.14.0

## Session roles

- **Spectator:** public, read-only, real-time tournament view.
- **Scorekeeper:** authenticated write session intended for one assigned court. The application opens directly to that court's scorekeeper view.
- **Director:** authenticated tournament editing and director overview.
- **Admin:** retains all generated role credentials and can create all share links. Admin credentials should be kept private.

Tournament IDs are public identifiers. Role keys are credentials and must not be posted publicly.

## Recommended tournament-day setup

1. On the primary computer, create the tournament and allow the first cloud save to complete.
2. Save a local `.ksm` file as a pre-event backup.
3. Copy the Court A and Court B scorekeeper links to the appropriate devices.
4. Copy the spectator link for public displays and guests.
5. Keep the admin link in a private password manager or secure note.
6. Confirm each device appears in Cloud Diagnostics before competition begins.

## Offline behavior

Every edit is first stored locally. When cloud access is unavailable, KSM keeps one latest queued cloud snapshot with its base revision. When connectivity returns:

- If the cloud revision is unchanged, the queued snapshot is saved automatically.
- If another device changed the cloud tournament, KSM does not overwrite it. The local offline copy is preserved as a downloadable recovery `.ksm` file and the authoritative cloud state is loaded.

This deliberately avoids unsafe automatic merges of tournament engine state.

## Conflict recovery

Use **Setup → Advanced → Backup → Download Recovery File**. Review the recovery file separately before deciding whether any data needs to be manually re-entered. Never replace a live cloud tournament blindly during an active event.

## Backups and restore check

The server-side backup is `npm run backup`. It is a read-only copy (GET requests only) of every
tournament in the library, and of the accounts list when you give it an admin sign-in token. It is
**not** a full copy of everything on the server; the manifest says what it left out.

| | In the backup? |
|---|---|
| Every tournament record (revision, payload) | Yes |
| The library list | Yes |
| The accounts / access list (people, roles, per-tournament grants, invites) | Yes, **only** with an admin token on a server where sign-in (Auth0) is on (`people.json`) |
| Staff password hashes | **No.** No endpoint hands them out. A restored tournament gets a new staff password |
| Restore points (the history inside each tournament: up to 12 automatic points, #261, and the 24 h Undo regenerate point, #129) | No, only the current record. The points live in the tournament's Durable Object and go with it when it is deleted or reset |

**1. Take a backup.** From the repository folder, with the URL of the server to copy:

```bash
npm run backup -- <base URL>
```

To include the accounts list you need an admin's Auth0 access token (there is no button in the app
for copying one yet, and production has sign-in off until #134, so today production has no accounts list to save). Give it through the environment, never as an argument. Paste it at the hidden prompt below (it is not
stored in shell history):

```bash
 read -rs KSM_BACKUP_TOKEN && export KSM_BACKUP_TOKEN && npm run backup -- <base URL>; unset KSM_BACKUP_TOKEN
```

The backup is written to `backups/<host>-<UTC time>/` (`backups/` is git-ignored) with owner-only
permissions (folder 0700, files 0600). The terminal shows counts and tournament names only: never
the token, emails or hashes. The token is sent only to the URL you gave, and never over plain `http`
to a non-local server. Check `manifest.json`: `failed` is 0, `count` equals the tournaments in the
app's Library, and `included` lists what was and was not saved (`accounts`, `staffPasswordHashes`).
A server with sign-in off has no accounts list, and the manifest says so.

**2. Check it (every time, before relying on it).**

```bash
npm run backup:verify -- backups/<folder>
```

This confirms that `manifest.json`, `library.json` and every tournament file parse, that each record
has a `revision` and a `payload` (and matches the manifest), that `people.json` (if included) has its
lists, and that no file is readable by other users. It prints counts only.

**3. Prove a restore works (a local server or the dev site, never production).** In one terminal,
start a throwaway local server with sign-in off and made-up data, for example:

```bash
npm run build && npx wrangler dev --ip 127.0.0.1 --port 8787 --var AUTH0_DOMAIN: --var AUTH0_AUDIENCE: --var AUTH0_CLIENT_ID: --var ADMIN_EMAILS:
```

Then, in another terminal:

```bash
npm run backup:verify -- backups/<folder> --restore http://127.0.0.1:8787 [--id <tournament id>]
```

It creates one tournament on that server from the backup's payload (the same call as Load Tournament
File), reads it back and compares it with the backup. The copy gets a new id and a throwaway staff
password that is not printed (set `KSM_RESTORE_STAFF_PASSWORD` to choose one, then open the copy in the app and look it over). Delete the copy afterwards.
The script refuses the production addresses, and any non-local server unless you add
`--allow-remote`, and then only the dev site (`dev.tournament.hawaiikendofederation.org`, `ksm-tournament-dev.pages.dev` or a `kendoshiaimanager-dev*.workers.dev` address) is accepted; set `KSM_BACKUP_TOKEN` to an admin token there, since sign-in is on).

**What a restore does not cover yet.** The accounts list is saved for the record and for rebuilding
by hand (the Admin people page: re-add the admins and creators, and each tournament's owners and
directors), but there is no import for it. Staff password hashes cannot be saved at all without a
new, admin-only Worker endpoint; until one exists, plan on setting a new staff password for every
restored tournament. A restore always makes a NEW tournament (new id), so old links and slugs do not
come back by themselves. Practise this check before a risky step; do not discover the gaps during one.

**Where to keep the copies.** The folder holds participant names and, with the accounts list, email
addresses and who may do what. Never put it in GitHub, an issue, a chat or a shared drive. Keep two
copies outside the repository: the Mac's own backup disk and an encrypted personal cloud folder
(owner-only access). The token is a credential: never save it in a file; it expires on its own, and
signing out ends it.

### Nightly off-site backup and restore drill

`.github/workflows/backup.yml` (#261) runs every night (and by hand: Actions -> "Nightly off-site
backup" -> Run workflow). It runs `npm run backup` against production, then `npm run backup:verify`,
encrypts the folder with [age](https://age-encryption.org) to a public key and keeps only the
encrypted `ksm-backup.tar.gz.age` as a run artifact for 90 days. Nothing unencrypted leaves the
runner, which is why this is the one copy allowed on GitHub. To reach private tournaments it uses a
read-only backup secret: with a matching `x-ksm-backup-secret` header the Worker lets a request read
the library and each tournament record (private ones included), and nothing else (no saves,
restores, deletes, restore points, access or accounts lists).

**Setup (once).**

1. Make a key pair on your own machine: `age-keygen -o key.txt`. Keep `key.txt` (the private key)
   off GitHub, with the other backup copies; it prints the public key (`age1...`).
2. Make a long random secret (`openssl rand -hex 32`) and set it on the production Worker:
   `npx wrangler secret put KSM_BACKUP_SECRET --env=""`. Empty or unset, the header grants nothing.
3. In GitHub, Settings -> Secrets and variables -> Actions: the secret `KSM_BACKUP_SECRET` (the same
   value), the variable `KSM_BACKUP_AGE_RECIPIENT` (the `age1...` public key) and the variable
   `PRODUCTION_URL` (already set for the Deploy workflow).

To change the secret, put a new value in both places. If the two differ, or the Worker has none, the
Worker answers the library request with 401 `backup-secret-invalid` and the nightly run fails (it
never goes green without the private tournaments). To stop the nightly copy, disable the workflow
and delete the Worker secret (`npx wrangler secret delete KSM_BACKUP_SECRET --env=""`). The run's log
is public, so with the secret set the backup and its check (`backup:verify -- <folder> --counts-only`)
print counts only; names and errors are in the encrypted manifest. A night where a tournament could not
be read, or the check found a problem, still uploads its encrypted copy (the run is red): download it
and run `backup:verify` on it without `--counts-only` to see which. The secret must be one line of
printable characters (no spaces); the backup refuses anything else before sending it.

- The schedule runs only from the default branch (`main`); the workflow file must be there.
- GitHub disables schedules on a public repository after 60 days without repository activity: run
  it by hand (Run workflow) or keep the repository active, and re-enable it if GitHub turned it off.

**Restore drill (before a risky step, and now and then).** Download the artifact from the run's
page (or `gh run download <run id>`), then:

```bash
age -d -i key.txt ksm-backup.tar.gz.age | tar -xzf - -C backups/
npm run backup:verify -- backups/ksm-backups/<folder>
```

Then continue with step 3 above (`--restore` to a local server or the dev site). The nightly copy
does **not** include the accounts list: that needs an admin's Auth0 token, so take a manual backup
(step 1 with `KSM_BACKUP_TOKEN`) when you need it.

## Production checks

- `/api/health` returns `ok: true` and version `3.14.0`.
- HTTPS is active; WebSockets use WSS automatically.
- Durable Object migrations are visible during `wrangler deploy --dry-run`.
- At least one director/admin device and both scorekeeper devices show `Live sync`.
- A spectator device receives a score change without refreshing.
- A local `.ksm` backup exists before the first match.
