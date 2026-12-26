import {ksmTeamNameCorrection} from '../registration/name-correction.ts';
import {getState} from '../../store/index.ts';
import {selectAllMatches,selectCompetitors,selectDivisions,selectExhibitions,selectGenerated,selectPools,selectRegMode,selectTeams} from '../selectors.ts';
import {ksmIndividualDivisions} from '../setup/divisions-store.ts';
import {renderDivisions} from '../court/court-match-order.ts';
import {ksmSetting,scheduleAutoSave} from '../sync/cloud-session-and-autosave.ts';
import {regTab} from '../navigation.ts';
import {ksmText} from './court.ts';
import {renderExhibitions,renderReg,renderTeams,updateComp} from '../registration/registration.ts';
import {ksmAssignTeamDivision,ksmDivisionName,ksmTeamDivisions} from '../registration/team-divisions.ts';
import {renderTournamentStatus} from '../registration/validation.ts';
import {isReadOnlySession} from '../session/staff-session-and-library.ts';
import {showKsmToast} from '../sync/cloud-realtime-save-and-load.ts';
import {ksmFollowRosterEdit,ksmIsTeamPosition,ksmRosterEditNotice} from '../registration/team-substitute.ts';
import {ksmAddPeople,ksmCurrentPerson,ksmCyclePersonStatus,ksmRemovePerson,ksmUpdatePerson} from '../registration/people-store.ts';
// ==========================================================
// React Registration, parts 1 and 2 (app/react/features/registration/, roadmap M.13, #136 step 2)
// Registration draws two parts with React islands, mounted by app/react/features/registration/main.tsx:
// the individual players table (#regTable) and the contents of the tournament status card
// (#tournamentStatusCard); part 2, the team cards, the exhibition table and the tab bar, is the
// second half of this file. The islands' input is computed by the module (publish.ts: the rows
// the filter lets through, the status card's counts, the team cards, the exhibition rows and the
// tab, as plain data in window.ksmRegistrationPlayersInput, ...StatusInput, ...TeamsInput,
// ...ExhibitionsInput and ...TabInput); legacy only signals. renderReg(),
// renderTeams(), renderExhibitions() (app/modules/registration/registration.js), renderTournamentStatus()
// (registration/validation.js) and regTab() (app/modules/navigation.js) call the stubs below, which record the request on window
// (ksmRegistrationPlayersRequested = true, ...StatusRequested = {valid,competitors,divisions,errors},
// ...TeamsRequested = true, ...ExhibitionsRequested = true, ...TabRequested = {mode}) and dispatch
// ksm:registration-players, -status, -teams, -exhibitions or -tab. They must not call a function
// defined in the module: this script runs before it (the module may not exist yet, or at all). The
// module computes each input on its event and, once, when it loads, for a request that came earlier.
// tests/golden/registration*/*.json (recorded from the legacy renderer) pin what the islands draw.
// The islands' controls call ksmUpdateCompetitor(), cycleCompetitorStatus() (03), ksmRemoveCompetitor(),
// ksmSetTeamField(), cycleTeamStatus(), ksmRemoveTeam(), ksmSetExhibitionField(),
// ksmCycleExhibitionStatus() and ksmRemoveExhibition() below, regTab() (23), as the inline handlers did.
// What stays here, and why:
// - every action (row, team and exhibition edits, remove, Paste from Excel, Import CSV): React and the
//   inline handlers call them and they read classic state synchronously.
// - the F17/F20 binding state the actions read: ksmBindRegistrationRow(), ksmBindRegistrationEntry(),
//   ksmRegistrationRowCompetitors, ksmRegistrationEntries, the stale flags (ksmRegistrationRowsStale,
//   ksmTeamsStale, ksmExhibitionsStale) and ksmBlurRedrawn(). The module binds each row through
//   them, and sets and clears the stale flags as window properties, in the order the render
//   functions had (compute, blur the focused field, compute again if the blur set the flag, publish).
// - ksmHtmlText(): 21- and 44- call it; the module reads it through shared/legacy.ts.
// - #teamDivisionFilter's options (DOM work, rebuilt by ksmRenderTeams() before it signals).
// The toolbars and their buttons and the filters (#regFilter, #teamFilter, read by id) stay legacy
// markup (app/index.html). If the React module does not load, Registration shows notices in place of
// the tables (the end of this file).
// ==========================================================
// A text as the legacy markup showed it: esc() (String(x||'')) and then the HTML parser, which
// turns CR LF and a lone CR into LF (in text and attribute values alike).
export function ksmHtmlText(s?){return ksmText(s).replace(/\r\n?/g,'\n')}
// F17: a row's fields belong to the competitor the row showed, not to a place in the list. The
// redraw commits the field being edited (its change event) after the new list is in place, so an
// applied live update (a 409 rebase, the cloud copy loaded, Staff Login with queued work) used to
// write the typed text into whichever competitor the new list had at that row. The row remembers
// its competitor (the object); a new list from another device has new objects, so there the
// competitor is the one entry with every field as the row showed it. If there is none (removed,
// or changed on the other device too) or more than one, the edit is dropped with a notice.
// (var, the map made on first use: renderReg() runs at boot, before this part of app.js.)
let ksmRegistrationRowCompetitors:WeakMap<object,any>|null=null;
// Written from outside through window (the React registration module clears it; tests set it): setKsmRegistrationRowsStale().
export let ksmRegistrationRowsStale=false;
export function setKsmRegistrationRowsStale(value?){ksmRegistrationRowsStale=value}
export function ksmBindRegistrationRow(competitor?,row?){
  if(!ksmRegistrationRowCompetitors)ksmRegistrationRowCompetitors=new WeakMap();
  ksmRegistrationRowCompetitors.set(row,competitor);return row;
}
function ksmSameCompetitor(a?,b?){return ['name','dojo','division','seed','status','draw'].every(k=>String(a?.[k]??'')===String(b?.[k]??''))}
// A row's field changed (its change event): what the inline onchange's updateComp(index,...) did,
// for the competitor the row belongs to.
export function ksmUpdateCompetitor(row?,key?,value?){
  // #15 PR 10: the row object it showed, or the one an edit since made of it (people-store.js, as identity did).
  const competitor=ksmCurrentPerson(ksmRegistrationRowCompetitors?.get(row));
  let index=competitor?selectCompetitors(getState()).indexOf(competitor):row.index;
  if(index<0){
    const same=selectCompetitors(getState()).map((c,i)=>ksmSameCompetitor(c,competitor)?i:-1).filter(i=>i>=0);
    if(same.length!==1){
      showKsmToast(`Your change to ${competitor.name||'a player'} was not saved: the player list was updated from another device while you were typing. Enter it again.`,10000,true);
      return;
    }
    // Found in a new list: the rows being published show its old value, so they are drawn again.
    index=same[0];ksmRegistrationRowsStale=true;
  }
  updateComp(index,key,value);
  // Owner decision 15: a row that showed its division as "(not offered)" is drawn again without
  // that option once another division is chosen.
  if(key==='division'&&row.notOffered!==undefined&&value!==row.notOffered)renderReg();
}
// renderReg() (03): the module computes the players table (publish.ts: compute, blur the field being
// edited in the table, compute again if the blur set ksmRegistrationRowsStale: F17) and publishes it.
export function ksmRenderRegistration(){
  window.ksmRegistrationPlayersRequested=true;
  window.dispatchEvent(new CustomEvent('ksm:registration-players'));
  // Owner decision 19: renderReg() runs when Setup's Exhibition Matches changes; the tab follows.
  ksmSyncExhibitionTab();
}
// renderTournamentStatus() (03): the validation result and the counts; the module adds the courts.
export function ksmRenderTournamentStatus(valid?,competitors?,divisions?,errors?){
  window.ksmRegistrationStatusRequested={valid,competitors,divisions,errors};
  window.dispatchEvent(new CustomEvent('ksm:registration-status'));
}
// × of a row: what its inline handler ran.
export function ksmRemoveCompetitor(i?){
  // Owner decision 18 (#29): × on a player of a generated division asks first.
  const c=selectCompetitors(getState())[i];if(c&&c.name&&ksmInGeneratedDivision(c.name,c.division,false)&&!ksmConfirmRemove(c.name,c.division))return;
  ksmRemovePerson('competitor',i);renderReg();renderTournamentStatus();
}
// Owner decision 18 (#29): after generation, a No Show takes the entry out of its division's pools
// or bracket (applyIndividualNoShow(), applyWholeTeamNoShow()) and × leaves its matches in place,
// so both ask first (cycleCompetitorStatus(), cycleTeamStatus() in 03; ksmRemoveCompetitor(),
// ksmRemoveTeam() here). Before generation nothing asks.
export function ksmConfirmNoShow(name?,division?){
  return confirm(`Mark ${name} as No Show? ${ksmDivisionName(division)} is already generated: ${name} is taken out of its pools or bracket.`);
}
function ksmInGeneratedDivision(name?,division?,team?){
  if(!selectGenerated(getState())||!name)return false;
  return (selectAllMatches(getState())?.[division]||[]).some(m=>m&&(team?(m.teamWhite===name||m.teamRed===name):(m.white===name||m.red===name)))
    ||(selectPools(getState())?.[division]||[]).some(p=>(p.players||[]).some(x=>x&&x.name===name));
}
function ksmConfirmRemove(name?,division?){
  return confirm(`Remove ${name}? ${ksmDivisionName(division)} is already generated: removing the entry does not change its pools, bracket or matches (regenerate the division for that).`);
}

