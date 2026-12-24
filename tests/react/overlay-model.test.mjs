import test from 'node:test';
import assert from 'node:assert/strict';
import { overlayLayout, overlayView, parseOverlayParams, DEFAULT_BAND_Y } from '../../app/react/features/overlay/overlay-model.ts';
import { individualSideLabel, selectCourtMatch } from '../../app/react/features/overlay/court-match.ts';

const ind = (white, red, extra = {}) => ({ division: 'Open', type: 'individual', white, red, wdojo: `${white} Dojo`, rdojo: `${red} Dojo`, wp: [], rp: [], done: false, pool: 'A', ...extra });
const stateWith = (matches, extra = {}) => ({
  allMatches: { Open: matches }, divisionCourts: { Open: 'A' },
  courtState: { A: { division: 'Open', index: 0 }, B: { division: null, index: 0 } },
  courtActiveDivision: { A: 'Open', B: null }, ...extra,
});

test('parseOverlayParams: defaults and options', () => {
  assert.deepEqual(parseOverlayParams('?tournament=abc'), { tournament: 'abc', court: 'A', red: 'right', pos: 'bottom', y: null, band: null, debug: false });
  assert.deepEqual(parseOverlayParams('?tournament=abc&court=b&red=left&pos=top&y=60&debug=1'),
    { tournament: 'abc', court: 'B', red: 'left', pos: 'top', y: 60, band: null, debug: true });
  assert.equal(parseOverlayParams('?y=150').y, 100);
  assert.equal(parseOverlayParams('?y=abc').y, null);
  assert.equal(parseOverlayParams('?band=0').band, false);
  assert.equal(parseOverlayParams('').tournament, null);
});

test('overlayLayout: band mode when the device is landscape but the page portrait', () => {
  const p = parseOverlayParams('');
  const band = overlayLayout({ width: 733, height: 1303, deviceLandscape: true }, p);
  assert.equal(band.mode, 'band');
  assert.equal(band.y, DEFAULT_BAND_Y);
  assert.ok(Math.abs(band.unit - 733 / 1920) < 1e-9);
  assert.equal(overlayLayout({ width: 733, height: 1303, deviceLandscape: false }, p).mode, 'normal', 'phone held portrait');
  assert.equal(overlayLayout({ width: 1920, height: 1080, deviceLandscape: true }, p).mode, 'normal', 'OBS 1080p source');
  assert.equal(overlayLayout({ width: 1920, height: 1080, deviceLandscape: true }, p).unit, 1);
  assert.deepEqual(overlayLayout({ width: 733, height: 1303, deviceLandscape: false }, parseOverlayParams('?y=60')), {
    mode: 'band', unit: 733 / 1920, y: 60, pageOrientation: 'portrait', deviceOrientation: 'portrait' });
  assert.equal(overlayLayout({ width: 733, height: 1303, deviceLandscape: true }, parseOverlayParams('?band=0')).mode, 'normal');
});

test('current match is courtState[court]; next is the following match on the court', () => {
  const s = stateWith([ind('A1', 'A2', { done: true }), ind('A3', 'A4', { wp: ['M'], rp: ['H'], wt: 1, rt: 2 }), ind('A5', 'A6')]);
  s.courtState.A.index = 1;
  const v = overlayView(s, 'A');
  assert.equal(v.kind, 'match');
  assert.deepEqual(v.white, { name: 'A3', sub: 'A3 Dojo', points: ['M'], hansoku: 1 });
  assert.deepEqual(v.red, { name: 'A4', sub: 'A4 Dojo', points: ['H'], hansoku: 2 });
  assert.equal(v.meta, 'Pool A');
  assert.equal(v.next, 'A5 vs A6');
});

test('a finished current match falls through to the next ready match (findNextForCourt)', () => {
  const s = stateWith([ind('A1', 'A2', { done: true }), ind('', 'A4'), ind('A5', 'A6'), ind('A7', 'A8', { court: 'B' })]);
  const found = selectCourtMatch(s, 'A');
  assert.equal(found.match.white, 'A5', 'skips the match without both names');
  assert.deepEqual(found.upcoming, [], 'the remaining match is on Court B');
  assert.equal(s.courtState.A.index, 0, 'input state is not modified');
});

test('idle: nothing on the court, final played, or no state', () => {
  const s = stateWith([ind('A1', 'A2')]);
  assert.deepEqual(overlayView(s, 'B'), { kind: 'idle', court: 'B', division: null });
  const done = stateWith([ind('A1', 'A2', { singleElim: true, position: 'Final', done: true }), ind('A3', 'A4')]);
  assert.deepEqual(overlayView(done, 'A'), { kind: 'idle', court: 'A', division: 'Open' });
  assert.deepEqual(overlayView(null, 'A'), { kind: 'idle', court: 'A', division: null });
});

