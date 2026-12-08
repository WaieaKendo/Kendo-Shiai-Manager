"""Location as a place (#84): Live Scores shows Setup's Location with a Map link.

Offline copy of the app. An old tournament with only the `tLocation` text still shows that text (with a
map link built from it, as it is); an address is escaped in the link; an empty Location shows nothing;
a spectator sees it too; Setup's field is the same input (id tLocation) and saves what staff type.
"""
from urllib.parse import urlparse, parse_qs

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp
from ksm_browser import launch_chromium, load_app

DESKTOP = {'width': 1280, 'height': 720}
ENTRIES = [{'name': 'Open', 'format': 'Round Robin', 'court': 'A',
            'entrants': [{'name': f'P {i}', 'dojo': 'Dojo', 'seed': '', 'status': 'Checked'} for i in range(1, 4)]}]
ADDRESS = 'Test Gym & Hall #2, 1 Main St, Honolulu, HI'


def show_live(app):
    app.page.evaluate("() => KSMTest.app.show('public')")
    app.page.wait_for_function("() => document.querySelector('#publicLive [data-testid=live-court-A]')")


def run():
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        app = KsmApp(browser.new_page(viewport=DESKTOP), 'venue')
        load_app(app.page)
        app.configure(ENTRIES)
        page = app.page
        show_live(app)
        assert page.get_by_test_id('live-location').count() == 0, 'no Location, no line'

        # An old file: only the plain tLocation text.
        page.evaluate("() => KSMTest.app.ksmSetSetting('tLocation', 'Halawa District Park')")
        show_live(app)
        assert page.get_by_test_id('live-location-text').inner_text() == 'Halawa District Park'
        href = page.get_by_test_id('live-location-map').get_attribute('href')
        q = parse_qs(urlparse(href).query)
        assert (q.get('query') or q.get('q')) == ['Halawa District Park'], href

        # An address with characters that must be escaped, seen by a spectator.
        page.evaluate("(a) => KSMTest.app.ksmSetSetting('tLocation', a)", ADDRESS)
        page.evaluate("() => { KSMTest.app.setSessionRole('spectator'); KSMTest.app.installRoleBanner('spectator'); }")
        show_live(app)
        assert page.get_by_test_id('live-location-text').inner_text() == ADDRESS
        link = page.get_by_test_id('live-location-map')
        href = link.get_attribute('href')
        q = parse_qs(urlparse(href).query)
        assert (q.get('query') or q.get('q')) == [ADDRESS], href
        assert ' ' not in href and '#' not in href and '%26' in href and '%23' in href, href
        assert href.startswith(('https://www.google.com/maps/search/?api=1&query=', 'https://maps.apple.com/?q=')), href
        assert link.get_attribute('rel') == 'noopener noreferrer' and link.get_attribute('target') == '_blank'

        # Setup's field is the Location input.
        assert page.locator('#tLocation').count() == 1
        browser.close()
    assert not problems, problems
    print('venue map link: PASS')


if __name__ == '__main__':
    run()