// ---------------------------------------------------------- Registration part 2
// The team cards (the wrapper of #teamTable in #teamReg), the exhibition table (#exhibitionTable)
// and the tab bar (the first row of the toolbar card) are React islands too
// (app/react/features/registration/RegistrationTeams.tsx). renderTeams() and renderExhibitions() (03)
// call the stubs below, which signal the module (publish.ts computes the cards, the rows and the
// tab); regTab() (23) still sets state.regMode, shows and hides the cards and redraws Pools, and
// signals the tab (ksm:registration-tab) in place of toggling the tabs' classes.
// tests/golden/registration-teams/*.json (recorded from the legacy renderer) pin the result. The
// toolbars and their buttons, the team filter (#teamFilter, read by id on every key) and the hint
// line stay legacy markup. Without the React module the cards say so (the end of this file).
// A redraw replaced every card / row, so a field being edited lost the focus at that moment (its
// change event, then blur and focusout, after the new cards had been computed); React replaces
// them later, so the focus leaves the island at the same moment (the module calls this, F20, as
// ksmRenderRegistration()'s blur is F17).
export function ksmBlurRedrawn(island?){
  const active=(document.activeElement as HTMLElement|null);
  if(window.ksmRegistrationTeamsMounted&&active&&active!==document.body&&island&&island.contains(active))active.blur();
}
// renderTeams() (03): the filter's options are rebuilt here (DOM work), then the module computes the
// cards (publish.ts: compute, blur, compute again if the blur set ksmTeamsStale: F20).
export function ksmRenderTeams(){
  const filter=((document.getElementById('teamDivisionFilter')) as HTMLSelectElement|null);if(filter){const selected=filter.value;filter.replaceChildren(new Option('All team divisions',''),...ksmTeamDivisions().map(d=>new Option(d.name,d.id)));filter.value=selected}
  window.ksmRegistrationTeamsRequested=true;
  window.dispatchEvent(new CustomEvent('ksm:registration-teams'));
}
// renderExhibitions() (03): the module computes the rows (publish.ts, with the same blur as the cards: F20).
export function ksmRenderExhibitions(){
  if(!window.exhibitionTable)return;
  window.ksmRegistrationExhibitionsRequested=true;
  window.dispatchEvent(new CustomEvent('ksm:registration-exhibitions'));
}
// Owner decisions 16 and 17 (#29): Paste from Excel. A pasted row (the document paste listener,
// 16-: Name, Dojo, Division, Seed, Status, tab-separated) is added only with a division that is
// offered (empty: the first division) and a known status (empty: Registered; Registered, Checked
// In / Checked, No Show / NoShow, in any case); other rows are not added (before: an unknown
// division was created, an unknown status kept as typed) and ksmPasteNotice() names them.
let ksmPasteRefused:any[]=[];
const KSM_PASTE_STATUSES={'':'Registered','registered':'Registered','checked in':'Checked','checked':'Checked','no show':'NoShow','noshow':'NoShow'};
// A typed division matches an offered one ignoring case, extra spaces, the dash kind ("1-3" for
// Setup's "1–3") and the apostrophe kind ("Women's" for "Women’s"); the offered spelling is kept.
// '' when none matches.
function ksmOfferedDivision(division?){
  const key=d=>String(d).toLowerCase().replace(/[‐-―−]/g,'-').replace(/[‘’ʼ′]/g,"'").replace(/\s+/g,' ').trim();
  return selectDivisions(getState()).find(d=>key(d)===key(division))||'';
}
export function ksmPasteRow(name?,dojo?,division?,seed?,status?,draw?){
  const st=KSM_PASTE_STATUSES[String(status||'').trim().toLowerCase()],why=[];
  if(division)division=ksmOfferedDivision(division)||division;
  if(division&&!selectDivisions(getState()).includes(division))why.push(`division "${division}" is not offered`);
  if(st===undefined)why.push(`status "${status}" is not Registered, Checked In or No Show`);
  if(why.length){ksmPasteRefused.push(`${name}: ${why.join('; ')}`);return}
  ksmAddPeople('competitor',[{name,dojo:dojo||'',division:division||ksmIndividualDivisions()[0],seed:seed||'',status:st,...(draw?{draw}:{})}]);
}
export function ksmPasteNotice(){
  if(!ksmPasteRefused.length)return;
  const rows=ksmPasteRefused;ksmPasteRefused=[];
  alert(`Not added (${rows.length} ${rows.length===1?'row':'rows'}):\n${rows.join('\n')}\n\nUse a division offered in Setup and the status Registered, Checked In or No Show, then paste those rows again.`);
}
// The Paste from Excel button (app/index.html): how the paste works (decision 17).
export function ksmPasteHelp(){
  alert('Paste from Excel: copy rows with the columns Name, Dojo, Division, Seed, Status (in that order; only Name is required) and paste them (Ctrl+V / Cmd+V) while Individual Players is shown. Division must be one offered in Setup (empty: the first division). Status: Registered, Checked In or No Show (empty: Registered). Rows with another division or status are not added; a notice lists them.');
}
// Import CSV (the Registration button, was a placeholder alert): a .csv file whose first row names
// the columns, in any order and any case: Name (or First Name + Last Name), Dojo (or Club,
// Academy), Division, Seed, Status. Other columns are ignored. Each row is added like a pasted row
// (ksmPasteRow(): an unknown division or status is not added and is listed); a player already
// registered in that division is skipped, so Export CSV's own file can be imported again.
// Draw (#118, optional): the player's place on a paper draw, kept as typed and used by Generate (KSMEngine.planDrawPositions()).
// It is the one column that also changes a registered player, so a corrected file can be imported again: not when the cell
// is empty, and not in a division already drawn (listed).
const KSM_IMPORT_COLUMNS={name:'name',player:'name',firstname:'first',lastname:'last',dojo:'dojo',club:'dojo',academy:'dojo',division:'division',seed:'seed',status:'status',draw:'draw'};
function ksmParseCsv(text?){
  const rows=[];let row=[],cell='',quoted=false;
  text=String(text||'').replace(/^﻿/,'');
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quoted){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++}else quoted=false}else cell+=ch;continue}
    if(ch==='"')quoted=true;
    else if(ch===','){row.push(cell);cell=''}
    else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&text[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell=''}
    else cell+=ch;
  }
  if(cell!==''||row.length){row.push(cell);rows.push(row)}
  return rows.filter(r=>r.some(c=>c.trim()!==''));
}
export function ksmImportCSV(){
  if(typeof isReadOnlySession==='function'&&isReadOnlySession())return;
  const input=((document.getElementById('ksmImportCsvFile')) as HTMLInputElement|null);
  input.value='';input.click();
}
export function ksmImportCSVFile(event?){
  const file=event.target.files&&event.target.files[0];
  if(file)file.text().then(text=>ksmImportCSVText(text,file.name));
}
function ksmImportCSVText(text?,fileName?){
  const rows=ksmParseCsv(text),cols={};
  (rows[0]||[]).forEach((h,i)=>{const key=KSM_IMPORT_COLUMNS[h.toLowerCase().replace(/[^a-z]/g,'')];if(key&&!(key in cols))cols[key]=i});
  if(!('name' in cols)&&!('first' in cols||'last' in cols)){
    alert(`${fileName||'This file'} has no Name column. The first row must name the columns: Name (or First Name and Last Name), Dojo, Division, Seed, Status, Draw. Only Name is required; Export CSV writes this layout.`);
    return;
  }
  const get=(r,key)=>key in cols?String(r[cols[key]]??'').trim():'';
  const known=new Set(selectCompetitors(getState()).map(c=>`${String(c.name).trim().toLowerCase()}\n${c.division}`));
  let added=0,skipped=0,redrawn=0;ksmPasteRefused=[];
  const drawn=new Map(),twice=[],inFile=new Map();// Draw: not changed, by the drawn division; two rows of one player that differ
  const missing=new Map();// a division not in Setup: its rows' names, listed once per division
  rows.slice(1).forEach(r=>{
    const name=get(r,'name')||[get(r,'first'),get(r,'last')].filter(Boolean).join(' ');
    if(!name)return;
    const typed=get(r,'division'),division=typed&&ksmOfferedDivision(typed);
    if(typed&&!division){missing.set(typed,[...(missing.get(typed)||[]),name]);return}
    const key=`${name.toLowerCase()}\n${division||ksmIndividualDivisions()[0]}`;
    const draw=get(r,'draw');
    if(inFile.has(key)){skipped++;if(draw&&draw!==inFile.get(key))twice.push(`${name}: "${inFile.get(key)||'empty'}" kept, "${draw}" not used`);return}
    if(known.has(key)){
      inFile.set(key,draw);
      const people=selectCompetitors(getState()),same=people.map((c,i)=>`${String(c.name).trim().toLowerCase()}\n${c.division}`===key?i:-1).filter(i=>i>=0);
      const div=people[same[0]].division;
      if(draw&&same.length>1){skipped++;twice.push(`${name}: registered ${same.length} times in ${ksmDivisionName(div)}, Draw "${draw}" not used`)}
      else if(!draw||String(people[same[0]].draw||'')===draw)skipped++;
      else if(selectAllMatches(getState())?.[div]?.length){skipped++;drawn.set(div,[...(drawn.get(div)||[]),name])}
      else{ksmUpdatePerson('competitor',same[0],{draw});redrawn++}
      return;
    }
    const before=selectCompetitors(getState()).length;
    ksmPasteRow(name,get(r,'dojo'),division,get(r,'seed'),get(r,'status'),draw);
    if(selectCompetitors(getState()).length>before){added++;known.add(key);inFile.set(key,draw)}
  });
  const refused=ksmPasteRefused;ksmPasteRefused=[];
  let message=`Imported ${added} ${added===1?'player':'players'}${fileName?` from ${fileName}`:''}.`;
  if(redrawn)message+=`\nDraw updated: ${redrawn} registered ${redrawn===1?'player':'players'}.`;
  if(skipped)message+=`\nAlready registered, skipped: ${skipped}.`;
  if(drawn.size)message+=`\n\nDraw not changed, these divisions are already generated:\n`+[...drawn].map(([d,names])=>`${d}: ${names.length} ${names.length===1?'player':'players'} (${names.slice(0,3).join(', ')}${names.length>3?`, +${names.length-3} more`:''})`).join('\n');
  if(twice.length)message+=`\n\nDraw not used, the player is there more than once:\n${twice.join('\n')}`;
  if(missing.size){
    const count=[...missing.values()].reduce((n,names)=>n+names.length,0);
    message+=`\n\nNot added (${count} ${count===1?'row':'rows'}): ${missing.size===1?'this division is':'these divisions are'} not in Setup.\n`
      +[...missing].map(([d,names])=>`"${d}": ${names.length} ${names.length===1?'player':'players'} (${names.slice(0,3).join(', ')}${names.length>3?`, +${names.length-3} more`:''})`).join('\n')
      +`\n\nSetup offers: ${ksmIndividualDivisions().join(', ')}.\nAdd ${missing.size===1?'it':'them'} in Setup (Add custom division, same name) or change the Division column, then import the file again.`;
  }
  if(refused.length)message+=`\n\nNot added (${refused.length} ${refused.length===1?'row':'rows'}):\n${refused.join('\n')}\n\nUse a division offered in Setup and the status Registered, Checked In or No Show, then import those rows again.`;
  if(added||redrawn){renderDivisions();renderReg();scheduleAutoSave('Import CSV')}
  alert(message);
}
// regTab() (23): the tab marked active. Owner decision 19 (#29): and whether the Exhibition tab
// shows (only while Setup's Exhibition Matches is Enabled).
export function ksmExhibitionsEnabled(){return ksmSetting('exhibitionEnabled')==='Enabled'}
// #129: the tournament is drawn: the tab bar drops Generate Tournament (Regenerate Tournament lives in Setup's Danger zone).
export function ksmTournamentGenerated(){return !!selectGenerated(getState())}
export function ksmRenderRegistrationTab(mode?){
  window.ksmRegistrationTabRequested={mode};
  window.dispatchEvent(new CustomEvent('ksm:registration-tab'));
}
// The Exhibition tab hidden while its card is shown: back to Individual Players.
function ksmSyncExhibitionTab(){
  const mode=selectRegMode(getState())||'individual';
  if(mode==='exhibition'&&!ksmExhibitionsEnabled()){regTab('individual');return}
  const current=window.ksmRegistrationTabInput;
  if(!current||current.mode!==String(mode)||current.exhibitions!==ksmExhibitionsEnabled()||!!current.generated!==ksmTournamentGenerated())ksmRenderRegistrationTab(mode);
}
// F20 (F17 on the team cards and exhibition rows): a card's or row's fields belong to the team or
// match it showed, not to a place in the list. The redraw commits the field being edited (its
// change event) after the new list is in place, so an applied live update used to write the typed
// text into whichever team or match the new list had at that place (or threw for a shorter list).
// The card / row remembers its entry (the object); a new list from another device has new
// objects, so there the entry is the one with every field as it was shown. If there is none
// (removed, or changed on the other device too) or more than one, the edit is dropped with a
// notice. (var without a value, the map made on first use: renderTeams() runs at boot, before this part of
// app.js, and a declaration with a value would drop that map when it runs.)
let ksmRegistrationEntries:WeakMap<object,any>|undefined;
// Written from outside through window (the React registration module clears them; tests set them): the setters.
export let ksmTeamsStale,ksmExhibitionsStale;
export function setKsmTeamsStale(value?){ksmTeamsStale=value}
export function setKsmExhibitionsStale(value?){ksmExhibitionsStale=value}
const KSM_TEAM_FIELDS=['id','teamDivisionId','team','division','type','senpo','jiho','chuken','fukusho','taisho','status'];
const KSM_EXHIBITION_FIELDS=['white','red','division','status'];
export function ksmBindRegistrationEntry(entry?,row?){
  if(!ksmRegistrationEntries)ksmRegistrationEntries=new WeakMap();
  ksmRegistrationEntries.set(row,entry);return row;
}
// The entry's index in `list` now: its own place, the one equal entry of a new list, or -1.
function ksmRegistrationEntryIndex(list?,row?,fields?){
  const entry=ksmCurrentPerson(ksmRegistrationEntries?.get(row));
  if(!entry)return row.index;
  const own=list.indexOf(entry);
  if(own>=0)return own;
  const same=list.map((x,i)=>x&&fields.every(k=>String(x[k]??'')===String(entry[k]??''))?i:-1).filter(i=>i>=0);
  return same.length===1?same[0]:-1;
}
function ksmEditDropped(what?,list?){
  showKsmToast(`Your change to ${what} was not saved: the ${list} was updated from another device while you were typing. Enter it again.`,10000,true);
}
// What the cards' and rows' inline handlers ran (`state` is not a window property), for the
// entry the card or row showed (F20).
export function ksmSetTeamField(card?,key?,value?){
  const index=ksmRegistrationEntryIndex(selectTeams(getState()),card,KSM_TEAM_FIELDS);
  if(index<0){ksmEditDropped(ksmCurrentPerson(ksmRegistrationEntries.get(card)).team||'a team','team list');return}
  if(selectTeams(getState())[index]!==ksmCurrentPerson(ksmRegistrationEntries?.get(card)))ksmTeamsStale=true;
  if(key==='teamDivisionId'){ksmAssignTeamDivision(selectTeams(getState())[index],value);return}
  if(key==='team'){// a drawn team's new name follows into its matches (#345)
    const follow=ksmTeamNameCorrection(index,value);if(!follow){renderTeams();return}
    ksmUpdatePerson('team',index,{team:follow.value});follow.after?.();return;
  }
  const row=selectTeams(getState())[index],before=String(row?.[key]??'');
  ksmUpdatePerson('team',index,{[key]:value});
  // A member change also reaches this team's bouts that have not started (#216).
  if(ksmIsTeamPosition(key)&&row){const after=String(value??''),result=ksmFollowRosterEdit(selectTeams(getState())[index]||row,key,before,after);ksmRosterEditNotice(row,key,after,result)}
}
export function ksmRemoveTeam(i?){
  // Owner decision 18 (#29): × on a team of the generated team division asks first.
  const t=selectTeams(getState())[i];if(t&&t.team&&ksmInGeneratedDivision(t.team,t.teamDivisionId||'Team Tournament',true)&&!ksmConfirmRemove(t.team,t.teamDivisionId||'Team Tournament'))return;
  ksmRemovePerson('team',i);renderTeams();renderTournamentStatus();
}
export function ksmSetExhibitionField(row?,key?,value?){
  const index=ksmRegistrationEntryIndex(selectExhibitions(getState())||[],row,KSM_EXHIBITION_FIELDS);
  if(index<0){const x=ksmCurrentPerson(ksmRegistrationEntries.get(row));ksmEditDropped(x.white||x.red?`the exhibition match ${x.white||'?'} vs ${x.red||'?'}`:'an exhibition match','exhibition list');return}
  if(selectExhibitions(getState())[index]!==ksmCurrentPerson(ksmRegistrationEntries?.get(row)))ksmExhibitionsStale=true;
  ksmUpdatePerson('exhibition',index,{[key]:value});
}
export function ksmCycleExhibitionStatus(i?){ksmCyclePersonStatus('exhibition',i);renderExhibitions()}
export function ksmRemoveExhibition(i?){ksmRemovePerson('exhibition',i);renderExhibitions()}

