# Roadmap

The order of work. Details live in each issue. Earlier plans, design notes and history are in
[`docs/ROADMAP.md`](docs/ROADMAP.md).

## Goal

Release 4.1.0 before the spring tournament.

## In progress


## Next, in order

2. #91 Rename the production Worker. Needs a backup first.
3. #184 Replay a real tournament day: recording and replay are built; left is a real day, recorded on the courts' devices, as a fixture

## 4.1.0, not yet ordered

- #9 Login and security

## Not yet scheduled

- #134 Switch on Auth0 in production

## Not now

- 4.2.0 issues: see the `4.2.0` milestone.

## Done

- [x] #345 A team's name corrected after the draw reaches its matches and results
- [x] #344 No duplicate matches when a division is drawn again while another tablet scores the old draw
- [x] #15 Store, commands, names corrected after the draw, TypeScript outside the tests
- [x] #340 A tiebreak played for a result another device undid is not left next to the open match
- [x] #13 Pending slots ("Winner of X"), a court that belongs to a match, correcting a finished result, a division order per court and the automatic next division
- [x] #338 A reopened match that a save conflict closes again is told
- [x] #334 A Final goes to the third court also when its division was drawn on another device meanwhile
- [x] #331 Exhibitions and awards added on two devices at once are all kept
- [x] #322 The unsteady draft test waits for the Library (the draft itself was always saved)
- [x] #313 Two notices at the same moment are both shown
- [x] #337 Undo stops at a result whose winner is in a match that has started
- [x] #320 A confirmed Take over wins over the older claim in a save conflict
- [x] #319 A Reopen ("Edit result") comes through a save conflict whole, or is refused and told
- [x] #318 Undo of a bout keeps the next one when another device has scored it (also #336)
- [x] #299 Undo of a lineup change keeps the lineup another court has set since (also #332 and #333)
- [x] #218 Bracket tree view: the whole tree on computers, one sliding round at a time on phones (the TV and court screens keep their lists)
- [x] #317 Keep the pools: every kept pool has its place in the championship
- [x] #119 An optional third court, and all Finals on it
- [x] #304 No score lost after a reconnect when a grand champion player withdrew, and #307 no finished Final with an empty side or a blank Grand Champion
- [x] #305 No score stays on players it was not scored for (also #316)
- [x] #302 A court stays on its open match when an earlier one becomes ready
- [x] #118 Match a paper draw: Edit Bracket and the Draw column of Import CSV (the round robin final of 3 pool winners moves to 4.2 with #62)
- [x] #210 Grand champion: show it early and start ready bouts
- [x] #208 Grand champion split across both courts
- [x] #182 Replay real days as end-to-end tests
- [x] #215 Two devices on one court (merge guard, per-match Undo, one scorer per match, bracket checks)
- [x] #213 Regenerate keeps slots and leaves the other court alone
- [x] #216 Team substitutes
- [x] #219 A team bracket match is done only once it is decided
- [x] #217 Show the court in the bracket dialog
- [x] #287 A competitor is lost when two devices add one at the same moment
- [x] #212 Show the current match in the court queue
- [x] #200 Place team events in a court's division order
- [x] #285 Redo of an undone lineup change can overwrite another device's lineup
- [x] #211 Team match time
- [x] #41 Stream overlay UI pass
- [x] #214 Instant TV updates from a court tab in the same browser
- [x] #261 Automatic restore points, and tournament files for admins only