test('team match: bout names, team names, position; next is the next pairing', () => {
  const bout = (pair, pos, white, red, extra = {}) => ({ division: 'Team', type: 'teamPosition', teamPair: pair, position: pos, white, red,
    teamWhite: pair === 'p1' ? 'Tigers' : 'Hawks', teamRed: pair === 'p1' ? 'Bears' : 'Owls', wdojo: '', rdojo: '', wp: [], rp: [], done: false, ...extra });
  const s = {
    allMatches: { Team: [bout('p1', 'Senpo', 'T1', 'B1', { done: true }), bout('p1', 'Chuken', 'T2', 'B2'), bout('p2', 'Senpo', 'H1', 'O1')] },
    divisionCourts: { Team: 'B' }, courtState: { A: { division: null, index: 0 }, B: { division: 'Team', index: 1 } }, courtActiveDivision: { A: null, B: 'Team' },
  };
  // Stored in queue order, as the scorekeeper's device saves it.
  const v = overlayView(s, 'B');
  assert.equal(v.kind, 'match');
  assert.equal(v.teamMode, true);
  assert.deepEqual([v.white.name, v.white.sub, v.red.name, v.red.sub, v.meta], ['T2', 'Tigers', 'B2', 'Bears', 'Chuken']);
  assert.equal(v.next, 'Hawks vs Owls');
});

test('championship placeholders use the TV labels', () => {
  const s = stateWith([
    ind('P1', 'P2', { championship: true, position: 'Semifinal', bracketSlot: 0, pool: 'Championship' }),
    ind('', '', { championship: true, position: 'Final', bracketSlot: 0, pool: 'Championship' }),
  ], { generated: true, brackets: { Open: [['A1', 'B2'], ['B1', 'A2']] } });
  const v = overlayView(s, 'A');
  assert.equal(v.meta, 'Semifinal');
  // Upcoming lists the Final before it is ready, with the TV's placeholder names.
  assert.equal(v.next, 'Winner of Semifinal Match 2 vs Winner of Semifinal Match 1');
});

test('team division overlay labels use names for active and idle courts without changing selection IDs',()=>{
  const id='team-stable-id',match=ind('A1','A2',{division:id,type:'teamPosition',teamWhite:'Team A',teamRed:'Team B'});
  const state=stateWith([],{allMatches:{[id]:[match]},divisionCourts:{[id]:'A'},courtState:{A:{division:id,index:0}},courtActiveDivision:{A:id},teamDivisions:[{id,name:'Adult Open'}]});
  assert.equal(selectCourtMatch(state,'A').division,id);
  assert.equal(overlayView(state,'A').division,'Adult Open');
  match.done=true;
  assert.equal(overlayView(state,'A').division,'Adult Open');
});

// ---- A pending bracket place "Winner of <division>" (#13 PR 3) ----
const champions = () => {
  const bout = (node, red, white, position) => ({ division: 'gc:1', type: 'individual', singleElim: true, championship: true, pool: 'Championship', elimNodeId: node, position, red, white, rdojo: '', wdojo: '', wp: [], rp: [], done: false });
  return {
    allMatches: { 'gc:1': [bout('SF1', 'Ari', 'Bo', 'Semifinal'), bout('F', '', '', 'Final')] },
    divisionCourts: { 'gc:1': 'A' }, courtState: { A: { division: 'gc:1', index: 0 }, B: { division: null, index: 0 } }, courtActiveDivision: { A: 'gc:1', B: null },
    singleElimComps: { 'gc:1': [{ name: 'Ari', dojo: '' }, { name: 'Bo', dojo: '' }, { name: '', dojo: '', winnerOf: 'Masters' }] },
    singleElimNodes: { 'gc:1': [{ id: 'SF1', round: 'Semifinal', left: { team: 1 }, right: { team: 2 }, winner: null }, { id: 'F', round: 'Final', left: { ref: 'SF1' }, right: { team: 3 }, winner: null }] },
  };
};

test('a pending bracket place before the Final: as the next match, never as the current one', () => {
  // Single elimination bouts are championship bouts too: the feeding round's wording must not come first.
  const s = champions();
  s.singleElimComps['gc:1'] = [{ name: 'Ari', dojo: '' }, { name: 'Bo', dojo: '' }, { name: '', dojo: '', winnerOf: 'Masters' }, { name: '', dojo: '', winnerOf: 'Women' }];
  s.singleElimNodes['gc:1'] = [{ id: 'SF1', round: 'Semifinal', left: { team: 1 }, right: { team: 2 } }, { id: 'SF2', round: 'Semifinal', left: { team: 3 }, right: { team: 4 } }, { id: 'F', round: 'Final', left: { ref: 'SF1' }, right: { ref: 'SF2' } }];
  const [sf1, final] = s.allMatches['gc:1'];
  s.allMatches['gc:1'] = [sf1, { ...final, elimNodeId: 'SF2', position: 'Semifinal', bracketSlot: 1 }, final];
  assert.equal(overlayView(s, 'A').next, 'Winner of Women vs Winner of Masters');
  s.allMatches['gc:1'] = s.allMatches['gc:1'].slice(1);
  const v = overlayView(s, 'A');
  assert.deepEqual([v.kind, v.white?.name, v.red?.name], ['idle', undefined, undefined], '#210: only waiting bouts are left');
});

