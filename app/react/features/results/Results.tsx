// The Results screen's islands: the contents of #resultsBody (result cards, Special Awards
// editor), the tournament name in the hero (#resultsTournamentName) and the bracket modal's
// title and body (#resultsBracketTitle, #resultsBracketBody), with the same elements, classes
// and test IDs as the legacy Results renderer drew (tests/golden/results pins them), so the
// Results CSS and every test apply unchanged. renderResultsDashboard() and openResultsBracket()
// (app/js) publish what to show (ksm:results, ksm:results-bracket); the modal's visibility, its
// Escape key and close button stay legacy markup and code.
//
// Every button and input calls the same legacy code as the legacy inline handlers
// (openResultsBracket(), addResultAward(), removeResultAward(), and an award field's change:
// ksmSetResultAward()). The awards inputs are uncontrolled, as the legacy markup's were: typing
// changes nothing until the input's change event (leaving it, Enter), which writes state.awards.
// When Results is drawn again an input shows state.awards like a freshly drawn legacy input,
// except the one being typed in, which keeps its focus and text.
// No colors or images of its own: the Results CSS and theme tokens; the brackets are the court
// screen's components.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BracketTree } from '../../shared/ui/BracketTree.tsx';
import { type TreeInput } from '../../shared/ui/bracket-tree-model.ts';
import { Bracket } from '../../shared/ui/CourtContext.tsx';
import { EditResult } from './EditResult.tsx';
import {
  EMPTY_RESULTS, EMPTY_RESULTS_BRACKET, NO_AWARDS_TEXT, NO_DIVISIONS_TEXT, RESULTS_BRACKET_EVENT, RESULTS_EVENT,
  resultsBracketView, resultsView, tournamentNameText,
  type AwardInput, type ResultCardView, type ResultDetailView, type ResultsBracketInput, type ResultsInput,
} from './results-model.ts';


type AwardField = keyof AwardInput;

interface ResultsWindow {
  /** The Results screen as renderResultsDashboard() last published it. */
  ksmResultsInput?: ResultsInput;
  /** The bracket modal as openResultsBracket() last published it. */
  ksmResultsBracketInput?: ResultsBracketInput;
  openResultsBracket?: (division: string) => void;
  addResultAward?: () => void;
  removeResultAward?: (index: number) => void;
  ksmResultAwardFocused?: (index: number) => void;
  ksmResultAwardTyped?: (text: string) => void;
  ksmSetResultAward?: (index: number, field: AwardField, value: string) => void;
}

const resultsWindow = (): ResultsWindow => window as unknown as ResultsWindow;

const subscribeTo = (event: string) => (onChange: () => void): (() => void) => {
  window.addEventListener(event, onChange);
  return () => window.removeEventListener(event, onChange);
};
const subscribeResults = subscribeTo(RESULTS_EVENT);
const subscribeBracket = subscribeTo(RESULTS_BRACKET_EVENT);
const resultsSnapshot = (): ResultsInput => resultsWindow().ksmResultsInput ?? EMPTY_RESULTS;
const bracketSnapshot = (): ResultsBracketInput => resultsWindow().ksmResultsBracketInput ?? EMPTY_RESULTS_BRACKET;

const useResults = () => useSyncExternalStore(subscribeResults, resultsSnapshot, () => EMPTY_RESULTS);
const useResultsBracket = () => useSyncExternalStore(subscribeBracket, bracketSnapshot, () => EMPTY_RESULTS_BRACKET);

/** resultCardHtml(div). */
function ResultCard({ card }: { card: ResultCardView }) {
  const open = () => resultsWindow().openResultsBracket?.(card.division);
  const title = <>
    <h2 className="result-card-title" data-testid="result-card-title">{card.name || card.division}</h2>
    {card.court && <div className={card.court.live ? 'result-card-court live' : 'result-card-court'} data-testid="result-card-court">{card.court.text}</div>}
  </>;
  if (card.kind === 'progress') {
    return (
      <article className={card.placeholder ? 'result-progress-card result-placeholder-card' : 'result-progress-card'} data-testid="result-card">
        {title}
        <div className="result-progress-message">{card.message}</div>
        {card.button !== null && <div className="result-card-footer"><button className="view-bracket-link" onClick={open}>{card.button}</button></div>}
      </article>
    );
  }
  return (
    <article className="result-award-card" data-testid="result-card">
      {title}
      <div className="result-card-rule"></div>
      <div className="placement-list">
        {card.rows.map((row, i) => (
          <div key={i} className={row.className} data-testid="placement-row">
            <div className={row.ribbonClass}></div>
            <div className="placement-label" data-testid="placement-place">{row.place}</div>
            <div className="placement-name" data-testid="placement-name">{row.name}</div>
          </div>
        ))}
      </div>
      <div className="result-card-footer">
        <button className="view-bracket-link" onClick={open}>{card.button}</button>
      </div>
    </article>
  );
}

