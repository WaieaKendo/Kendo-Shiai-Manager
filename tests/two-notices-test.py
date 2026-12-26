"""Two error notices at the same moment are both shown (#313), each for its own time.

  - an error next to an error that still shows: both; the same one again: once;
  - an ordinary notice still replaces what is there, and an error replaces an ordinary notice;
  - one notice alone is plain text in the toast, as before;
  - each error goes when its own time is over; never more than four at once.

    .venv/bin/python tests/two-notices-test.py
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp
from ksm_browser import launch_chromium

# One notice is the toast's own text, more are a line each.
LINES = "()=>{const t=document.getElementById('ksmToast'),l=[...t.children];return l.length?l.map(x=>x.innerText):[t.innerText]}"


def main():
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 390, 'height': 844})
        app = KsmApp.local(page, 'D', problems=problems)
        show = lambda *notices: page.evaluate("list=>list.forEach(([text,ms,error])=>KSMTest.app.showKsmToast(text,ms,error))", [list(n) for n in notices])

        show(['format not applied', 9000, True], ['a source division changed', 700, True])
        assert page.evaluate(LINES) == ['format not applied', 'a source division changed'], page.evaluate(LINES)
        show(['a source division changed', 700, True])
        assert page.evaluate(LINES) == ['format not applied', 'a source division changed'], page.evaluate(LINES)
        page.wait_for_function("()=>document.querySelector('#ksmToast.show')&&!document.querySelector('#ksmToast > div')", timeout=5000)
        assert page.evaluate(LINES) == ['format not applied'], page.evaluate(LINES)

        show(['Copied', 9000, False])
        assert page.evaluate(LINES) == ['Copied'] and app.toast() == 'Copied'
        show(['not saved', 300, True])
        assert page.evaluate(LINES) == ['not saved'], page.evaluate(LINES)
        page.wait_for_function("()=>!document.querySelector('#ksmToast.show')", timeout=5000)
        show(['later', 9000, True])
        assert page.evaluate(LINES) == ['later'], page.evaluate(LINES)

        show(*[[f'error {i} ' + 'long enough for two lines on a phone ' * 3, 9000, True] for i in range(6)])
        lines = page.evaluate(LINES)
        assert [x.split()[1] for x in lines] == ['2', '3', '4', '5'], lines
        box = page.evaluate("()=>{const r=document.getElementById('ksmToast').getBoundingClientRect();return [r.left,r.top,r.right,r.bottom]}")
        assert box[0] >= 0 and box[1] >= 0 and box[2] <= 390 and box[3] <= 844, f'the notices do not fit the phone: {box}'
        assert not problems, problems
        browser.close()
    print('PASS two errors at once are both shown (#313)')


if __name__ == '__main__':
    main()
