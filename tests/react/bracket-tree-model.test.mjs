import test from 'node:test';
import assert from 'node:assert/strict';
import { teamBracketNodesForCount } from '../../app/engine/index.ts';
import { CARD, ROW, entrantAt, matchTitle, openingRound, treeFit, treeLayout, treePath, treeShift } from '../../app/react/shared/ui/bracket-tree-model.ts';

const court = c => `Court ${c}`;
/** The bracket the app draws for `n` entrants, "E1".."En"; `wins`: match id -> winning side. */
function bracket(n, wins = {}) {
  const nodes = teamBracketNodesForCount(n, () => 'A'), made = {};
  const side = s => !s ? { name: 'Bye', points: [], known: false, bye: true }
    : s.team ? { name: `E${s.team}`, points: [], known: true } : from(s.ref);
  const from = ref => {
    const m = made[ref], on = m.red.bye ? 'white' : m.white.bye ? 'red' : m.winner, won = on && m[on];
    return { name: won?.known ? won.name : `Winner ${ref}`, points: [], known: !!won?.known, from: ref };
  };
  const rounds = [];
  for (const x of nodes) {
    const m = made[x.id] = { id: x.id, label: x.round === 'Final' ? 'Final' : x.id, red: side(x.left), white: side(x.right), court: 'A', ...(wins[x.id] ? { winner: wins[x.id] } : {}) };
    const last = rounds.find(r => r.round === x.round);
    if (last) last.matches.push(m); else rounds.push({ round: x.round, matches: [m] });
  }
  return { team: false, rounds };
}

test('every size of bracket: no matches overlap, no lines cross, one match before another runs straight', () => {
  for (let n = 2; n <= 32; n++) {
    const tree = bracket(n), rounds = tree.rounds.length;
    for (let base = 0; base < rounds; base++) {
      const { at, height } = treeLayout(tree, base);
      tree.rounds.forEach((r, col) => {
        const ys = r.matches.map(m => at[m.id]);
        if (col < base) return assert.ok(ys.every(p => p.hidden), `${n}: round ${col} is folded`);
        ys.forEach((p, i) => {
          assert.ok(!p.hidden && p.y >= 0 && p.y + CARD <= height, `${n}/${base}`);
          assert.equal(p.col, col);
          if (i) assert.ok(p.y - ys[i - 1].y >= CARD, `${n}/${base}: ${r.matches[i].id} is over ${r.matches[i - 1].id}`);
        });
        r.matches.forEach(m => {
          const red = m.red.from && at[m.red.from], white = m.white.from && at[m.white.from], y = at[m.id].y;
          const shown = p => p && !p.hidden;
          if (shown(red) && shown(white)) assert.ok(red.y < white.y, `${n}: ${m.id}'s lines cross`);
          else if (shown(red)) assert.equal(red.y + ROW, y + ROW / 2);
          else if (shown(white)) assert.equal(white.y + ROW, y + ROW * 1.5);
        });
      });
    }
  }
});

test('a later round of a large bracket is not screens tall on a phone', () => {
  const tree = bracket(32), whole = treeLayout(tree).height;
  assert.ok(whole > 1700);
  assert.ok(treeLayout(tree, tree.rounds.length - 2).height < 250);
});

test('a path: the matches played, the next one and the ones after it', () => {
  const tree = bracket(10, { P1: 'white', QF2: 'red' }); // P1: E7 v E8; QF2: the winner of P1 v E3
  const path = treePath(tree, entrantAt(tree, 'SF1', 'white'), court);
  assert.deepEqual([path.name, path.status], ['E8', 'Next: Semifinal 1, Court A']);
  assert.deepEqual(path.on, { P1: 'white', QF2: 'red', SF1: 'white' });
  assert.deepEqual(Object.keys(path.won), ['P1', 'QF2']);
  assert.deepEqual([Object.keys(path.ahead), Object.keys(path.goesOn)], [['F'], ['SF1']]);
  // The same entrant wherever the name is pressed; the loser of P1 is out.
  assert.deepEqual(entrantAt(tree, 'QF2', 'red'), entrantAt(tree, 'P1', 'white'));
  const out = treePath(tree, entrantAt(tree, 'P1', 'red'), court);
  assert.deepEqual([out.name, out.status, Object.keys(out.ahead)], ['E7', 'Out in Play-in 1', []]);
});

