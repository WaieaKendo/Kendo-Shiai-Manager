// The Overview screen's island: the contents of #director .director-dashboard (the overall card
// and the court cards in #directorCourtGrid), with the same elements, ids, classes and test IDs
// (overview-progress, overview-courts) as the static markup and the legacy renderer
// (renderDirector(), directorMatchRow()) drew, so the Overview CSS and every test apply
// unchanged; tests/golden/overview pins them. publish.ts computes what to show on each
// ksm:overview signal (legacy renderDirector() only dispatches it). Its only buttons are the staff's
// "Move to Court …" (#13). No colors or images of its own: the Overview CSS
// and theme tokens; the white/red name columns keep the legacy side classes.
import { useLayoutEffect, type MouseEvent, useRef, useState, useSyncExternalStore } from 'react';
import {
  BRACKET_PROBLEMS_HELP, BRACKET_PROBLEMS_TITLE, DIVISION_PROGRESS_LABEL, EMPTY_OVERVIEW, NO_MATCH_TEXT, OVERALL_PROGRESS_LABEL, OVERVIEW_KICKER,
  overviewView, type OverviewCourtView, type OverviewInput, type OverviewMatchRowView, type OverviewMoveView, type OverviewMovableInput, type OverviewOrderInput,
} from './overview-model.ts';
import { OVERVIEW_EVENT } from './publish.ts';
import { LIVE_SCORES_EVENT } from '../live-scores/live-scores-model.ts';
import { LiveCourtBlock } from '../live-scores/LiveScores.tsx';


interface OverviewWindow {
  /** The Overview as publish.ts last computed it. */
  ksmOverviewInput?: OverviewInput;
}

const overviewWindow = (): OverviewWindow => window as unknown as OverviewWindow;

function subscribe(onChange: () => void): () => void {
  window.addEventListener(OVERVIEW_EVENT, onChange);
  window.addEventListener(LIVE_SCORES_EVENT, onChange);
  return () => { window.removeEventListener(OVERVIEW_EVENT, onChange); window.removeEventListener(LIVE_SCORES_EVENT, onChange); };
}
const snapshot = (): OverviewInput => overviewWindow().ksmOverviewInput ?? EMPTY_OVERVIEW;

/** directorMatchRow(label, m). */
function MatchRow({ row }: { row: OverviewMatchRowView }) {
  return (
    <div className="director-match-row">
      <div className="director-match-label">{row.label}{row.match?.division && !row.match.note ? ` · ${row.match.division}` : ''}</div>
      {row.match?.note
        ? <div className="director-empty">{row.match.division}: {row.match.note}</div>
        : row.match
        ? (
          <div className="director-match-grid">
            <div className="director-player white">{row.match.white}</div>
            <div className="director-vs">vs</div>
            <div className="director-player red">{row.match.red}</div>
          </div>
        )
        : <div className="director-empty">{NO_MATCH_TEXT}</div>}
    </div>
  );
}

/**
 * A court card's progress bar. The legacy template printed the width into the markup
 * (style="width:50%"); React's style prop would write "width: 50%;", so the attribute is set
 * as the template wrote it.
 */
function CourtBar({ style }: { style: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current && ref.current.getAttribute('style') !== style) ref.current.setAttribute('style', style);
  });
  return <div className="director-progress-track"><div ref={ref} className="director-progress-fill"></div></div>;
}

/** The court's title: a link to its page (/court/a, /court/b); a plain click opens it in the app. */
function CourtTitle({ court }: { court: OverviewCourtView }) {
  if (!court.href) return <h2>{court.title}</h2>;
  const open = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const choose = (window as unknown as { chooseCourt?: (court: string) => void }).chooseCourt;
    if (!choose) return;
    e.preventDefault();
    choose(court.court);
  };
  return <h2><a className="director-court-link" href={court.href} data-testid={`overview-court-link-${court.court}`} aria-label={`${court.title}: open the court page`} onClick={open}>{court.title}</a></h2>;
}

interface MoveWindow {
  KSMCommands?: {
    moveCourtDivision(court: string, division: string, direction: 'up' | 'down'): { ok: boolean; reason?: string };
    resetCourtOrder(court: string): { ok: boolean; reason?: string };
    moveMatches(division: string, keys: readonly string[], court: string): { ok: boolean; reason?: string };
  };
  showKsmToast?: (message: string, duration?: number, isError?: boolean) => void;
}

