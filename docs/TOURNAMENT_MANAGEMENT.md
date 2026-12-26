# KSM Tournament Management Engine v3.12.0

## Scope

This document describes the implemented v3.12.0 management features. Match Objects remain the source of truth. These operations create or transform Match Objects only in the owning generation/management layer; views continue to present derived state.

## Court assignment

Individual divisions support:

- `A` — Court A only
- `B` — Court B only
- `C` — the optional third court, when it is on (below)
- `split` — Split Between Courts (always Courts A and B)

Split mode requires at least four eligible competitors.

### The optional third court (#119)

Setup → Third court switches it on (`centerCourt`), names it (default "Center Court") and holds its referees,
red sides and timer. While it is off, nothing offers it and nothing is saved for it. While it is on:

- It is a court like A and B: menus, court screen, TV, stream overlay, Live Scores, Overview and results show it by its name.
- A division, a team division or a grand champion can be set to it. Split Between Courts (and `Both`) stays Courts A and B.
- On Overview, "Move to another court" first asks which court. "Move back" returns a match to the court it was drawn on.
- It cannot be switched off while a division, a grand champion or an unfinished match is on it
  (`courtStillUsedBy()`). If two devices do both at the same time, it stays on.
- Finals → "All on the third court" (`centerCourtFinals`) plays every bracket's Final there: individual, pool championship,
  team and grand champion. Semifinals stay. Such a Final is a moved match (`matchCourts`, `center-finals.ts`), so it can be
  moved back from Overview; a new draw, or choosing the setting again, sends it there again.
- Choosing the setting during the event moves only the Finals that have not started. Switching the third court off sends its
  waiting Finals back first.
- The Finals are played as they become ready, while Courts A and B go on. The third court leaves a visiting division whose
  match cannot start yet and takes the next ready one (`guestOnCenterCourt()`); staff can pick another from its list.

### Pool play

Pools remain intact and fixed after generation. With `N` pools:

- Court A receives the first `floor(N / 2)` pools.
- Court B receives all remaining pools.
- Therefore Court B receives the extra pool when the count is odd.

Each generated pool Match Object owns an explicit `court` value.

### Direct elimination

Court assignment follows the canonical elimination-node topology:

- top half: Court A
- bottom half: Court B
- play-ins: court of the half they feed
- Final: Court A

### Pool championship bracket

The same top-half/bottom-half rule is applied to every championship round, with the Final on Court A. A first-round championship match may be created as soon as its own pool sources are finalized; unrelated pools do not block it.

## Tournament validation

Generate Tournament first runs `validateTournament()` and returns structured issues containing severity, code, division, message, and suggested action. Generation is blocked by errors. Implemented checks include:

- incomplete registration rows
- duplicate competitor entries within a division
- invalid division references
- invalid court assignment
- split mode below four eligible competitors
- unsupported entrant counts
- invalid or duplicate seeds
- a Draw that does not fit (see "A draw made on paper")
- invalid team counts/template range

A live Tournament Status card in Registration shows readiness, competitor count, division count, and court count.

## Fixed-position no-show handling

Structural no-show handling is available only when the division is generated and has zero completed Match Objects.

### Individual elimination

The target competitor is cleared from the frozen bracket entry slot. Canonical nodes remain unchanged. Bye propagation is recomputed without compacting or reseeding the bracket.

### Individual pool play

Only the target pool changes. The absent competitor and their matches are removed. Remaining player order is preserved. A four-player pool becomes the canonical three-player schedule. A three-player pool becomes one head-to-head match. Other pools remain untouched.

### Team tournament

Only whole-team no-shows are structurally handled. Elimination keeps the frozen team slots and recomputes byes. Round robin removes only pairings involving the absent team. Missing individual team members remain a manual Fusen-gachi workflow.

After a division has started, marking an entrant No Show does not alter generated structure.

## Regenerate Tournament (Setup → Advanced → Danger zone)

