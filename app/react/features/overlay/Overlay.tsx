// The stream overlay: a read-only lower third for one court (see overlay-model.ts).
import { courtName } from '../../../engine/courts.ts';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useTournamentRecord, type LiveStatus } from '../live/useTournamentRecord.ts';
import { fitText, type Fit, type FitRule, type Measure } from './fit-text.ts';
import { overlayLayout, overlayView, type OverlayParams, type OverlaySide, type Viewport } from './overlay-model.ts';

function readViewport(): Viewport {
  const type = screen.orientation?.type;
  const deviceLandscape = type ? type.startsWith('landscape') : screen.width > screen.height;
  return { width: window.innerWidth, height: window.innerHeight, deviceLandscape };
}

function useViewport(): Viewport {
  const [viewport, setViewport] = useState(readViewport);
  useEffect(() => {
    const update = (): void => setViewport(prev => {
      const next = readViewport();
      return next.width === prev.width && next.height === prev.height && next.deviceLandscape === prev.deviceLandscape ? prev : next;
    });
    window.addEventListener('resize', update);
    screen.orientation?.addEventListener('change', update);
    return () => {
      window.removeEventListener('resize', update);
      screen.orientation?.removeEventListener('change', update);
    };
  }, []);
  return viewport;
}

// Text sizes and widths in design px; the weights match overlay.css.
const NAME: FitRule = { width: 640, max: 48, min: 34, twoLine: { max: 34, min: 28 } };
const SUB: FitRule = { width: 640, max: 26, min: 20 };
const ROUND: FitRule = { width: 400, max: 28, min: 22 };
/** A row's text width: 1728 less 38 each side; the idle bar is 1100. */
const ROW_WIDTH = 1652;
const IDLE_WIDTH = 1024;

let canvas: CanvasRenderingContext2D | null | undefined;

/** Text width in the page's own font, or null without canvas. */
function measurer(weight: number): Measure | null {
  if (canvas === undefined) canvas = document.createElement('canvas').getContext('2d');
  const ctx = canvas;
  if (!ctx) return null;
  const family = getComputedStyle(document.body).fontFamily;
  return (text, size) => {
    ctx.font = `${weight} ${size}px ${family}`;
    return ctx.measureText(text).width;
  };
}

/** Refitted when the text changes, not on resize. Without canvas: the whole text, free to wrap. */
function useFit(text: string, rule: FitRule, weight: number): Fit & { unfit?: boolean } {
  return useMemo(() => {
    const measure = measurer(weight);
    return measure ? fitText(text, rule, measure) : { size: rule.twoLine?.min ?? rule.min, lines: [text], unfit: true };
  }, [text, rule.width, weight]);
}

function Fitted({ text, fit, className, testId }: { text: string; fit: Fit & { unfit?: boolean }; className: string; testId?: string }) {
  const [first = '', second] = fit.lines;
  // textContent stays the whole text: no space where the break is after a hyphen or inside a word.
  const gap = second === undefined || text.replace(/\s+/g, ' ').includes(first + second.replace(/ …$/, '')) ? '' : ' ';
  return (
    <span className={fit.unfit ? `${className} ov-unfit` : className} data-testid={testId} style={{ fontSize: `calc(var(--u) * ${fit.size})` }}>
      {first}
      {second === undefined ? null : <>{gap}<br />{second}</>}
    </span>
  );
}

function Text({ text, rule, weight, className, testId }: { text: string; rule: FitRule; weight: number; className: string; testId?: string }) {
  const fit = useFit(text, rule, weight);
  return <Fitted text={text} fit={fit} className={className} testId={testId} />;
}

/** COURT A | division | round (or, when idle, the status). */
function CourtLine({ courtText, division, tail, tailTestId, width }: { courtText: string; division: string | null; tail: string; tailTestId?: string; width: number }) {
  const tailFit = useFit(tail, ROUND, 400);
  const bold = measurer(700), plain = measurer(400);
  // The court is uppercase with 0.04em letter spacing; 18 is the gap between the parts.
  const courtWidth = bold ? bold(courtText.toUpperCase(), 28) + 0.04 * 28 * courtText.length : 0;
  const tailWidth = plain ? Math.max(...tailFit.lines.map(line => plain(line, tailFit.size))) : 0;
  const divisionWidth = Math.floor(width - courtWidth - tailWidth - (plain ? 2 * plain('|', 28) : 0) - 4 * 18);
  const separator = <span className="ov-sep" aria-hidden="true">|</span>;
  return (
    <>
      <span className="ov-court" data-testid="overlay-court">{courtText}</span>
      {separator}
      {division ? <><Text text={division} rule={{ width: divisionWidth, max: 28, min: 22 }} weight={400} className="ov-division" testId="overlay-division" />{separator}</> : null}
      <Fitted text={tail} fit={tailFit} className="ov-meta" testId={tailTestId} />
    </>
  );
}

