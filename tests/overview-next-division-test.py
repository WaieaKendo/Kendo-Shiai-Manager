# #209: Overview's Current / On Deck / Following carry on into the divisions the court plays next
# (and show an undrawn grand champion as a placeholder) once the court's own division runs out.
from playwright.sync_api import sync_playwright
from ksm_browser import launch_chromium, load_app
from ksm_source import app_html
HTML=app_html()
def rows_of(page,i):
    card=page.locator('.director-court-card').nth(i)
    rows = [r.inner_text() for r in card.locator('.director-match-row').all()]
    live = card.locator('.live-embedded [data-testid="live-white-name"]')
    # #193: a live match is shown by the court's live score block, which replaces the Current row.
    if live.count(): rows.insert(0, card.locator('.live-embedded').inner_text())
    return (rows + ['', '', ''])[:3]
with sync_playwright() as p:
    b=launch_chromium(p)
    page=b.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    load_app(page, HTML)
    page.evaluate("""
    KSMTest.app.setAllMatches({
     Test:[
      {division:'Test',pool:'A',white:'W1',red:'R1',done:true,wp:['M'],rp:[]},
      {division:'Test',pool:'A',white:'W2',red:'R2',done:false,wp:[],rp:[]}],
     Later:[
      {division:'Later',pool:'A',white:'N1',red:'M1',done:false,wp:[],rp:[]},
      {division:'Later',pool:'A',white:'N2',red:'M2',done:false,wp:[],rp:[]}]
    });
    KSMTest.app.setDivisionLists({divisions:['Test','Later'],divisionCourts:{Test:'A',Later:'A'}});
    KSMTest.app.setCourtPointers({courtState:{A:{division:'Test',index:1},B:{division:null,index:0}}});
    KSMTest.app.renderDirector();
    document.querySelectorAll('.view').forEach(v=>v.classList.add('hidden'));document.querySelector('#director').classList.remove('hidden');
    """)
    a=rows_of(page,0)
    assert 'W2' in a[0] and '·' not in a[0], a          # the court's own division, untagged
    assert 'N1' in a[1] and 'later' in a[1].lower(), a           # On Deck comes from the next division, tagged
    assert 'N2' in a[2] and 'later' in a[2].lower(), a
    # The court's own division is finished: Current comes from the next division too.
    page.evaluate("""KSMTest.app.setAllMatches({
     Test:[{division:'Test',pool:'A',white:'W1',red:'R1',done:true,wp:['M'],rp:[]}],
     Later:[{division:'Later',pool:'A',white:'N1',red:'M1',done:false,wp:[],rp:[]}]});
     KSMTest.app.setCourtPointers({courtState:{A:{division:'Test',index:1},B:{division:null,index:0}}});KSMTest.app.renderDirector();""")
    c=rows_of(page,0)
    assert 'N1' in c[0] and 'later' in c[0].lower() and 'No match scheduled' in c[1] and 'No match scheduled' in c[2], c
    # A chain across two divisions, and no writes: the look-ahead only reads the other divisions.
    page.evaluate("""KSMTest.app.setAllMatches({
     Test:[{division:'Test',pool:'A',white:'W1',red:'R1',done:true,wp:['M'],rp:[]}],
     Later:[{division:'Later',pool:'A',white:'N1',red:'M1',done:false,wp:[],rp:[]}],
     Third:[{division:'Third',pool:'A',white:'T1',red:'U1',done:false,wp:[],rp:[]},
            {division:'Third',pool:'A',white:'T2',red:'U2',done:false,wp:[],rp:[]}]});
     KSMTest.app.setDivisionLists({divisions:['Test','Later','Third'],divisionCourts:{Test:'A',Later:'A',Third:'A'}});
     KSMTest.app.setCourtPointers({courtState:{A:{division:'Test',index:1},B:{division:null,index:0}}});
     window.__before=JSON.stringify(KSMTest.allMatches());KSMTest.app.renderDirector();""")
    d=rows_of(page,0)
    assert 'N1' in d[0] and 'later' in d[0].lower() and 'T1' in d[1] and 'third' in d[1].lower() and 'T2' in d[2], d
    assert page.evaluate("JSON.stringify(KSMTest.allMatches())==window.__before")
    # Court B plays nothing here: it must not borrow Court A's matches.
    page.evaluate("KSMTest.app.setDivisionLists({divisions:['Test','Later'],divisionCourts:{Test:'A',Later:'A'}})")
    bb=rows_of(page,1)
    assert all('No match scheduled' in r for r in bb), bb
    assert not errors,errors
    print('PASS: Overview carries on into the next division')
    b.close()
