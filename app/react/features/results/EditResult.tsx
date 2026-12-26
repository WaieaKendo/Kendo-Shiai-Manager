// "Edit a result" in an opened division (#13, 1.8), staff and scorekeepers only: pick a finished match, correct its score, see
// what else changes, save. Everything it shows and does comes from window.KSMCommands (app/modules/commands/edit-result.ts).
import { useState } from 'react';
import {
  EDIT_POINTS, canAddPoint, withFusen, withHansoku, withPoint, withoutPoint,
  type EditableResult, type EditedScore, type EditSide, type ResultEditPreview,
} from './edit-result-model.ts';

interface EditCommands {
  editableResults(division: string): EditableResult[];
  previewResultEdit(division: string, id: string, score: EditedScore, seen: string): ResultEditPreview;
  saveResultEdit(division: string, id: string, score: EditedScore, seen: string): { ok: boolean; reason?: string };
}
const commands = (): EditCommands | undefined => (window as unknown as { KSMCommands?: EditCommands }).KSMCommands;

function SideEditor({ side, name, score, onChange }: { side: EditSide; name: string; score: EditedScore; onChange: (score: EditedScore) => void }) {
  const white = side === 'W', points = white ? score.wp : score.rp, fouls = white ? score.wt : score.rt, color = white ? 'White' : 'Red';
  return (
    <fieldset className={`edit-result-side ${white ? 'white' : 'red'}`} data-testid={`edit-result-${white ? 'white' : 'red'}`}>
      <legend>{color}: {name}</legend>
      <div className="edit-result-points">
        {points.length ? points.map((p, i) => (
          <button key={i} type="button" onClick={() => onChange(withoutPoint(score, side, i))} aria-label={`Remove ${color}'s point ${p}`}>{p} <span aria-hidden="true">×</span></button>
        )) : <span className="small">No points</span>}
      </div>
      <div className="edit-result-buttons">
        {EDIT_POINTS.map(([letter, title]) => (
          <button key={letter} type="button" disabled={!canAddPoint(score, side)} aria-label={`${color} ${title}`} title={title} onClick={() => onChange(withPoint(score, side, letter))}>{letter}</button>
        ))}
        <button type="button" onClick={() => onChange(withFusen(side))} aria-label={`${color} wins by Fusen-sho`}>Fusen-sho</button>
      </div>
      <div className="edit-result-hansoku">
        <span>Hansoku: <b>{fouls}</b></span>
        <button type="button" disabled={!fouls} aria-label={`${color}: one hansoku less`} onClick={() => onChange(withHansoku(score, side, -1))}>−</button>
        <button type="button" aria-label={`${color}: one hansoku more`} onClick={() => onChange(withHansoku(score, side, 1))}>+</button>
      </div>
    </fieldset>
  );
}

function MatchEditor({ division, match, onDone }: { division: string; match: EditableResult; onDone: (saved: string) => void }) {
  const [score, setScore] = useState(match.score), [seen] = useState(match.seen), [failed, setFailed] = useState('');
  const preview = commands()?.previewResultEdit(division, match.id, score, seen);
  const save = () => {
    const result = commands()?.saveResultEdit(division, match.id, score, seen);
    if (result?.ok) onDone(`Saved: ${match.white} vs ${match.red}.`); else setFailed(result?.reason || 'The result was not saved.');
  };
  return (
    <div data-testid="edit-result-match">
      <h3>{match.label}</h3>
      <div className="edit-result-sides">
        <SideEditor side="W" name={match.white} score={score} onChange={setScore} />
        <SideEditor side="R" name={match.red} score={score} onChange={setScore} />
      </div>
      <div role="status" className={preview && !preview.ok && preview.text ? 'edit-result-why refused' : 'edit-result-why'} data-testid="edit-result-preview">
        {failed || preview?.text || 'Change the score above. Nothing is saved until you press Save.'}
        {!!preview?.changes.length && <ul>{preview.changes.map((c, i) => <li key={i}>{c}</li>)}</ul>}
      </div>
      <div className="row edit-result-actions">
        <button type="button" className="primary" disabled={!preview?.ok} onClick={save} data-testid="edit-result-save">Save result</button>
        <button type="button" onClick={() => onDone('')}>Cancel</button>
      </div>
      <p className="small">Undo cannot take this back. To change it again, edit it again.</p>
    </div>
  );
}

/** The editor in place of the division's bracket; `onClose` goes back to it. */
export function EditResult({ division, onClose }: { division: string; onClose: () => void }) {
  const [id, setId] = useState<string | null>(null), [saved, setSaved] = useState(''), [find, setFind] = useState('');
  const all = commands()?.editableResults(division) ?? [], match = all.find(m => m.id === id);
  const words = find.trim().toLowerCase(), list = words ? all.filter(m => `${m.label} ${m.white} ${m.red}`.toLowerCase().includes(words)) : all;
  if (match) return <div className="edit-result"><MatchEditor key={match.id} division={division} match={match} onDone={text => { setId(null); setSaved(text); }} /></div>;
  return (
    <div className="edit-result" data-testid="edit-result">
      <div className="row edit-result-head">
        <h3>Edit a result</h3>
        <button type="button" onClick={onClose} data-testid="edit-result-close">Back</button>
      </div>
      {saved && <p role="status" data-testid="edit-result-saved">{saved}</p>}
      {id && !match && <p role="status">That match is not finished any more.</p>}
      <input type="search" value={find} onChange={e => setFind(e.target.value)} placeholder="Find a name" aria-label="Find a finished match by name" />
      {list.length ? (
        <ul className="edit-result-list">
          {list.map(m => (
            <li key={m.id}>
              <button type="button" onClick={() => { setSaved(''); setId(m.id); }} data-testid="edit-result-pick">
                <span className="small">{m.label}</span>
                <b>{m.white} {m.score.wp.join('') || '–'} : {m.score.rp.join('') || '–'} {m.red}</b>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="small">{all.length ? 'No finished match has that name.' : 'No match of this division is finished yet.'}</p>}
    </div>
  );
}
