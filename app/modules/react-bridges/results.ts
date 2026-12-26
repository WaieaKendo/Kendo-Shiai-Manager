import {saveAuto} from '../sync/cloud-session-and-autosave.ts';
import {ksmSetAward} from '../results/awards-store.ts';
import {renderResultsDashboard} from '../results/results-screen.ts';
import {selectAwards} from '../selectors.ts';
import {showKsmToast} from '../sync/cloud-realtime-save-and-load.ts';
import {getState} from '../../store/index.ts';
// ==========================================================
// React Results (app/react/features/results/, roadmap M.13, #136 step 2)
// The Results screen (#results) is drawn only by React: four islands (the result cards and awards
// editor in #resultsBody, the hero's #resultsTournamentName, the bracket modal's
// #resultsBracketTitle and #resultsBracketBody), mounted by app/react/features/results/main.tsx.
// The islands' input is computed by the module (publish.ts: the placements from resultPlacements(),
// the engine's rule, state.awards, and the modal's division detail, as plain data in
// window.ksmResultsInput / window.ksmResultsBracketInput); legacy only signals.
// renderResultsDashboard() (app/modules/results/results-screen.js) calls ksmRenderResults() below, which dispatches
// ksm:results; openResultsBracket() (results-screen.js) calls ksmRenderResultsBracket(div), which stores the
// division and dispatches ksm:results-bracket, then shows the modal. They must not call a function
// defined in the module: this script runs before it (the module may not exist yet, or at all).
// ksmResultsRequested / ksmResultsBracketRequested tell the module, when it loads, that a signal
// came earlier. tests/golden/results/*.json pin what the islands draw (recorded from the legacy
// Results renderer, removed in M.13).
// The awards editor's buttons call addResultAward() / removeResultAward() (27-) and its inputs'
// change events ksmSetResultAward() below (classic state + saveAuto(): React calls legacy).
// If the React module does not load, Results shows a notice (the end of this file).
// ==========================================================
export function ksmRenderResults(){
  window.ksmResultsRequested=true;
  window.dispatchEvent(new CustomEvent('ksm:results'));
  setTimeout(ksmFollowTypedAward);
}
export function ksmRenderResultsBracket(div){
  window.ksmResultsBracketRequested={div};
  window.dispatchEvent(new CustomEvent('ksm:results-bracket'));
}
// An award input's change (awardsEditorHtml()'s inline handler: state.awards[i].<field>=this.value;saveAuto();
// saveAuto() is the scheduled autosave defined for F11 in app/modules/sync/cloud-session-and-autosave.js).
// The award being typed in is found again by what it holds: another device's awards can have moved it in the list meanwhile (#331).
/** The fields of an award, in the order of its row. */
const KSM_AWARD_FIELDS=['award','name','dojo'] as const;
type AwardText={award?:string;name?:string;dojo?:string};
let ksmTypedAward:{index:number;row:AwardText;count:number;text?:string}|null=null,ksmAwardMoved:{from:number;to:number}|null=null;
const ksmAwardDiffers=(a:AwardText,b?:AwardText)=>KSM_AWARD_FIELDS.filter(k=>String(a[k]??'')!==String(b?.[k]??''));
/**
 * Where the typed award is in the list now: its own row, else still in its place with one field but `field` (the one typed in) changed since on another device
 * (the other two, both filled in, say that it is the same award; `count`: the list is as long as it was), else -1.
 */
function ksmFindAward(list:AwardText[],index:number,{row:typed,count}:{row:AwardText;count:number},field:string):number{
  const changed=ksmAwardDiffers(typed,list[index]),near=(row?:AwardText)=>!!row&&list.length===count&&changed.length===1&&changed[0]!==field&&ksmAwardDiffers(typed,{}).length===3;
  if(list[index]&&!ksmAwardDiffers(typed,list[index]).length)return index;
  const same=list.findIndex(row=>!ksmAwardDiffers(typed,row).length);
  return same>=0?same:near(list[index])?index:-1;
}
/** The field of award `index` has the focus. Tab from an award that has just moved goes on in that award's row. */
export function ksmResultAwardFocused(index){
  if(ksmAwardMoved?.from===index){
    const rows=ksmAwardInputs(),field=rows[index]?.indexOf(document.activeElement as HTMLInputElement)??-1,next=rows[ksmAwardMoved.to]?.[field];
    ksmAwardMoved=null;if(next){next.focus();return}
  }
  const row=selectAwards(getState())?.[index];ksmTypedAward=row?{index,row,count:selectAwards(getState()).length}:null;
}
/** Text typed in the field that has the focus, not saved yet. */
export function ksmResultAwardTyped(text:string){if(ksmTypedAward)ksmTypedAward.text=text}
const ksmAwardInputs=()=>[...document.querySelectorAll('.award-edit-row')].map(r=>[...r.querySelectorAll('input')]);
/** Drawn again with the typed award in another place: the focus goes there, and what was typed so far with it. */
function ksmFollowTypedAward(){
  const typed=ksmTypedAward,rows=typed?ksmAwardInputs():[],field=typed?rows[typed.index]?.indexOf(document.activeElement as HTMLInputElement)??-1:-1;
  if(!typed||field<0)return;
  const to=ksmFindAward(selectAwards(getState())||[],typed.index,typed,KSM_AWARD_FIELDS[field]!),input=rows[to]?.[field];
  if(to===typed.index||!input)return;
  input.value=typed.text??String(selectAwards(getState())[to]?.[KSM_AWARD_FIELDS[field]!]??'');
  ksmAwardMoved=null;input.focus();// leaving the old place saves the text (its change event)
  input.setSelectionRange(input.value.length,input.value.length);
}
export function ksmSetResultAward(index,field,value){
  const typed=ksmTypedAward?.index===index?ksmTypedAward:null,at=typed?ksmFindAward(selectAwards(getState())||[],index,typed,field):index;
  if(at<0){
    ksmTypedAward=null;renderResultsDashboard();
    showKsmToast('Your change to an award was not saved: another device changed it while you were typing. Enter it again.',10000,true);return;
  }
  ksmSetAward(at,{[field]:value});saveAuto();
  if(typed)ksmTypedAward={index,row:selectAwards(getState())[at],count:selectAwards(getState()).length};
  if(at!==index){ksmAwardMoved={from:index,to:at};setTimeout(()=>{ksmAwardMoved=null});renderResultsDashboard()}
}

// If the React module (app/react/main.tsx, a module script after app.js) did not run, say so on
// Results instead of an empty screen, which nothing fills any more (e.g. an offline device whose
// cached copy lacks the module). Module scripts run before DOMContentLoaded, so a working page
// never shows this. Existing styles only (.card, .sub).
function ksmShowResultsModuleMissing(){
  if(window.ksmResultsMounted)return;
  const body=document.getElementById('resultsBody');
  if(!body||document.getElementById('resultsModuleMissing'))return;
  const notice=document.createElement('div');
  notice.id='resultsModuleMissing';notice.className='card';notice.setAttribute('role','alert');notice.setAttribute('data-testid','results-module-missing');
  notice.innerHTML='<h1>Results could not load</h1><p class="sub">Reload the page. If this device is offline, reconnect once so it can download the current version of the app.</p>';
  body.style.display='none';
  body.before(notice);
}

// Load-time side effects (initReactBridges() in ./index.js runs them from app/main.ts, in the order the files used to load).
export function initResultsBridge(){
  document.addEventListener('DOMContentLoaded',ksmShowResultsModuleMissing);
}
