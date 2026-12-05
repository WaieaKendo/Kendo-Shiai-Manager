# Step 3 of #15: commands (design draft)

Status: **draft for the owner's decision** (2026-12-03). Nothing here is built. It follows docs/STORE.md section 3
("Then #15 step 3, commands") and is written after 14c-6, when every read goes through selectors and `state` is a
read-only view.

## 1. What a command is

One function per user action, in app code (`app/modules/commands/`), that does three things in this order:

1. **Checks that the action is allowed** (role, court, screen state) and returns a refusal instead of acting.
2. **Builds the store action with its `meta`** (who, when, device, court: `app/store/meta.ts`, `settingsMeta()`).
3. **Dispatches it** (one dispatch, or the court-action wrapper that records Undo history around it).

Today those three things are spread over the `onclick` globals (`point`, `hansoku`, `nextMatch`, `undo`,
`chooseCourt`, `addRow`, …), the `isCourtScorekeeper()` / `canCloudWrite()` checks inside them, and the `*-store.js`
write modules. A command keeps the write modules (they already hold the action builders) and becomes the one place a
button, a keyboard shortcut or an island calls.

## 2. Shape

```js
// app/modules/commands/court.js
export function scorePoint(side, letter) {           // returns a CommandResult
  const refused = requireScorekeeper(currentCourt()); // role + court check, one helper
  if (refused) return refused;
  performCourtAction(`${side==='W'?'White':'Red'} ${letter}`, () => { ... });  // unchanged body
  return OK;
}
```

- `CommandResult` is `{ok:true}` or `{ok:false, reason:'read-only'|'not-your-court'|'nothing-to-do'|…}`; the caller
  decides whether to show a toast. Commands never throw for a refusal.
- The checks are the existing ones (`canCloudWrite()`, `isCourtScorekeeper(court)`), moved into helpers
  (`requireStaff()`, `requireScorekeeper(court)`), not new rules: **no behaviour change in the first PRs**.
- A command reads through selectors (`getState()`), never `state`. It does not touch the DOM; the caller renders.

## 3. How callers reach them

- **Inline `onclick`**: today they name a global (`onclick="point('W','M')"`). Commands are exported from one module
  and registered on `window.KSMCommands`; the markup keeps working through thin wrappers until each screen is an
  island, then the wrapper goes. (56 distinct inline handlers today; the biggest group is `point`, 8 uses.)
- **React islands** are a separate bundle and cannot import `app/modules`, as for the store (`window.KSMStore`). They
  call `window.KSMCommands.x(...)`, typed in `app/types/globals.d.ts`. No Provider, no new bundle dependency.
- **Store bundle**: commands live in app code, so the store's gzip budget (9,975) is not touched.

## 4. Order of work (each PR small, behaviour unchanged, full `npm test`)

1. **Court scoring**: `scorePoint`, `hansoku`, `nextMatch`, `undo`/`redo` (they already share `performCourtAction`).
   The pilot: it proves the shape, the refusal results and the `window.KSMCommands` path with the golden court tests.
2. **Court view**: `chooseCourt`, `showDivision`, `showMatch`, the public-court follow.
3. **Registration**: the people rows (`addRow`, `addTeamRow`, `addExhibitionRow`, `addAutoTeam`, remove/edit).
4. **Setup**: divisions, settings, hidden presets, rename, Grand Champion.
5. **Pools and brackets**: pool edit, regenerate, advance.
6. **Shell**: navigation, tabs, dialogs, account (view state, no tournament data: may stay out, see questions).
7. **Cleanup**: delete the replaced `window` globals and the `ksm:*` events whose publisher a command and a
   selector now cover (the island rewrites in STORE.md section 4).

Estimate: 8–12 PRs, each well under 1,000 app lines. Court scoring first because it has the strictest permission
logic and the most tests.

## 5. Tests

- A command test per command: refused when read-only / wrong court (nothing dispatched), allowed case dispatches
  once with `meta.court`, `meta.who` and the expected action type (vm store, `tests/lib/vm-store.mjs`).
- The golden court, pools and registration screens stay the proof that the UI is unchanged.
- A guard test lists the inline `onclick` globals that are not yet commands, so the count only goes down.

## 6. Questions for the owner

1. **Where do commands live and what do they return?** Proposed: `app/modules/commands/<area>.js`, returning a
   `CommandResult` (never throwing for a refusal). Alternative: commands throw a typed error and callers catch.
2. **Do view-only actions (navigation, tabs, opening a dialog) become commands?** Proposed: no. Only actions that
   change tournament data or the device's court/division view do; navigation stays as it is until the shell island.
3. **May the first PR (court scoring) also add `window.KSMCommands`**, or should islands keep calling the old globals
   until a second PR moves them? Proposed: add the registry in the first PR, wrappers keep the old names working.