test('a pending bracket place reads "Winner of <division>" in the upcoming match', () => {
  const s = champions(), final = s.allMatches['gc:1'][1];
  assert.equal(individualSideLabel(s, final, 'white'), 'Winner of Masters');
  assert.equal(individualSideLabel(s, final, 'red'), 'Winner SF1', 'a feeder keeps its wording');
  assert.equal(overlayView(s, 'A').next, 'Winner of Masters vs Winner SF1');
});

test('#210: the current match is never a bout with a place still waiting for its division', () => {
  const slot = winnerOf => ({ name: '', dojo: '', winnerOf });
  const bout = (id, position, white, red) => ({ ...ind(white, red), division: 'gc:1', pool: 'Championship', championship: true, singleElim: true, templateNode: true, elimNodeId: id, position, court: 'B', ready: !!(white && red) });
  const node = (id, left, right) => ({ id, round: id === 'F' ? 'Final' : 'Semifinal', court: 'A', left, right, winner: null });
  const s = {
    allMatches: { 'gc:1': [bout('SF1', 'Semifinal', 'Bea', 'Ann'), bout('SF2', 'Semifinal', '', ''), bout('F', 'Final', '', '')] },
    singleElimComps: { 'gc:1': [{ name: 'Ann', dojo: 'X' }, { name: 'Bea', dojo: 'Y' }, slot('Women'), slot('Masters')] },
    singleElimNodes: { 'gc:1': [node('SF1', { team: 1 }, { team: 2 }), node('SF2', { team: 3 }, { team: 4 }), node('F', { ref: 'SF1' }, { ref: 'SF2' })] },
    divisionCourts: { 'gc:1': 'B' }, courtState: { A: { division: null, index: 0 }, B: { division: 'gc:1', index: 1 } }, courtActiveDivision: { A: null, B: 'gc:1' },
  };
  assert.equal(selectCourtMatch(s, 'B')?.match.elimNodeId, 'SF1', 'the court is on the bout that can start');
  s.allMatches['gc:1'][0] = { ...s.allMatches['gc:1'][0], done: true, wp: ['M'] };
  assert.equal(selectCourtMatch(s, 'B'), null, 'only waiting bouts are left: the court is idle');
});

test("a grand champion's name, never its id (#210 review)", () => {
  const s = { ...champions(), grandChampions: [{ id: 'gc:1', name: 'Kings and Queens' }] };
  assert.equal(overlayView(s, 'A').division, 'Kings and Queens', 'during a match');
  s.allMatches['gc:1'] = [{ ...s.allMatches['gc:1'][0], white: '' }, s.allMatches['gc:1'][1]];
  assert.deepEqual([overlayView(s, 'A').kind, overlayView(s, 'A').division], ['idle', 'Kings and Queens'], 'while the court waits');
});

test('a court goes on from a waiting grand champion to its next ready match, not off one in use (#210 review)', () => {
  const s = champions(), women = { division: 'Women', type: 'individual', singleElim: true, championship: true, elimNodeId: 'F', position: 'Final', red: 'Cora', white: 'Dee', wp: [], rp: [], done: false };
  s.allMatches.Women = [women]; s.divisionCourts.Women = 'A';
  s.allMatches['gc:1'] = [{ ...s.allMatches['gc:1'][0], white: '' }, s.allMatches['gc:1'][1]];
  s.singleElimComps['gc:1'][1] = { name: '', dojo: '', winnerOf: 'Open' };
  assert.equal(overlayView(s, 'A').division, 'Women');
  s.allMatches['gc:1'][0].wt = 1;
  assert.equal(overlayView(s, 'A').kind, 'idle', 'a hansoku there');
  delete s.allMatches['gc:1'][0].wt; s.allMatches['gc:1'][0].scoredBy = { clientId: 'x', at: Date.now() };
  assert.equal(overlayView(s, 'A').kind, 'idle', 'claimed by the device that scores it');
  s.allMatches['gc:1'][0].scoredBy.at -= 4 * 60 * 1000;
  assert.equal(overlayView(s, 'A').division, 'Women', 'a lapsed claim');
  s.singleElimComps['gc:1'].forEach(c => { delete c.winnerOf; });
  assert.equal(overlayView(s, 'A').kind, 'idle', 'an ordinary bracket stays, as before');
});