function NextRow({ next }: { next: string }) {
  const label = measurer(800), plain = measurer(400);
  const width = label && plain ? Math.floor(ROW_WIDTH - label('Next:', 25) - plain(' ', 25) - 3) : ROW_WIDTH;
  return (
    <div className="ov-next" data-testid="overlay-next">
      <b>Next:</b> <Text text={next} rule={{ width, max: 25, min: 20 }} weight={400} className="ov-pairing" />
    </div>
  );
}

function SideBlock({ side, color, align }: { side: OverlaySide; color: 'white' | 'red'; align: 'left' | 'right' }) {
  return (
    <div className={`ov-side ov-${color} ov-align-${align}`} data-testid={`overlay-${color}`}>
      <div className="ov-stripe" />
      <div className="ov-who">
        <Text text={side.name} rule={NAME} weight={800} className="ov-name" testId={`overlay-${color}-name`} />
        {side.sub ? <Text text={side.sub} rule={SUB} weight={400} className="ov-sub" testId={`overlay-${color}-sub`} /> : null}
      </div>
      <div className="ov-score">
        <span className="ov-points" data-testid={`overlay-${color}-points`}>{side.points.join(' ')}</span>
        <span className="ov-hansoku" data-testid={`overlay-${color}-hansoku`} data-count={side.hansoku} aria-label={`${side.hansoku} hansoku`}>
          {'▲'.repeat(Math.min(side.hansoku, 4))}
        </span>
      </div>
    </div>
  );
}

const STATUS_TEXT: Partial<Record<LiveStatus, string>> = {
  reconnecting: 'Reconnecting…',
  'not-found': 'Tournament not found',
  deleted: 'Tournament removed',
};

export function Overlay({ params }: { params: OverlayParams }) {
  const { record, status } = useTournamentRecord(params.tournament);
  const viewport = useViewport();
  const layout = overlayLayout(viewport, params);
  const view = overlayView(record?.payload?.state, params.court);

  const style = { '--u': `${layout.unit}px`, ...(layout.mode === 'band' ? { top: `${layout.y}%`, '--band-y': `${layout.y}vh` } : {}) } as CSSProperties;
  const placement = layout.mode === 'band' ? 'ov-band' : `ov-${params.pos}`;
  const statusText = STATUS_TEXT[status];
  // This page has no app store: the third court's name comes with the tournament (#119).
  const courtText = courtName(view.court, record?.payload?.setup);
  const loading = status === 'connecting' && !record;

  return (
    <>
      <div className={`ov-frame ${placement}`} style={style} data-testid="overlay" data-state={loading ? 'loading' : view.kind} data-mode={layout.mode} data-status={status}>
        {loading ? null : view.kind === 'match' ? (
          <>
            <div className="ov-bar" data-testid="overlay-bar">
              {params.red === 'left'
                ? <><SideBlock side={view.red} color="red" align="left" /><SideBlock side={view.white} color="white" align="right" /></>
                : <><SideBlock side={view.white} color="white" align="left" /><SideBlock side={view.red} color="red" align="right" /></>}
            </div>
            <div className={view.next ? 'ov-info' : 'ov-info ov-last'} data-testid="overlay-info">
              <CourtLine courtText={courtText} division={view.division} tail={view.meta} tailTestId="overlay-meta" width={ROW_WIDTH} />
            </div>
            {/* Without a next match the row's height stays, so the rows above do not move. */}
            {view.next ? <NextRow next={view.next} /> : <div className="ov-next-space" />}
          </>
        ) : (
          <div className="ov-idle" data-testid="overlay-idle">
            <CourtLine courtText={courtText} division={view.division} width={IDLE_WIDTH}
              tail={statusText && status !== 'reconnecting' ? statusText : 'No active match'} />
          </div>
        )}
        {status === 'reconnecting' ? <div className="ov-status" data-testid="overlay-status">{statusText}</div> : null}
      </div>
      {params.debug ? (
        <div className="ov-debug" data-testid="overlay-debug">
          {`${viewport.width}×${viewport.height} · page ${layout.pageOrientation} · device ${layout.deviceOrientation} · `}
          {layout.mode === 'band' ? `band y=${layout.y}%` : `normal ${params.pos}`}
          {` · unit ${layout.unit.toFixed(3)} · ${status}${record ? ` · rev ${record.revision}` : ''}`}
        </div>
      ) : null}
    </>
  );
}