/**
 * One award field. Uncontrolled like the legacy input: its change event (not React's per
 * keystroke onChange) calls the legacy handler. Drawn again, it shows the published value
 * (as the legacy markup, redrawn, did), unless it has the focus: then the text being typed stays.
 */
function AwardField({ index, field, label, value }: { index: number; field: AwardField; label: string; value: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const at = useRef(index);
  at.current = index;
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el !== document.activeElement && el.value !== value) el.value = value;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const change = () => resultsWindow().ksmSetResultAward?.(at.current, field, el.value);
    const focus = () => resultsWindow().ksmResultAwardFocused?.(at.current);
    el.addEventListener('change', change);
    el.addEventListener('focus', focus);
    const typed = () => resultsWindow().ksmResultAwardTyped?.(el.value);
    el.addEventListener('input', typed);
    return () => { el.removeEventListener('change', change); el.removeEventListener('focus', focus); el.removeEventListener('input', typed); };
  }, [field]);
  return <input ref={ref} aria-label={label} defaultValue={value} />;
}

/** Owner decision 8 (#29): a spectator's special awards, read-only (award, recipient, dojo). */
function AwardsList({ awards }: { awards: AwardInput[] }) {
  return (
    <section className="results-awards-card">
      <h2 className="results-awards-title">Special Awards</h2>
      <div className="awards-editor awards-readonly">
        {awards.length
          ? awards.map((a, i) => (
            <div key={i} className="award-view-row" data-testid="award-row">
              <b>{a.award}</b>{a.name && <span>{a.name}</span>}{a.dojo && <span className="small">{a.dojo}</span>}
            </div>
          ))
          : <div className="results-empty">{NO_AWARDS_TEXT}</div>}
      </div>
    </section>
  );
}

/** awardsEditorHtml(). */
function AwardsEditor({ awards }: { awards: AwardInput[] }) {
  return (
    <section className="results-awards-card">
      <h2 className="results-awards-title">Special Awards</h2>
      <div className="awards-editor">
        {awards.length
          ? awards.map((a, i) => (
            <div key={i} className="award-edit-row">
              <AwardField index={i} field="award" label="Award name" value={a.award} />
              <AwardField index={i} field="name" label="Recipient name" value={a.name} />
              <AwardField index={i} field="dojo" label="Dojo" value={a.dojo} />
              <button className="award-remove" onClick={() => resultsWindow().removeResultAward?.(i)} aria-label="Remove award">×</button>
            </div>
          ))
          : <div className="results-empty">{NO_AWARDS_TEXT}</div>}
      </div>
      <div className="award-add-row">
        <button className="primary" onClick={() => resultsWindow().addResultAward?.()}>+ Add Award</button>
      </div>
    </section>
  );
}

/** The contents of #resultsBody: renderResultsDashboard()'s cards, then the awards editor. */
export function ResultsBody() {
  const view = resultsView(useResults());
  if (view.kind === 'empty') return null;
  return (
    <>
      {view.sections.map(section => (
        <SectionFragment key={section.heading} heading={section.heading} cards={section.cards} />
      ))}
      {view.noDivisions && <div className="results-empty">{NO_DIVISIONS_TEXT}</div>}
      {view.readOnly ? <AwardsList awards={view.awards} /> : <AwardsEditor awards={view.awards} />}
    </>
  );
}

function SectionFragment({ heading, cards }: { heading: string; cards: ResultCardView[] }) {
  return (
    <>
      <div className="results-section-heading">{heading}</div>
      <div className="results-card-grid">{cards.map((card, i) => <ResultCard key={i} card={card} />)}</div>
    </>
  );
}

/** #resultsTournamentName (the hero's kicker). */
export function ResultsTournamentName() {
  return <>{tournamentNameText(useResults())}</>;
}

