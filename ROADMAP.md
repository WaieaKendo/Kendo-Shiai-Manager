# Roadmap

The order of work. Details live in each issue. Earlier plans, design notes and history are in
[`docs/ROADMAP.md`](docs/ROADMAP.md).

## Goal

Release 4.1.0 before the spring tournament.

## In progress

- [ ] #261 Automatic backups and restore points (#288: nightly off-site copy; then admin-only Export/Import)
- [ ] #13 Pending slots ("Winner of X") and a court that belongs to a match, not a division (done: the court is saved per match, staff move matches from Overview, and a bracket place can wait for a division's winner, which #210 will use; left: automatic move to the next division (1.1), a running order per court (1.2), editing a finished result (1.8))
- [ ] #210 Grand champion: show it early and start ready bouts (done: offline scores on "Winner of" places are kept, brackets are drawn early; left: early pools)

## Next, in order

1. #91 Rename the production Worker. Needs a backup first.
2. #302, #305, #304 and #307 Score bugs: a court that jumps to another match, points for the wrong player or lost after a reconnect, a blank Grand Champion. After #210.
3. #208 Grand champion split across both courts. Needs #13.
4. #119 Center court for finals. Needs #13.
5. #218 Bracket tree view (one layout shared with #217 and #63)
6. #184 Replay a real tournament day

## 4.1.0, not yet ordered

- #9 Login and security
- #15 Store, commands and stable IDs
- #118 Match a paper draw (done: Edit Bracket swaps players by hand; left: draw positions in Import CSV, after #210. The round robin final of 3 pool winners moves to 4.2 with #62)

## Not yet scheduled

- #134 Switch on Auth0 in production

## Not now

- 4.2.0 issues: see the `4.2.0` milestone.

## Done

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