/** Staff: matches of this court to the other one (#13), in a panel in the card. */
function MoveMatches({ move }: { move: OverviewMoveView }) {
  const [open, setOpen] = useState(false);
  // With three courts staff first say which one; nothing is chosen for them.
  const [picked, setPicked] = useState<string | null>(null);
  const only = move.to.length === 1 ? move.to[0]?.court : undefined;
  const to = only ?? move.to.find(t => t.court === picked)?.court;
  if (!open) return <button type="button" className="secondary director-move-open" aria-expanded={false} onClick={() => { setPicked(null); setOpen(true); }}>{move.label}</button>;
  const send = (division: string, keys: readonly string[], court: string, ask?: string) => {
    if (ask && !window.confirm(ask)) return;
    const w = window as unknown as MoveWindow, result = w.KSMCommands?.moveMatches(division, keys, court);
    // Closed after a move: a second tap must not land on the match that takes this one's place.
    if (result?.ok) setOpen(false);
    else if (result) w.showKsmToast?.(result.reason === 'not-allowed' ? 'Log in as staff to move matches.' : result.reason || '', 5000, true);
  };
  const names = (m: OverviewMovableInput) => `${m.white} vs ${m.red}`;
  const { next } = move;
  return (
    <div className="director-move" role="group" aria-label={move.label}>
      <h3>{move.label}</h3>
      {!next && !move.rest.length && !move.movedHere.length && <p className="director-empty">No match here can be moved now.</p>}
      {!only && (next || move.rest.length > 0) && (
        <div className="director-move-courts" role="group" aria-label="Move to">
          {move.to.map(t => <button type="button" key={t.court} className={t.court === to ? '' : 'secondary'} aria-pressed={t.court === to} data-testid={`overview-move-to-${t.court.toLowerCase()}`} onClick={() => setPicked(t.court)}>{t.name}</button>)}
        </div>
      )}
      {to && next && (
        <button type="button" key={`next ${next.division} ${next.key}`} className="secondary director-move-choice" onClick={() => send(next.division, [next.key], to, next.ask)}>
          <strong>Next match</strong> <span>{names(next)}</span> <small>{next.divisionName}</small>
        </button>
      )}
      {to && move.rest.map(r => <button type="button" key={`rest ${r.division}`} className="secondary director-move-choice" onClick={() => send(r.division, r.keys, to)}><strong>{r.label}</strong></button>)}
      {move.movedHere.length > 0 && (
        <>
          <h4>Moved here</h4>
          <ul>
            {move.movedHere.map(m => (
              <li key={`${m.division} ${m.key}`}>
                <span>{names(m)}</span>
                <button type="button" className="secondary" aria-label={`Move back ${names(m)}`} onClick={() => send(m.division, [m.key], m.back, m.ask)}>Move back</button>
              </li>
            ))}
          </ul>
        </>
      )}
      <button type="button" className="secondary" onClick={() => setOpen(false)}>Close</button>
    </div>
  );
}

/** Staff: the divisions this court has yet to play, with up and down buttons (#13). */
function DivisionOrder({ court, order }: { court: string; order: OverviewOrderInput }) {
  const commands = () => (window as unknown as MoveWindow).KSMCommands;
  const last = order.divisions.length - 1;
  return (
    <div className="director-order" role="group" aria-label="Next divisions" data-testid={`overview-order-${court.toLowerCase()}`}>
      <h3>Next divisions</h3>
      <ol>
        {order.divisions.map((d, i) => (
          <li key={d.division}>
            <span>{d.name}{!d.ready && <small> waiting for other matches</small>}</span>
            <button type="button" className="secondary" disabled={i === 0} aria-label={`${d.name}: earlier`} onClick={() => commands()?.moveCourtDivision(court, d.division, 'up')}>↑</button>
            <button type="button" className="secondary" disabled={i === last} aria-label={`${d.name}: later`} onClick={() => commands()?.moveCourtDivision(court, d.division, 'down')}>↓</button>
          </li>
        ))}
      </ol>
      {order.own && <button type="button" className="secondary" onClick={() => commands()?.resetCourtOrder(court)}>Use the order from Setup</button>}
    </div>
  );
}

function CourtCard({ court }: { court: OverviewCourtView }) {
  return (
    <section className="director-court-card">
      <div className="director-court-head">
        <CourtTitle court={court} />
        <div className="director-division">{court.division}</div>
        <div className="director-round">{court.round}</div>
      </div>
      <div className="director-progress-label"><span>{DIVISION_PROGRESS_LABEL}</span><strong>{court.progress}</strong></div>
      {court.barStyle !== null && <CourtBar style={court.barStyle} />}
      <div className="director-remaining">{court.remaining}</div>
      {court.live && <LiveCourtBlock card={court.live} />}
      <div className="director-match-list">
        {court.rows.map(row => <MatchRow key={row.label} row={row} />)}
      </div>
      {court.order && <DivisionOrder court={court.court} order={court.order} />}
      {court.move && <MoveMatches move={court.move} />}
    </section>
  );
}

/** The contents of #director .director-dashboard. */
export function Overview() {
  const view = overviewView(useSyncExternalStore(subscribe, snapshot, () => EMPTY_OVERVIEW));
  return (
    <>
      <section className="director-overall-card">
        <div className="director-kicker">{OVERVIEW_KICKER}</div>
        <h1 id="directorTournamentName">{view.tournamentName}</h1>
        <div className="director-progress-label">
          <span>{OVERALL_PROGRESS_LABEL}</span>
          <strong id="directorOverallCount" data-testid="overview-progress">{view.count}</strong>
        </div>
        <div className="director-progress-track">
          {/* renderDirector() set style.width, as React's style prop does. */}
          <div id="directorOverallBar" className="director-progress-fill" style={view.barWidth === null ? undefined : { width: view.barWidth }}></div>
        </div>
        <div id="directorOverallRemaining" className="director-remaining">{view.remaining}</div>
      </section>
      {view.bracketProblems.length > 0 && (
        <section className="bracket-health-banner" role="alert" data-testid="bracket-health-banner">
          <h2>{BRACKET_PROBLEMS_TITLE}</h2>
          <p className="sub">{BRACKET_PROBLEMS_HELP}</p>
          <ul>{view.bracketProblems.map((line, i) => <li key={i} data-testid="bracket-health-problem">{line}</li>)}</ul>
        </section>
      )}
      <div id="directorCourtGrid" className="director-court-grid" data-testid="overview-courts">
        {view.courts.map(court => <CourtCard key={court.title} court={court} />)}
      </div>
    </>
  );
}