test('a path stays the entrant\'s: a result that is reopened, a place not decided yet, the champion and a live match', () => {
  const start = entrantAt(bracket(10, { P1: 'white' }), 'QF2', 'red');
  assert.equal(treePath(bracket(10), start, court).status, 'Next: Play-in 1, Court A');
  assert.equal(treePath(bracket(10), { match: 'F', side: 'red' }, court), null);
  const three = bracket(3, { SF1: 'red', F: 'red' });
  assert.equal(treePath(three, entrantAt(three, 'F', 'red'), court).status, 'Champion');
  assert.equal(treeLayout(three).champion.name, 'E1');
  const live = bracket(4);
  live.rounds[0].matches[1].live = true;
  assert.equal(treePath(live, { match: 'SF2', side: 'red' }, court).status, 'Now in Semifinal 2 on Court A');
});

test('a bye goes on without a match', () => {
  const tree = bracket(5, { QF1: 'white' }); // SF1: the winner of QF1, then a bye
  const path = treePath(tree, { match: 'QF1', side: 'white' }, court);
  assert.equal(path.status, 'Next: Final, Court A');
  assert.deepEqual(Object.keys(path.won), ['QF1', 'SF1']);
});

test('empty places: the other entrant goes on, and a match with nobody in it does not hold the bracket open', () => {
  const bye = { name: 'Bye', points: [], known: false, bye: true }, tree = bracket(4);
  const [sf1, sf2] = tree.rounds[0].matches, final = tree.rounds[1].matches[0];
  sf1.white = bye;
  final.red = { ...final.red, name: sf1.red.name, known: true };
  assert.equal(treePath(tree, { match: 'SF1', side: 'red' }, court).status, 'Next: Final, Court A');
  sf2.red = sf2.white = bye;
  final.white = { ...bye, from: 'SF2' };
  assert.equal(openingRound(tree), 1);
  assert.equal(treePath(tree, { match: 'SF1', side: 'red' }, court).status, 'Champion');
  assert.equal(treeLayout(tree).champion.name, sf1.red.name);
});

test('titles of matches', () => {
  assert.equal(matchTitle('Round of 16', { label: 'R16-3' }), 'Round of 16, match 3');
  assert.equal(matchTitle('Final', { label: 'Final' }), 'Final');
});

test('the round a phone opens on: the live one, else the first to be played, else the last', () => {
  const live = bracket(8, { QF1: 'red' });
  live.rounds[1].matches[0].live = true;
  assert.deepEqual([openingRound(live), openingRound(bracket(8, { QF1: 'red' })), openingRound(bracket(2, { F: 'red' }))], [1, 0, 0]);
  assert.equal(openingRound(bracket(4, { SF1: 'red', SF2: 'red' })), 1);
});

test('the tree fits whole on a computer and one round at a time on a phone, never past its edges', () => {
  assert.deepEqual([treeFit(4, 1198).slides, treeFit(4, 1198).column], [false, 255]);
  for (const width of [320, 340, 374, 560, 720, 980, 1198]) for (let rounds = 1; rounds <= 6; rounds++) {
    const fit = treeFit(rounds, width);
    assert.equal(fit.steps, rounds - fit.visible + 1);
    for (let at = 0; at < fit.steps; at++) {
      const left = treeShift(fit, at, width) + at * (fit.column + fit.gap), right = left + fit.visible * fit.column + (fit.visible - 1) * fit.gap;
      assert.ok(left >= 0 && right <= width, `${width}px, ${rounds} rounds, step ${at}: ${left}..${right}`);
    }
  }
  assert.equal(treeFit(4, 374).visible, 1);
});