Registration shows **Generate Tournament** until the first draw. After that the button is gone from the toolbar: **Regenerate Single Division** covers divisions that changed or are new, and a court change needs no redraw. Redrawing everything (for example, starting over after a rehearsal) lives in **Setup → Advanced → Danger zone → Regenerate Tournament**, shown to staff only and available once the tournament has been generated. It runs the same check as Generate; when matches have been played it shows how many finished matches will be erased, downloads a backup file, and asks for the word REGENERATE to be typed. **Delete tournament** is in the same Danger zone (it also stays in Developer Tools / Cloud Diagnostics).

### Undo regenerate

For a cloud tournament the server keeps the tournament as it was just before the last Regenerate Tournament for **24 hours** (one copy: a later regenerate replaces it; Regenerate Single Division keeps none). While it is there, a director or admin (in the staff-password mode: staff) sees **Undo regenerate** in the same Danger zone, with when the regenerate was made, until when it can be undone and how many finished matches it brings back. Pressing it asks first and says that everything done since the regenerate (with the finished matches it now has) is replaced on every device. The undo is saved as a new revision and reaches every device like any save; a court device that had a change on its way when it happened keeps that change in its recovery file (Setup → Advanced → Download Recovery File; each undo's dropped work is kept separately, so a later offline queue does not overwrite it) instead of putting it on the restored tournament (so does work a closed tab of that browser left queued from before the undo). If another regenerate was made after the director confirmed, the undo is refused and the button shows the newer one, and shows the restored tournament's court position. The button needs a connection (it is disabled offline) and is never queued. Spectators never see it. A local-only tournament (not in the cloud) has no undo: its regenerate warning says nothing about one, and the downloaded backup file is the way back.

### Restore points

For a cloud tournament a director (the same sessions that see Undo regenerate) also sees **Restore points** in the Danger zone (#261): the server's automatic points (Before Generate, a division started, a division finished, Before a restore), newest first, each with its time and finished-match count. Restore asks first (with the finished-match count of the point and of the tournament now); the tournament it replaces is kept as a "Before a restore" point (also when the point is the live Undo regenerate one), and if the server cannot keep that copy nothing is restored and the director is asked to try again. The restore replaces the tournament the director saw when pressing Restore: this device's own unsaved change is saved first, and if another device's save reaches the server before the restore (before or during that save), nothing is restored, the app says the tournament changed and the list reloads. Other devices that had unsaved work say "A restore on another device" replaced it (kept in the recovery file), as after Undo regenerate.

## Correcting a player's name or dojo after the draw

Correct it in Registration. The new name follows into the division's pools, bracket, matches, results and Undo lists, and into a grand champion the division feeds, finished matches included (#15). A short notice says so.

- An empty name, or one another player of the division has, is refused with a notice and the row stays as it was. To swap two players' names, go over a third name.
- Moving a player to another division does not change the draw. A new row typed after the draw is another person, also when it has a drawn player's name.
- A team's name corrected in Teams follows in the same way (#345), also for a member not named yet ("<team> Senpo").
- Awards and exhibitions are typed separately and keep the name they have.
- Two devices correcting the same player: the first saved name stands and the other device is told. A name from one device and a dojo from the other are both kept. Scores made under either name are kept.
- The server refuses saves from app versions that do not know corrections (saved format 8): such a tablet must reload.
- Corrections are saved in `state.nameCorrections` and replayed on the other copies at a save conflict (`app/engine/name-corrections.ts`). No person ids are saved: within a division the name is the key.

## Clear Registration, Clear Teams, Clear Exhibitions

Each asks first and states how many entries it removes ("Clear all 42 individual competitors? This cannot be undone."). After the draw the question adds that drawn divisions keep their matches and results: matches, pools and Results keep the names they were drawn with, so nothing already drawn changes. To redraw a division afterwards its entries must be registered again.

## Load Tournament File: Replace

Where sign-in is on, only admins can download or load tournament files. Without sign-in, staff can.

When a file is a copy of the open tournament, the Replace question gives both finished-match counts ("The open tournament has 37 finished matches; the file has 12.") so the loss is visible before confirming.

## Regenerate Single Division

Registration includes a Regenerate Single Division workflow:

1. Select a generated division.
2. Review status: Ready, Matches Started, or Not Generated.
3. Continue only when Ready.
4. Validate the selected division.
5. Confirm the exact scope.
6. Regenerate transactionally.

The operation replaces only the selected division's pools/bracket, Match Objects, queues, Court Context, Results state, and Director projections. If generation fails, the prior division snapshot is restored. Ordinary scorekeeper Undo is not used for this structural operation.

## Edit Bracket (#118)

Registration → Pools offers **Edit Bracket** for an individual single-elimination division, to match a draw made on paper. Tap a player and then another, or drag one onto another, to swap their places, play-in places included. Teams and grand champions do not have it (a grand champion's order is set in Setup).

- **Save Bracket Changes** draws the division again on the edited places, as "Keep the bracket" does in Regenerate Single Division: everyone who was not swapped keeps their place, and every match keeps the court it was drawn on. A match moved to the other court goes back to its drawn court (the editor says so).
- **Two players of one club** in a first match: a warning, never a refusal. Clubs are grouped as the draw groups them.
- **Locked at the first point**, hansoku or result in the division: the button is disabled and says why. An editor open at that moment closes, and says so when swaps are lost.
- The editor stays open while other divisions are scored. Cancel or choosing another division drops the swaps.
- **Two devices:** when another device changed the division first, the director is asked, as for any regenerate. When the swap was saved first, a score still on its way for a match whose players changed is dropped whole, and the scorekeeper is told to check who is in the match now (`bracketMatchRedrawn()`, `ksmRedrawnBracketOf()`). This also covers a division drawn again by Regenerate, on another bracket size too. When the bracket was changed and scored on the same device, the score is kept with the change (`ksmSettleRedrawnScores()`).
- **Redo** of a score is refused, with a notice, when its match has other players than when it was scored (`bracketPlayers` on the court action, `ksmBracketRedoRefusal()`).

## Persistence

Save schema is `1.1`; engine version is `3.12.0`. New state includes frozen team-elimination entries and a management revision counter. Older saves default to existing single-court assignments and initialize missing management state safely.

## v3.12.4 Split-Court Stabilization

Split Between Courts is a routing layer only. Pool standings, tiebreak detection, qualifier resolution, and bracket advancement continue to use the same engines as single-court divisions.

- Tiebreaks inherit the court assigned to their source pool.
- A two-person tiebreak requiring advancement must have a winner before Next Match can proceed.
- Split direct-elimination divisions show Court Queue; each court sees only its own matches. Single-court direct elimination continues to rely on Court Context without Court Queue.
- Split pool championship queues show only matches and future placeholders assigned to the active court.
- Court Context continues to show the complete bracket/division context.
- Every logical individual match has exactly one Match Object.


## v3.12.4 Bracket lifecycle and tiebreak invariants

- Standard direct-elimination Match Objects are instantiated once from the canonical template at generation.
- Advancement populates existing template nodes; it never creates quarterfinal, semifinal, or Final nodes.
- Only approved pool tiebreaks may be created dynamically.
- Two-person tiebreaks require a winner. Three- and four-person tiebreak matches may end in ties.
- After a multi-person tiebreak series, KSM resolves any determinable seeds and creates another tiebreak only for unresolved seed groups.
- Court filtering occurs after canonical match ordering.


## Match Object creation invariant (v3.12.4)

Every Match Object must originate from either the Tournament Template Library or the approved Dynamic Tiebreak Generator. No queue, view, advancement, court-assignment, or results subsystem may create a Match Object.

Approved dynamic types are limited to:

- `INDIVIDUAL_POOL_TIEBREAK`
- `TEAM_3_PERSON_REPRESENTATIVE`
- `TEAM_5_PERSON_REPRESENTATIVE`
- `KACHINUKI_REPRESENTATIVE`
- `TEAM_3_PERSON_ROUND_ROBIN_TIEBREAK`
- `TEAM_5_PERSON_ROUND_ROBIN_TIEBREAK`
- `KACHINUKI_ROUND_ROBIN_TIEBREAK`

Standard quarterfinals, semifinals, Finals, pool schedules, and elimination team pairings are template-owned and must exist before play begins.


## Team round robin ranking (F27, decided by the owners, WKC style)

- Teams are ranked by (a) team match wins, then (b) individual bout wins, then (c) points (ippon) scored.
- Teams still level on all three for a place that gets an award fight a one-point daihyosen (representative bout, ippon shobu; a winner is required), one bout per pair of the level teams, once every pairing is decided; its winner takes the place. Teams still level after it (a circle of three) fight another round.
- The places that get an award follow Setup's "Team Awards to Display" (D2, decided by the owners): Champion only → 1st; Champion + Runner-up (the default) → 1st–2nd; Champion + Runner-up + 3rd place(s) → 1st–3rd.
- Level teams below those places share the rank. Daihyosen bouts do not count in the team records.
- A daihyosen bout is labelled "Daihyosen — first point wins" on the court screen, Live Scores and the TV (D1); the scorekeeper still ends it with Next Match.
- Scorer notes (court screen, #38): a tag next to the bout line says "Winner required" or "Hikiwake allowed". While a winner-required bout (a semifinal or final, a team playoff, a daihyosen) is tied, the match area shows "Encho — winner needed" and Next Match is disabled; one point (or a hansoku point) clears it. While a hikiwake-allowed bout (pool or round robin) is tied, Next Match reads "Next Match (Hikiwake)": pressing it records a draw. A bout at 0-0 counts as tied.
- Fusen-sho asks "who won?": press the winning side's button (White or Red, with the fighter's name; the buttons are in the same left/right order as the court screen). The winner is recorded with F F, as before.
- "Configure court" (staff, top right of the court screen) sets this court's Red side (Left / Right, as seen from the scoring table) without going to Setup; it edits the same Setup setting, so every device follows. It never changes which fighter is Red or White.

## Division running order and Continue (#31)

- Setup's divisions table lists the divisions in their running order (enabled ones; switched-off ones below, a switched-off custom division keeps its row). Move up / move down change it; it is saved and synced like every Setup edit.
- Each court plays its divisions in that order: the court's division dropdown, the division-complete box's **Continue to <next division>** (the next one in the order with a match ready on that court: finished divisions, divisions not generated yet and divisions waiting on the other court are skipped) and the TV's / Live Scores' "Up next on this court".
- Continue (and Close TV results after Keep showing results) is the court's ordinary division choice, so the court's TV and Live Scores follow. "All divisions on Court X are done." when nothing is left on the court.
- **A court's own order (#13).** Each court card on Overview lists the divisions the court has yet to play ("Next divisions"), with up and down buttons for staff. A change counts for that court only and is saved in `courtDivisionOrder` (`state`, by court; absent until the first change). From then on Setup's running order no longer changes that court; "Use the order from Setup" goes back to it. A division drawn or moved to the court later comes last. Two devices that change different courts at once keep both; on the same court the saved one stays and the other device is told.
- **Automatic (#13).** Setup, "When a division is complete on a court": "Keep showing its results" (default) or "Go to the next division after one minute" (`setup.autoNextDivision`). The box then counts down and does what Continue does; "Keep showing results" stops it. Only the device that made the court's last action, in that division, counts down (`ksmAutoNextDivision()`), and only while its court screen is shown.

## Renaming a division (#25, product owner)

- Every row of Setup's divisions table, preset or custom, switched on or off, has **Rename**: the name becomes a text field (Save or Enter; Cancel or Escape). The preset names stay the defaults of a new tournament.
- A rename changes the name everywhere it is used: its place in the running order (unchanged), its format and court (a renamed preset keeps them and stays a preset: no ×, listed with the presets when switched off, its old name not listed again), every competitor of the division, the Registration dropdowns and the device's own division choices. It is saved and synced like every Setup edit and recorded in the tournament (`state.divisionRenames`).
- Names are trimmed, must not be empty and must be unique among the divisions, ignoring case (switched-off presets and custom divisions count; "Team Tournament" and "Exhibition Matches" are taken). A change of case only is allowed. A refused rename shows why in the row and changes nothing.
- **Before the draw only.** Once Generate Tournament has run (the whole tournament, not per division: the name is also in pools, matches, court history, results and other devices' court choices), Rename shows "Divisions can't be renamed after the draw; rename-anytime comes with stable IDs." (stable IDs, issue #15). A division with pools or matches of its own is refused the same way.
- **The team event is not renamable**: "Team Tournament" is a fixed key the engine and every screen look up by name, teams have no division field, and it is not a row of the divisions table. "Exhibition Matches" likewise.
- **Two devices at once:** a rename touches the divisions, their formats and courts and the competitors, which the save-conflict merge (F4) handles as separate values. So on a conflict renames are replayed whole first: the other device's renames are applied to this device's edits, this device's renames to the server copy. A competitor added to or edited under the old name on the other device ends up on the new name, and both edits are kept. A rename that cannot be replayed (the draw was made on the other device, the division was removed or renamed there, the new name was taken there) is not saved at all, with a notice; the other device's version is kept.

## Paste from Excel (owner decisions 16, 17)

- On Registration → Individual Players, paste rows copied from a spreadsheet (Ctrl+V / Cmd+V; the Paste from Excel button explains it). Columns, tab-separated: Name, Dojo, Division, Seed, Status; only Name is required.
- Division: one offered in Setup (empty: the first division). Status: Registered, Checked In (or Checked) or No Show (or NoShow), in any case (empty: Registered).
- A row with another division or status is not added (an unknown division is never created); a notice lists those rows and why. Cells are trimmed; CR LF, CR and LF line ends all work.

## A draw made on paper (#118)

Two ways to match a paper draw: **Edit Bracket** (Registration → Pools) swaps players of a drawn bracket by hand, and the optional **Draw** column of Import CSV gives each player's place before Generate.

- **What to write.** Single elimination: the line on the sheet, counted from the top, `1` to `n`. KSM's own place numbers differ from the lines in some sizes (10 players, for example); it converts them. Pools: the pool and the player's letter in it, `A-a` for the first player of pool A.
- **Players without a Draw** take the open places, seeds and clubmates apart as usual. The Generate dialog names them. With no Draw in a division, KSM draws it as before. A Draw wins over a seed.
- **What does not fit is listed and stops Generate**, never guessed: the same Draw twice, a line above `n`, a pool KSM does not make for that many players, a letter left out, or a pool too small for the places that go on to the championship. Pool sizes may differ from KSM's own (3, 4, 4 for 4, 4, 3); the number of pools may not.
- **Clubmates who meet in their first match** are a warning only.
- **A No Show before Generate** who has a Draw still counts for the sheet's size: in a bracket the place stays empty and the opponent has a bye, in a pool the others move up.
- **Importing again** updates the Draw of players already registered and nothing else about them. An empty cell changes nothing (clear a Draw in Registration). A division that is already generated is left alone and listed.
- Registration shows an editable Draw column, and Export CSV writes it, once any player has one.
- **Regenerate Single Division:** Draw again uses the Draw column; an update that keeps the pools or the bracket does not read it.

## Keeping the pools when people change (#213, #317)

Regenerate Single Division can keep the pools when people were added or removed. The championship is then the one made for
that **number of pools**, not for the number of people: four pools of 3 use the four-pool bracket, though 12 new people
would be drawn into three pools. Where three pools have more than one bracket (9, 10, or 11 and 12 people), the nearest
one the pools can fill is used. One pool has no championship, whatever its size: its standings give the places. A small
pool is offered only when it can fill its places in the championship (a pool of one never can).

## Kachinuki (confirmed by the owners)

- A team loses only when its last player loses. A draw eliminates only the other team's player while that team still has players; when both teams' players are exhausted by draws, a representative playoff decides.

## Seed-locked tiebreak resolution

Once a tiebreak series uniquely secures an advancing seed, that seed is frozen. Later tiebreak series may resolve only the remaining unresolved seed range and may not displace already secured players or teams.

## v3.12.6 template-consistency clarifications

- A two-person tiebreak for first place owns and resolves both advancing placements: winner to Seed 1 and loser to Seed 2.
- A tiebreak at the second-place boundary owns only Seed 2 and cannot alter an already secured Seed 1.
- Structural no-show handling changes only the absent entrant's pool (#24, product owner): before any of that pool's bouts is played, its bouts are rebuilt in the standard order for the new size (3 players: A–B, C–B, C–A, so nobody changes tasuki between consecutive bouts), in the pool's place and on its court, and the remaining players keep their slot letters. Every other Match Object (other pools, the championship template) retains its template order, pool identity and court assignment. A pool with a played bout is not restructured.
- Championship seed-pair mappings are frozen at generation. A no-show does not select a different championship template, including the native six-competitor 3+3 configuration.

## Deleting a tournament

A tournament can only be deleted by a staff device of that tournament (Staff Login first). Open **Developer Tools** (click the connection status in the header) and press **Delete tournament**:

1. Read the warning: the delete **cannot be undone**, and every device connected to the tournament is disconnected and returned to the Tournament Library. The dialog shows how many devices are connected right now.
2. Press **Download a backup first** to save the tournament as a `.ksm` file (the same file as Setup → Advanced → Backup → Download Tournament File). It can be loaded again as a new tournament later.
3. Type the tournament's name exactly as shown (capital letters count; spaces around it do not). **Delete tournament** stays disabled until it matches.
4. Press **Delete tournament** (or Enter). The device shows the Tournament Library with "Tournament deleted".

Other devices show "This tournament was deleted" and return to the Library; a device that was offline shows it when it reconnects, and anything it had not saved is discarded. The server keeps only a marker that the tournament was deleted, so no device can bring it back. Spectators are not offered the action.

## Team divisions

Setup → Team Competition supports several independent team divisions. Keep **Teams enabled** on
for team competition. Use **Add team division**, enter a name, and choose the match format
(3-Person Team, 5-Person Team, or Kachinuki), tournament format (Single Elimination or Round Robin),
court, and awards for each division. Move up/down changes their running order. Names and order
can change without changing any team's assignment. Format, court, removal and assignments are
locked after generation; names, order and awards remain editable.

Registration → Team Registration has a division select on each team and a division filter beside
the name filter. New teams belong to the first division in running order. Removing a division with
teams asks for confirmation and names the remaining division those teams will move to. Add another
division first if the only division still contains teams.

Generation builds each competition independently. Courts, Live Scores, TV, Results & Awards,
Overview, stream overlays, and printable exports show its name. Continue and Up next also use
the division name; their selection remains tied to its persisted ID. A 3-person bracket on Court A and a 5-person round
robin on Court B can run in the same tournament. Kachinuki uses the same rules in every division:
the opposing last player must lose before the pairing ends.

Old files, cloud copies, autosaves and recovery files load through the same migration. An enabled
old team event becomes one division named “Team Tournament”; the existing draw, scores, medals,
format, court and award mode are preserved. Disabled old tournaments get no team division.

Each division has a persisted ID independent of its name and position. Devices merge changes by
ID and merge individual division fields independently. Concurrent additions both survive. Removing
a division wins over concurrent edits to it. If another device assigns a team to that removed
division, the team goes to the first remaining division in running order, and the conflict notice
names the team division assignment. If no division remains, the assignment is empty until a
new division is added and selected.

### Compatibility reader audit

These were all readers or declarations of the five old team settings before #85. The old Setup
fields remain serialized for compatibility; division records now supply each competition's settings.

| Reader | Current role |
| --- | --- |
| `app/index.html` | Global enable switch; legacy setting controls retained as compatibility adapters, with the division editor above them. |
| `app/engine/settings.ts` | Pure defaults and legacy Setup reader, also used by migration. |
| `app/engine/teams.ts` | Pure existing team engine; receives one division's format and tournament format. |
| `app/engine/generation.ts` | Generates one competition from its stable division ID and filtered teams. |
| `app/js/01-state-and-setup.js` | Legacy defaults and Setup compatibility fields; publishes the division editor. |
| `app/js/03-registration-and-validation.js` | New teams default to the first division; counts and validates each team division independently. |
| `app/js/05-engine-team-matches.js` | Supplies division-specific match format to slots, bracket creation and advancement. |
| `app/js/07-engine-team-bracket.js` | Uses the scored match's division tournament format for winner requirements. |
| `app/js/08-engine-generation.js` | Runs the pure engine once per enabled team division. |
| `app/modules/results/results-and-awards.ts` | Builds representative rosters with the team's division format and division identity. |
| `app/js/13-engine-standings-and-tiebreaks.js` | Division-specific standings, representative playoffs, round-robin daihyosen and award places. |
| `app/modules/results/print.ts` | Snapshot-only migration and division settings for independent rosters, standings, brackets and awards. |
| `app/modules/sync/sync-state-and-rebase.ts` | Includes division records in the merge base, merges by ID, and labels assignment conflicts. |
| `app/modules/sync/cloud-session-and-autosave.ts` | Serializes legacy Setup fields; loads division courts from the migrated records; returns save success. |
| `app/modules/results/results-screen.ts` | Uses each division's award mode. |
| `app/js/30-setup-header-and-director.js` | Uses each division's team format in Overview progress estimates. |
| `app/modules/react-bridges/court.ts` | Uses each division's award mode for completion panels and its scoped representative roster. |
| `app/js/43-react-registration.js` | Publishes a division selector and per-team format/slots; preserves both filters. |
| `app/react/features/registration/RegistrationTeams.tsx` | Draws the selector and each team's own roster slots. |
| `app/react/features/registration/teams-model.ts` | Typed registration input with per-card division, slots and format. |
| `app/types/globals.d.ts` | Legacy select declarations remain for compatibility controls. |
| `app/types/tournament.d.ts` | Persisted division records and team assignment IDs, alongside old Setup fields. |

## Grand champion (#86)

Setup → **Grand Champion** → **Add grand champion match**: tick the individual divisions whose
winners meet, then choose the court and the awards (**Grand Champion only**, or **Grand Champion +
Runner-up**). Two divisions always play one match (a Final: a tie cannot end it, Encho decides).
With three or more, choose **Single elimination** (a bracket of the winners) or **Pool of winners**
(3–5 divisions, one round robin decided by the standings and their tiebreaks). The divisions, format
and court can change until its first point; the name and awards always can.

- **Drawn early (#210).** The bracket (also of two divisions) or the pool is drawn when the tournament is generated, with
  "Winner of <division>" places. Each division's winner takes its place when it is decided, and a match
  can start once both its players are known, while the others wait. A court with no match that can start
  says what it waits for ("Waiting for Women"), and goes on by itself to its next ready match in another
  division when it has one, unless the open match has points or a hansoku. A tournament saved before this gets its draw when staff
  open it. A pool's matches follow the order of the divisions in Setup, and changing the order of its players in
  **Edit Pool** changes it in Setup. Its tiebreaks wait until every match of the pool is done.
- **Withdrawal.** **Withdraw a player…** on the row: the division's **runner-up** plays instead, or
  the winner loses by **Fusen-sho** (every unplayed bout of theirs, recorded as the court's Fusen-sho).
  When the match before is undone or won by the other player, the Fusen-sho match opens again and is decided again
  for the new opponent once they are known.
  Offered until that player's match starts; in a bracket or pool already under way, a runner-up takes
  the place of a winner who has played nothing yet (slot and bouts kept, no question). If the same
  person won two chosen divisions, the row asks who plays for the later one (the runner-up); if a
  chosen runner-up is not there, the row asks again. A runner-up who already stands in and cannot
  play loses at the court (Fusen-sho).
- **A division corrected before the match starts** (Undo on its court, a result corrected): the match
  follows, filled with the corrected winner, or emptied until the division is decided again.
- **A division corrected after the match started**: nothing changes by itself. The director is asked
  in the page, only on a device showing Setup (every other device shows a notice; Setup's row has
  **Decide…**). In a draw with places the question is about that division's player: keep them and the
  results, or put the new winner in, which deletes only that player's matches and later ones that
  depended on them (in a pool: that player's matches and the tiebreaks). A draw from before #210 asks about the whole match: **Keep the match
  as played**, or **Draw again** (its results are deleted). The answer is saved with the row, so every
  device does the same; a later correction asks again.
- **Results, TV, print.** The match's places are its awards: **Grand Champion** (and **Runner-up**).

A change to the divisions, format or court (or a removal) made while another device scores the first
point is not applied: the match and its court stay, and the director is told.

Sync: rows merge by id on a save conflict, each source's withdrawal on its own (a removed row wins,
with the usual notice). The draw is
not merged: every device that saves recomputes it from the divisions after each change, load and
rebase, so they all reach the same draw. A court's points for players that another device has since
replaced (a correction before the start) are not saved onto the new players; the court is told.
Both courts (#208): a bracket of four or more divisions can be set to Split Between Courts, with the
court of its Final (Court A unless changed). Half of the bracket is on each court, as in any split
division. With fewer divisions, or as a pool, the whole match is on the Final's court; the choice is
kept, so it is split again once it can be. Like the other settings it is fixed at the first point;
after that, matches that have not started are moved from Overview.
Saved as `court: 'split'` and `finalCourt` on the row; the draw's Final node carries `finalCourt`.
When two devices change the row at once, a draw that has not started is made again on the merged
row's courts.

Saved format 8 (`KSM_CLIENT_SCHEMA`): the server refuses saves from apps older than this.

## Recording a tournament day (#184)

Every device signed in as staff records what its user does in a saved tournament: points, Next Match, Undo, setup and registration edits, draws, the court and division on its screen, and news of the sync. It is for replaying a real day as a test. Code: `app/modules/recorder`.

- **Get the files the same day.** On each court device and the director's: **Setup → Advanced → Backup → Download Recording**. Any staff member may; the line under the buttons says how much is recorded. A browser can clear its own storage, and a private window loses it when it closes.
- **Real names are in it**, children's too. Keep the files out of the repository, like backups.
- It stays in the browser (IndexedDB `ksm-recordings`): nothing goes to the server or into the tournament's record. A recording is removed 30 days after its last entry, or when that device learns that the tournament was deleted. At 50 MB for one tournament it stops and keeps what it has.
- If storing fails, the recording stops and scoring goes on. **Developer Tools → Stop recording on this device** switches it off.
- The file (`ksm-recording/1`): `sessions`, one per page load, each with its `entries` in order. `start` is a copy of the tournament, `step` what one action changed (`remote`: it came from another device), `sync` a save, a conflict, online or offline. Device clocks differ: order across devices comes from the revisions (`rev`) and the saves' server times (`lastSuccessAt`). `applyChanges()` (`changes.ts`) applies a step.