// If the React module (app/react/main.tsx, a module script after app.js) did not run, say so on
// Individual Players instead of an empty table, which nothing fills any more (e.g. an offline
// device whose cached copy lacks the module), and hide the empty status card. The tabs, the
// toolbars and their buttons stay. Module scripts run before DOMContentLoaded, so a working page
// never shows this. Existing styles only (.muted-card, .small).
function ksmShowRegistrationModuleMissing(){
  if(window.ksmRegistrationMounted)return;
  const table=document.querySelector('#indReg #regTable')?.parentElement;
  if(!table||document.getElementById('registrationModuleMissing'))return;
  const notice=document.createElement('div');
  notice.id='registrationModuleMissing';notice.className='muted-card';notice.setAttribute('role','alert');notice.setAttribute('data-testid','registration-module-missing');
  notice.innerHTML='<b>Players could not load</b><div class="small">Reload the page. If this device is offline, reconnect once so it can download the current version of the app.</div>';
  table.style.display='none';
  table.before(notice);
  const card=document.getElementById('tournamentStatusCard');
  if(card)card.style.display='none';
}
// The same for part 2: Team Registration and Exhibition say so in place of their (empty) tables;
// the toolbars, the filter and the tabs stay usable (without the island the current tab is no
// longer marked, regTab() still switches the cards).
function ksmShowRegistrationTeamsModuleMissing(){
  if(window.ksmRegistrationTeamsMounted)return;
  [['#teamReg #teamTable','registrationTeamsModuleMissing','registration-teams-module-missing','Teams could not load'],
   ['#exhibitionReg #exhibitionTable','registrationExhibitionsModuleMissing','registration-exhibitions-module-missing','Exhibitions could not load']]
  .forEach(([selector,id,testId,title])=>{
    const table=document.querySelector(selector)?.parentElement;
    if(!table||document.getElementById(id))return;
    const notice=document.createElement('div');
    notice.id=id;notice.className='muted-card';notice.setAttribute('role','alert');notice.setAttribute('data-testid',testId);
    notice.innerHTML=`<b>${title}</b><div class="small">Reload the page. If this device is offline, reconnect once so it can download the current version of the app.</div>`;
    table.style.display='none';
    table.before(notice);
  });
}

// Load-time side effects (initReactBridges() in ./index.js runs them from app/main.ts, in the order the files used to load). The three `var`s with a
// value are set here, where the file used to set them.
export function initRegistrationBridge(){
  ksmRegistrationRowCompetitors=null;ksmRegistrationRowsStale=false;
  ksmPasteRefused=[];
  document.addEventListener('DOMContentLoaded',ksmShowRegistrationModuleMissing);
  document.addEventListener('DOMContentLoaded',ksmShowRegistrationTeamsModuleMissing);
}
