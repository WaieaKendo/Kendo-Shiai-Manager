// #218: the opened bracket as a tree. On a wide screen the whole tree; where it does not fit (phones), one round at a
// time, moved with the arrows or a swipe. Pressing a name follows that competitor. Theme tokens (28-brackets.css).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { courtLabel } from '../legacy.ts';
import {
  CARD, ROW, entrantAt, openingRound, treeFit, treeLayout, treePath, treeShift,
  type TreeEntrant, type TreeInput, type TreeMatchInput, type TreePath, type TreeSide,
} from './bracket-tree-model.ts';

const px = (left: number, top: number, more: CSSProperties = {}): CSSProperties => ({ left, top, ...more });

function Side({ m, side, team, path, onFollow }: { m: TreeMatchInput; side: TreeSide; team: boolean; path: TreePath | null; onFollow: () => void }) {
  const s = m[side], mine = path?.on[m.id] === side, won = m.winner === side;
  const points = team && s.points.length ? `${s.points[0]} W · ${s.points[1] ?? 0} P` : s.points.join(' ');
  return (
    <div className={`tree-side side-${side}${won ? ' won' : m.winner ? ' lost' : ''}${mine ? ' mine' : ''}`} data-testid={`tree-${side}`}>
      <span className="tree-side-bar" role="img" aria-label={side === 'red' ? 'Red' : 'White'}></span>
      {s.known
        ? <button type="button" className="tree-name" title={s.name} aria-pressed={mine} onClick={onFollow}><span>{s.name}</span></button>
        : <span className="tree-name open"><span>{s.name}</span></span>}
      {points && <span className="tree-points">{points}</span>}
      {won && <svg className="tree-won" role="img" aria-label="Winner" width="14" height="14" viewBox="0 0 14 14"><path d="M2 7.5 5.5 11 12 3.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>}
    </div>
  );
}

const Arrow = ({ back }: { back?: boolean }) => (
  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20"><path d={back ? 'M13 3 6 10l7 7' : 'm7 3 7 7-7 7'} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

export function BracketTree({ tree, onList }: { tree: TreeInput; onList: () => void }) {
  const view = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [step, setStep] = useState(() => openingRound(tree)); // chosen when the bracket is opened: results that come in do not move the viewer
  const [who, setWho] = useState<TreeEntrant | null>(null);
  const latest = useRef(tree);
  latest.current = tree;
  const swipe = useRef({ x: 0, y: 0, moved: false });
  useLayoutEffect(() => {
    const el = view.current!;
    // A closed dialog is only hidden (width 0): opened again, it starts at the round being played.
    let hidden = false;
    const measure = () => {
      if (!el.clientWidth) { hidden = true; return; }
      if (hidden) { hidden = false; setStep(openingRound(latest.current)); }
      setWidth(el.clientWidth);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const fit = treeFit(tree.rounds.length, width || 1154);
  const at = Math.min(step, fit.steps - 1);
  const go = (to: number) => setStep(Math.max(0, Math.min(fit.steps - 1, to)));
  const layout = treeLayout(tree, Math.max(0, at - 1));
  const path = treePath(tree, who, courtLabel);
  const left = (col: number) => col * (fit.column + fit.gap);
  const all = tree.rounds.flatMap(r => r.matches);
  const shown = tree.rounds.slice(at, at + fit.visible).map(r => r.round);

  // A new round comes with its own heights: bring the followed match, the one being played, or the round's first into sight.
  const before = useRef(at);
  useEffect(() => {
    if (before.current === at) return;
    before.current = at;
    const box = view.current!, scroller = box.closest('.results-bracket-body');
    const round = tree.rounds[at]!.matches, m = round.find(x => path?.on[x.id] || path?.ahead[x.id]) ?? round.find(x => x.live) ?? round[0];
    if (!scroller || !m) return;
    const top = box.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop + layout.at[m.id]!.y;
    if (top < scroller.scrollTop || top + 34 + CARD + 90 > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = top;
  });

  const down = (e: PointerEvent) => { swipe.current = { x: e.clientX, y: e.clientY, moved: false }; };
  const up = (e: PointerEvent) => {
    const dx = e.clientX - swipe.current.x, dy = e.clientY - swipe.current.y;
    if (!fit.slides || Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy)) return;
    swipe.current.moved = true;
    go(at + (dx < 0 ? 1 : -1));
  };

  return (
    <div className={fit.slides ? 'bracket-tree slides' : 'bracket-tree'} data-testid="bracket-tree">
      <div className="tree-follow" aria-live="polite" data-testid="tree-follow">
        <span>{path && <b>{path.name}</b>} {path ? path.status : 'Tap a name to follow its path.'}</span>
        {path && <button type="button" onClick={() => setWho(null)}>Show everyone</button>}
      </div>
      <div ref={view} className="tree-view" onPointerDown={down} onPointerUp={up}
        onClickCapture={e => { const swiped = swipe.current.moved; swipe.current.moved = false; if (swiped && e.detail) e.stopPropagation(); /* detail 0: the keyboard */ }}>
        <div className="tree-canvas" style={{ width: left(tree.rounds.length) - fit.gap, height: layout.height + 34, transform: `translateX(${treeShift(fit, at, width || 1154)}px)` }}>
          {tree.rounds.map((r, i) => <h3 key={r.round} className="tree-round" style={px(left(i), 0, { width: fit.column })}>{r.round}</h3>)}
          {all.flatMap(m => (['red', 'white'] as const).map(side => {
            const from = m[side].from, a = from ? layout.at[from] : undefined, b = layout.at[m.id]!;
            if (!from || !a) return null;
            const y1 = a.y + ROW, y2 = b.y + (side === 'red' ? ROW / 2 : ROW * 1.5), x = left(a.col) + fit.column, end = left(b.col), mid = end - fit.gap / 2;
            const look = `tree-line${a.hidden ? ' folded' : ''}${path?.won[from] ? ' followed' : path?.goesOn[from] ? ' ahead' : ''}`;
            return <span key={`${from}-${m.id}`} aria-hidden="true">
              <i className={look} style={px(x, y1 + 34, { width: mid - x })}></i>
              <i className={`${look} down`} style={px(mid, Math.min(y1, y2) + 34, { height: Math.abs(y1 - y2) + (y1 === y2 ? 0 : 2) })}></i>
              <i className={look} style={px(mid, y2 + 34, { width: end - mid })}></i>
            </span>;
          }))}
          {all.map(m => {
            const p = layout.at[m.id]!, on = path?.on[m.id], ahead = path?.ahead[m.id];
            // Rounds beside the ones shown are only a glimpse: not reachable until the arrows bring them in.
            const away = p.hidden || p.col < at || p.col >= at + fit.visible;
            return (
              <div key={m.id} inert={away} data-testid="tree-match" data-match={m.label} style={px(left(p.col), p.y + 34, { width: fit.column })}
                className={`tree-match${p.hidden ? ' folded' : ''}${m.live ? ' live' : ''}${on ? ' followed' : ahead ? ' ahead' : path && !m.live ? ' dim' : ''}`}>
                <div className="tree-card">
                  {(['red', 'white'] as const).map(side => <Side key={side} m={m} side={side} team={tree.team} path={path}
                    onFollow={() => setWho(path?.on[m.id] === side ? null : entrantAt(tree, m.id, side))} />)}
                </div>
                <div className="tree-foot">
                  <span>{m.label}</span>
                  {m.warning && <button type="button" className="tree-warning" title={m.warning} data-testid="tree-warning" onClick={onList}>⚠ Check in List</button>}
                  {m.court && <span className="tree-court">{m.live ? `Now on ${courtLabel(m.court)}` : courtLabel(m.court)}</span>}
                </div>
              </div>
            );
          })}
          {layout.champion && <div className="tree-champion" data-testid="tree-champion" style={px(left(layout.champion.col), layout.champion.y + 34, { width: fit.column })}><small>Champion</small><b>{layout.champion.name}</b></div>}
        </div>
      </div>
      {fit.slides && (
        <div className="tree-arrows" data-testid="tree-arrows">
          <button type="button" aria-label="Previous round" aria-disabled={at === 0} onClick={() => go(at - 1)}><Arrow back /></button>
          <div aria-live="polite"><b>{shown.length > 1 ? `${shown[0]} to ${shown.at(-1)}` : shown[0]}</b>{shown.length === 1 && <small>Round {at + 1} of {tree.rounds.length}</small>}</div>
          <button type="button" aria-label="Next round" aria-disabled={at === fit.steps - 1} onClick={() => go(at + 1)}><Arrow /></button>
        </div>
      )}
    </div>
  );
}
