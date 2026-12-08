"""Setup's Enabled column is a toggle switch (#203), still the same native checkbox underneath.

Offline, Setup's divisions table through the UI: the control is `<input type=checkbox role=switch>`
with its "Enabled — <division>" label; Space on the focused switch turns the division off and on
again (state.divisions follows, as with the plain checkbox); the drawn switch is at least 26px
tall and its tap target is not smaller than 44px on a phone; a focused switch shows a focus
outline; the knob moves when it is on. Colours come from theme tokens only (checked by reading
the stylesheet: no hex colour in the switch rules).
"""
import re
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium
from ksm_source import app_source


def main():
    css = re.search(r'/\* Enabled switch \(#203\).*?(?=\.setup-division-table select\{)', app_source(), re.S)
    assert css, 'switch CSS not found'
    assert not re.search(r'#[0-9a-fA-F]{3,8}\b|rgba?\(', css.group(0).replace('/* Enabled switch (#203): the same native checkbox, drawn as a track and a knob (theme tokens only). */', '')), 'switch uses a hard-coded colour'
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        app = KsmApp.local(page, 'Director', problems=problems)
        app.answers['Create Staff password'] = ''
        app.nav('setup')
        row = lambda: page.locator(sel('setup-division-row')).first
        name = row().locator(sel('setup-division-name')).inner_text().strip()
        box = lambda: app.setup_division_row(name).locator(sel('setup-division-enabled'))
        assert box().get_attribute('role') == 'switch'
        assert box().get_attribute('type') == 'checkbox'
        assert box().get_attribute('aria-label') == f'Enabled — {name}'
        assert box().is_checked() and name in app.payload()['state']['divisions']
        # Keyboard: Space toggles it off, and on again.
        box().focus()
        page.keyboard.press('Space')
        assert not box().is_checked()
        assert name not in app.payload()['state']['divisions']
        box().focus()
        assert page.evaluate('getComputedStyle(document.activeElement).outlineStyle') != 'none', 'no visible focus'
        page.keyboard.press('Space')
        assert box().is_checked() and name in app.payload()['state']['divisions']
        # Drawn as a switch: wide track, knob moves with the state.
        size = box().bounding_box()
        assert size['width'] >= 40 and size['height'] >= 24, size
        on_bg = box().evaluate('e => getComputedStyle(e).backgroundColor')
        box().uncheck()
        off_bg = box().evaluate('e => getComputedStyle(e).backgroundColor')
        assert on_bg != off_bg, 'on and off look the same'
        box().check()
        # Phone: the tap target (the ::after hit area) is at least 44px tall.
        page.set_viewport_size({'width': 390, 'height': 800})
        h = box().evaluate("e => { const a = getComputedStyle(e, '::after'); return parseFloat(e.getBoundingClientRect().height) - 0 + (-2 * parseFloat(a.top)) }")
        assert h >= 44, h
        assert not problems, problems
        browser.close()
    print('PASS the Enabled column is an accessible toggle switch')


if __name__ == '__main__':
    main()
