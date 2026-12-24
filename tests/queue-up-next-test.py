"""#130: phone court preview uses the TV's next division, cannot start a match.
#212: the queue starts with the match on the floor ("Now"), then "On deck"; single elimination
shows it highlighted in the bracket instead."""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp
from ksm_browser import launch_chromium

PEOPLE = [{'name': n, 'dojo': 'Aiea', 'seed': '', 'status': 'Checked'}
          for n in ('Aki', 'Bo', 'Cy')]


# #212: each queue row's names, and the row each "Now" / "On deck" label belongs to (the row
# holding the label, else the first row after it).
QUEUE_JS = '''() => {
  const queue = document.querySelector('#queue');
  const rows = [...queue.querySelectorAll('.queue-row')];
  const marked = label => [...queue.querySelectorAll('*')]
    .filter(el => !el.children.length && el.textContent.trim() === label)
    .map(el => rows.indexOf(el.closest('.queue-row')
      || rows.find(r => el.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING)));
  const name = (r, side) => r.querySelector(`.${side} b`)?.textContent.trim() || '';
  return {rows: rows.map(r => [name(r, 'white'), name(r, 'red')]), now: marked('Now'), deck: marked('On deck')};
}'''

LONG = [{'name': n, 'dojo': 'Aiea Taiheiji Kendo Dojo', 'seed': '', 'status': 'Checked'}
        for n in ('Alexandria Kanekoa-Nakamura', 'Bartholomew Kealohanui', 'Christopher Watanabe-Smith')]


def pair(app):
    screen = app.court_screen()
    return [screen['white'], screen['red']]


def assert_no_sideways_scroll(page):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Phone overflow'
    assert page.evaluate('''() => [document.querySelector('#queue'), ...document.querySelectorAll('#queue *')]
      .every(el => el.getBoundingClientRect().right <= innerWidth + 0.5)'''), 'Queue content wider than the phone'


def now_and_on_deck(browser, problems):
    page = browser.new_page(viewport={'width': 390, 'height': 844})
    app = KsmApp.local(page, 'Queue now', problems=problems)
    app.answers['Create Staff password'] = ''
    app.configure([{'name': 'First', 'format': 'Round Robin', 'court': 'A', 'entrants': LONG}])
    app.open_court('A')
    app.switch_division('First')
    total = 3
    expected = None
    for i in range(total):
        current = pair(app)
        app.wait_for(lambda: page.evaluate(QUEUE_JS)['rows'][:1] == [current],
                     message=f'match {i + 1}: the first queue row is the match on the floor {current}')
        queue = page.evaluate(QUEUE_JS)
        assert queue['now'] == [0], f'match {i + 1}: one "Now", on the first row: {queue}'
        assert queue['rows'].count(current) == 1, f'the current match is repeated: {queue}'
        assert len(queue['rows']) == total - i, queue
        assert queue['deck'] == ([1] if i < total - 1 else []), f'match {i + 1}: "On deck" on the second row: {queue}'
        if expected:
            assert current == expected, f'the old On deck did not become Now: {current} != {expected}'
        expected = queue['rows'][1] if len(queue['rows']) > 1 else None
        assert_no_sideways_scroll(page)
        app.score_point('W', 'M')
        app.score_point('W', 'M')
        after = page.evaluate(QUEUE_JS)
        assert after['rows'][:1] == [current] and after['now'] == [0], f'a scored match left Now before Next Match: {after}'
        app.next_match(settle=True)
    assert app.court_screen()['complete'], 'Division did not finish'
    app.wait_for(lambda: page.evaluate(QUEUE_JS)['now'] == [], message='no Now once complete')
    assert page.evaluate(QUEUE_JS)['deck'] == []
    page.close()


def single_elimination_highlight(browser, problems):
    page = browser.new_page(viewport={'width': 390, 'height': 844})
    app = KsmApp.local(page, 'Queue bracket', problems=problems)
    app.answers['Create Staff password'] = ''
    app.configure([{'name': 'Kids', 'format': 'Single Elimination', 'court': 'A', 'entrants': LONG + [
        {'name': 'Dana Ho', 'dojo': 'Maui', 'seed': '', 'status': 'Checked'}]}])
    app.open_court('A')
    app.switch_division('Kids')
    highlighted = page.locator('#score .aligned-match-row.current')
    for i in range(2):
        current = pair(app)
        assert not page.locator('#score .sk-queue-card').is_visible(), 'single elimination on one court hides the queue'
        app.wait_for(lambda: highlighted.count() == 1 and all(n in highlighted.text_content() for n in current),
                     message=f'match {i + 1}: {current} highlighted in the bracket')
        assert_no_sideways_scroll(page)
        app.score_point('W', 'M')
        app.score_point('W', 'M')
        app.next_match(settle=True)
    page.close()


def main():
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 390, 'height': 844})
        app = KsmApp.local(page, 'Queue preview', problems=problems)
        app.answers['Create Staff password'] = ''
        app.configure([
            {'name': name, 'format': 'Round Robin', 'court': court, 'entrants': PEOPLE}
            for name, court in [('First', 'A'), ('Other court', 'B'), ('Junior Semifinal', 'A')]
        ])
        app.open_court('A')
        app.switch_division('First')
        preview = page.get_by_test_id('queue-up-next')
        assert preview.count() == 0, 'Own queued matches must take precedence'
        for _ in range(20):
            if app.court_screen()['complete']:
                break
            app.score_point('W', 'M')
            app.score_point('W', 'M')
            app.next_match(settle=True)
        assert app.court_screen()['complete'], 'First division did not finish'
        preview.wait_for()
        assert 'Up next: Junior Semifinal — not started' in preview.inner_text(), preview.inner_text()
        assert preview.get_attribute('aria-disabled') == 'true'
        rows = preview.locator('.queue-row')
        assert rows.count() == 2
        assert preview.locator('button, a, [tabindex], [onclick]').count() == 0
        assert preview.evaluate('''el => {
          const muted = getComputedStyle(el).getPropertyValue('--muted').trim();
          const probe = document.createElement('span'); probe.style.color = muted; el.append(probe);
          const color = getComputedStyle(probe).color; probe.remove();
          return [...el.querySelectorAll('.white, .red, .vs')].every(n => getComputedStyle(n).color === color);
        }'''), 'Preview must use the muted theme token on both sides'
        before = app.final_state()
        rows.first.click()
        assert app.final_state() == before, 'Clicking preview changed saved state'
        # TV uses its next-division footer after completion, and upNext while idle.
        app.render_tv()
        app.wait_for(lambda: 'Junior Semifinal' in page.locator('#tvLive').text_content(), message='TV next division')
        assert page.evaluate("KSMTest.app.ksmUpNext('A', KSMTest.app.state.currentDivision).division") == 'Junior Semifinal'
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Phone overflow'
        page.get_by_test_id('court-continue').click()
        app.wait_for(lambda: app.court_screen()['division'] == 'Junior Semifinal', message='continue to next division')
        app.wait_for(lambda: preview.count() == 0, message='preview replaced by normal queue')
        assert page.locator('#queue .queue-row').count() > 0
        assert app.current_match() is not None
        now_and_on_deck(browser, problems)
        single_elimination_highlight(browser, problems)
        browser.close()
    assert not problems, problems
    print('PASS queue up next: own queue, completed preview, TV parity, inert click, continue, Now / On deck, bracket highlight')


if __name__ == '__main__':
    main()