/** The pools' tables of an opened bracket. */
function PoolResults({ pools }: { pools: Extract<ResultDetailView, { kind: 'pools' }>['pools'] }) {
  return (
    <div className="context-box">
      <h2>Pool Results</h2>
      {pools.map((pool, i) => (
        <div key={i} className="bracket-card">
          <div className="bracket-round">{pool.title}</div>
          {pool.standings.map((row, j) => (
            <div key={j} className="stand-row">
              <span>{row.rank}</span>
              <div><b>{row.name}</b><div className="small">{row.dojo}</div></div>
              <b>{row.wins}{row.tiebreak ? '*' : ''}</b><b>{row.pts}{row.tiebreak ? '*' : ''}</b>
            </div>
          ))}
          {pool.tiebreakNote && <div className="small pool-tiebreak-note" data-testid="results-pool-tiebreak-note">{pool.tiebreakNote}</div>}
        </div>
      ))}
    </div>
  );
}

/** One division's opened bracket: the tree (#218), with the round-by-round list one press away. */
let showList = false; // the last choice, for the next bracket opened on this page
function ResultTree({ tree, detail }: { tree: TreeInput; detail: ResultDetailView }) {
  const [list, setList] = useState(showList);
  const choose = (next: boolean) => { showList = next; setList(next); };
  const listButton = useRef<HTMLButtonElement>(null);
  const staff = tree.rounds.some(r => r.matches.some(m => m.reopen));
  return (
    <>
      <div className="bracket-view-choice" role="group" aria-label="Show as">
        <button type="button" aria-pressed={!list} data-testid="bracket-view-tree" onClick={() => choose(false)}>Bracket</button>
        <button ref={listButton} type="button" aria-pressed={list} data-testid="bracket-view-list" onClick={() => choose(true)}>List</button>
      </div>
      {list ? <ResultDetail detail={detail} /> : <>
        <BracketTree tree={tree} onList={() => { choose(true); listButton.current?.focus(); }} />
        {staff && <p className="small tree-staff-note">To reopen a finished match, choose List.</p>}
        {detail.kind === 'pools' && <PoolResults pools={detail.pools} />}
      </>}
    </>
  );
}

/** completedResultDetailHtml(div). */
function ResultDetail({ detail }: { detail: ResultDetailView }) {
  if (detail.kind === 'bracket') return <Bracket bracket={detail.bracket} />;
  return (
    <div className="context-split">
      <PoolResults pools={detail.pools} />
      <div className="context-box"><h2>Championship Bracket</h2><Bracket bracket={detail.bracket} /></div>
    </div>
  );
}

/** #resultsBracketTitle: the division of the last opened bracket. */
export function ResultsBracketTitle() {
  const view = resultsBracketView(useResultsBracket());
  const court = view.kind === 'empty' ? undefined : view.court;
  return <>{view.title}{court && <div className={court.live ? 'ksm-bracket-court live' : 'ksm-bracket-court'}>{court.text}</div>}</>;
}

/** #resultsBracketBody: the last opened division's pools and bracket, or team results. */
export function ResultsBracketBody() {
  const view = resultsBracketView(useResultsBracket());
  if (view.kind === 'empty') return null;
  return <OpenedDivision key={view.edit?.division ?? view.title} view={view} />;
}

/** The opened division: its bracket or results, or (#13, staff) the editor of a finished match in its place. */
function OpenedDivision({ view }: { view: Extract<ReturnType<typeof resultsBracketView>, { kind: 'bracket' }> }) {
  // The opening the editor was asked for in: opened again, the division shows its bracket.
  const [editing, setEditing] = useState(0);
  if (view.edit && editing === view.edit.opened) return <EditResult division={view.edit.division} onClose={() => setEditing(0)} />;
  return <>
    {view.edit && <button type="button" className="edit-result-open" data-testid="edit-result-open" onClick={() => setEditing(view.edit?.opened ?? 0)}>Edit a result</button>}
    <OpenedResults view={view} />
  </>;
}
function OpenedResults({ view }: { view: Extract<ReturnType<typeof resultsBracketView>, { kind: 'bracket' }> }) {
  return view.tree ? <ResultTree key={view.title} tree={view.tree} detail={view.detail} /> : <ResultDetail detail={view.detail} />;
}
