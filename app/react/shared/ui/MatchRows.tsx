// Match rows of the court screen's queue and context panels, the same elements and classes as
// the legacy helpers: alignedMatchRowHtml() (.aligned-match-row), placeholderMatchHtml()
// (.bracket-match) and the bracket round card (.bracket-card).
import { courtLabel } from '../legacy.ts';
import type { AlignedRowView, BracketMatchInput } from './rows-model.ts';
import type { BracketCardView } from './context-model.ts';

export function AlignedRow({ row }: { row: AlignedRowView }) {
  const line = (
    <div className={row.className}>
      <div className="match-name white" data-testid={row.current ? 'current-bout-white-name' : undefined}>{row.white}</div>
      {row.whitePoints.map((p, i) => <div key={i} className={p.className}>{p.text}</div>)}
      <div className={row.statusClass}>{row.status}</div>
      {row.redPoints.map((p, i) => <div key={i} className={p.className}>{p.text}</div>)}
      <div className="match-name red" data-testid={row.current ? 'current-bout-red-name' : undefined}>{row.red}</div>
      {row.court && <div className="ksm-match-court">{courtLabel(row.court)}</div>}
    </div>
  );
  // #215: a staff-only marker under a finished bracket match that cannot be right, and the admin's Reopen action.
  if (!row.warning && !row.reopen) return line;
  return <>{line}
    {row.warning && <div className="bracket-health-marker" role="note" data-testid="bracket-health-marker"><span aria-hidden="true">⚠</span> {row.warning}</div>}
    {row.reopen && <button type="button" className="danger bracket-reopen" data-testid="bracket-reopen" onClick={() => reopenMatch(row.reopen!.div, row.reopen!.nodeId)}>Reopen this match</button>}
  </>;
}

/** The reopen command (app/modules/commands/bracket.ts) through window.KSMCommands: asks first, naming every match it reopens. */
function reopenMatch(div: string, nodeId: string) {
  const commands = (window as unknown as { KSMCommands?: { reopenBracketMatch(d: string, n: string, ask: (summary: string) => boolean): { ok: boolean; reason?: string } } }).KSMCommands;
  if (!commands) return;
  const result = commands.reopenBracketMatch(div, nodeId, summary => window.confirm(summary));
  if (!result.ok && result.reason === 'held-by-other') window.alert('Another device is scoring a later match of this bracket. Ask them to finish or let go of it first, then try again.');
  else if (!result.ok && result.reason !== 'cancelled') window.alert('This match cannot be reopened.');
}

export function BracketMatch({ row }: { row: BracketMatchInput }) {
  return (
    <div className="bracket-match">
      <div className="white"><b>{row.white}</b></div>
      <div className="bracket-status">{row.status}</div>
      <div className="red"><b>{row.red}</b></div>
      {row.court && <div className="ksm-match-court">{courtLabel(row.court)}</div>}
    </div>
  );
}

export function BracketCard({ card }: { card: BracketCardView }) {
  return (
    <div className="bracket-card">
      <div className="bracket-round">{card.round}</div>
      {card.rows.map((r, i) => (r.kind === 'aligned' ? <AlignedRow key={i} row={r} /> : <BracketMatch key={i} row={r} />))}
    </div>
  );
}
