// Edit Bracket (#118), in the Pools view: the matches players start in, by round. Tap a player and then another, or drag one
// onto another, to swap their places. The places are the bridge's copy (app/modules/react-bridges/pools.ts): a swap changes the
// copy and publishes again; Save applies it, Cancel drops it. Theme tokens only (app/styles/30-bracket-editor.css).
import { useState, type DragEvent, type KeyboardEvent } from 'react';
import type { BracketEditMatch, BracketEditSide } from '../../../engine/bracket-edit.ts';
import { BRACKET_EDIT_TEXTS as T, CANCEL_TEXT, bracketEditRounds, bracketSlotLabel, type BracketEditorInput, type BracketEditorPlayer } from './pools-model.ts';

interface BracketEditWindow {
  ksmSwapBracketPlaces?: (a: number, b: number) => unknown;
  ksmSaveBracketEdit?: () => unknown;
  ksmCancelBracketEdit?: () => unknown;
}
const editWindow = (): BracketEditWindow => window as unknown as BracketEditWindow;

export function BracketEditor({ input }: { input: BracketEditorInput }) {
  const [picked, setPicked] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const players = input.matches.flatMap(m => [m.red, m.white]).filter((s): s is BracketEditorPlayer => s.kind === 'player');
  const pick = players.find(p => p.place === picked) ?? null;

  const swap = (from: number, to: BracketEditorPlayer) => {
    const a = players.find(p => p.place === from);
    setPicked(null);
    setOver(null);
    if (!a || a.place === to.place) return;
    setSaid(T.swapped(a.name, to.name));
    editWindow().ksmSwapBracketPlaces?.(a.place, to.place);
  };
  const tap = (s: BracketEditorPlayer) => {
    if (pick) { swap(pick.place, s); return; }
    setSaid(null);
    setPicked(s.place);
  };

  const slot = (match: BracketEditMatch, s: BracketEditSide, color: 'Red' | 'White') => {
    if (s.kind === 'winner') return <div className="bracket-edit-slot bracket-edit-from">{T.winner(s.ref)}</div>;
    if (s.kind === 'bye') return <div className="bracket-edit-slot bracket-edit-from">{T.bye}</div>;
    if (s.kind === 'empty') return <div className="bracket-edit-slot bracket-edit-from"><span className="bracket-edit-place">{s.place}</span>{T.empty}</div>;
    const state = pick?.place === s.place ? ' bracket-edit-picked' : over === s.place ? ' bracket-edit-over' : '';
    // A div with the button role: Firefox does not drag a <button>.
    return (
      <div role="button" tabIndex={0} draggable="true" className={`bracket-edit-slot bracket-edit-player${state}`} aria-pressed={pick?.place === s.place}
        aria-label={bracketSlotLabel(s, match.id, color, pick)} data-testid="bracket-edit-slot" data-place={s.place}
        onClick={() => tap(s)}
        onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tap(s); } }}
        onDragStart={(e: DragEvent) => { e.dataTransfer.setData('text/plain', String(s.place)); e.dataTransfer.effectAllowed = 'move'; setSaid(null); setPicked(s.place); }}
        onDragEnd={() => { setPicked(null); setOver(null); }}
        onDragOver={(e: DragEvent) => { e.preventDefault(); if (over !== s.place) setOver(s.place); }}
        onDragLeave={() => setOver(o => (o === s.place ? null : o))}
        onDrop={(e: DragEvent) => { e.preventDefault(); swap(Number(e.dataTransfer.getData('text/plain')), s); }}>
        <span className="bracket-edit-place">{s.place}</span>
        <span className="bracket-edit-name" data-testid="bracket-edit-name">{s.name}</span>
        <span className="bracket-edit-info">{s.dojo ? `${s.dojo} · ${color}` : color}</span>
      </div>
    );
  };

  return (
    <div className="bracket-edit" data-testid="bracket-editor">
      <h2>{T.heading}</h2>
      <div className="toolbar">
        <button className="primary" onClick={() => { editWindow().ksmSaveBracketEdit?.(); }} data-testid="bracket-edit-save">{T.save}</button>
        <button onClick={() => { editWindow().ksmCancelBracketEdit?.(); }} data-testid="bracket-edit-cancel">{CANCEL_TEXT}</button>
      </div>
      <p className="sub">{T.help}</p>
      {input.moved && <p className="sub" data-testid="bracket-edit-moved">{T.moved}</p>}
      <p className="sub bracket-edit-said" aria-live="polite" data-testid="bracket-edit-said">{pick ? T.picked(pick.name) : said}</p>
      {input.sameClub.length > 0 && (
        <ul className="bracket-edit-warning" role="status" data-testid="bracket-edit-warning">
          {input.sameClub.map(m => <li key={m.id}>{T.sameClub(m)}</li>)}
        </ul>
      )}
      <div className="bracket-edit-rounds">
        {bracketEditRounds(input.matches).map(r => (
          <div key={r.round} className="bracket-edit-round" role="group" aria-label={r.round}>
            <h3>{r.round}</h3>
            {r.matches.map(m => (
              <div key={m.id} className="bracket-edit-match" data-testid="bracket-edit-match" data-node={m.id}>
                <div className="bracket-edit-id">{m.id}</div>
                {slot(m, m.red, 'Red')}
                {slot(m, m.white, 'White')}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
