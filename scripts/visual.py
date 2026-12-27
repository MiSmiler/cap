"""Capture reproducible UI states without a native agent or user data."""
import argparse
from contextlib import contextmanager
from pathlib import Path
import re
import subprocess
import socket
import time
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
GROUPS = ('launcher', 'tabs', 'session', 'menus', 'dialogs', 'content')


@contextmanager
def server():
    # Let the OS allocate a loopback port. Never attach to a developer's running app.
    with socket.socket() as probe:
        probe.bind(('127.0.0.1', 0))
        port = probe.getsockname()[1]
    url = f'http://127.0.0.1:{port}'
    command = ['node', 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', str(port), '--strictPort']
    with subprocess.Popen(command, cwd=ROOT, stdout=subprocess.DEVNULL) as proc:
        try:
            for _ in range(40):
                if proc.poll() is not None:
                    raise RuntimeError('Visual preview server exited during startup.')
                try:
                    with urlopen(url, timeout=.5):
                        break
                except OSError:
                    time.sleep(.1)
            else:
                raise RuntimeError('Visual preview server did not start.')
            yield url
        finally:
            proc.terminate()


IPC = r"""
let id = 0;
window.__TAURI_INTERNALS__ = {
  transformCallback: () => ++id,
  async invoke(cmd, args) {
    switch (cmd) {
      case 'load_settings': return {theme:THEME, font_size:14, use_proxy:true,
        proxy_url:'http://127.0.0.1:7897', check_proxy:false};
      case 'load_state': return {recent:['C:\\Demo\\test-cap','C:\\Demo\\sample-project']};
      case 'remember_directory': return [args.directory];
      case 'validate_directory': case 'end_agent': return;
      case 'start_agent':
        if (args.resume) args.events.onmessage({kind:'sessions',entries:[
          {id:'a',title:'Review the startup flow'}, {id:'b',title:'Test project settings'}]});
        else {
          args.events.onmessage({kind:'options', options:[
            {type:'select',category:'model',id:'model',currentValue:'neon',options:[{name:'Gemini Neon',value:'neon'}]},
            {type:'select',category:'thought_level',id:'level',currentValue:'medium',options:[{name:'Medium',value:'medium'}]}
          ]});
          args.events.onmessage({kind:'ready',id:'demo'});
        }
        return;
      default: throw Error(`Unexpected IPC: ${cmd}`);
    }
  }
};
"""


def capture(page, url, output, group):
    def button(name):
        return page.get_by_role('button', name=name, exact=True)

    def snap(name, detail=None):
        page.evaluate('document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))')
        options = dict(animations='disabled', caret='hide')
        page.screenshot(path=output / f'{name}.png', **options)
        if detail:
            page.locator(detail).screenshot(path=output / f'{name}-detail.png', **options)

    def start(mock=True):
        if mock:
            page.locator('select[aria-label=Agent]').select_option('mock')
        button('New Session').click()
        page.locator('.session-status.ready').wait_for()
        page.mouse.move(0, 0)

    def run(sample, speed='Instant'):
        button('Mock Agent').click()
        page.locator('.mock-panel select').select_option(sample)
        button(speed).click()
        button('Run Scenario').click()
        page.mouse.move(0, 0)

    def dismiss():
        page.keyboard.press('Escape')

    page.goto(url)
    button('New Session').wait_for()
    if group == 'launcher':
        snap('launcher', '.launcher-page')
        for name in ['New Session', 'Resume Session']:
            button(name).hover()
            snap(name.lower().replace(' ', '-') + '-hover', '.launcher-page')
    elif group == 'tabs':
        button('New tab').hover()
        snap('add-hover', '.tab-bar')
        button('New tab').click()
        page.locator('.tab[data-active=false]').hover()
        snap('tabs', '.tab-bar')
        page.locator('.tab[data-active=true] .icon').hover()
        snap('close-hover', '.tab-bar')
    elif group == 'dialogs':
        button('Settings').click()
        snap('settings', 'dialog')
        dismiss()
        page.locator('.work-folder').click()
        snap('folder', 'dialog')
        dismiss()
        button('Resume Session').click()
        page.locator('.session-picker [role=option]').first.wait_for()
        snap('resume', 'dialog')
        dismiss()
        start()
        page.locator('textarea').fill('Unsent draft')
        page.keyboard.press('Control+w')
        snap('close', 'dialog')
    elif group == 'menus':
        start()
        button('Mock Agent').click()
        snap('mock', '.flyout')
        dismiss()
        for label in ['Model: Mock Flash', 'Effort: Medium']:
            button(label).click()
            page.get_by_role('menuitemradio').nth(1).hover()
            snap(label.split(':')[0].lower(), '.flyout')
            dismiss()
        run('Showcase')
        button('Model: Mock Flash').click()
        page.get_by_role('menuitemradio', name='Mock Pro').click()
        snap('switch', 'dialog')
    elif group == 'session':
        start(False)
        snap('ready', '.status-bar')
        page.reload()
        start()
        button('Model: Mock Flash').click()
        page.get_by_role('menuitemradio').last.click()
        snap('long-name', '.status-bar')
        run('Long Running', 'Normal')
        button('Stop').wait_for()
        snap('working', '.status-bar')
        dismiss()
        run('Disconnected')
        snap('disconnected', '.status-bar')
    elif group == 'content':
        for scenario in ['Showcase', 'Long Read', 'Tool Calls', 'Tool Failure', 'Permission']:
            page.reload()
            start()
            run(scenario)
            page.locator('.conversation-transcript').wait_for()
            name = scenario.lower().replace(' ', '-')
            snap(name)
            if scenario in ('Showcase', 'Long Read'):
                page.locator('.conversation-viewport').evaluate('node => node.scrollTop = 0')
                snap(name + '-start')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('groups', nargs='*', help=', '.join(GROUPS))
    parser.add_argument('--batch', default='latest')
    parser.add_argument('--theme', choices=['light', 'dark'], default='light')
    parser.add_argument('--width', type=int, default=800)
    parser.add_argument('--height', type=int, default=660)
    parser.add_argument('--scale', type=float, default=1)
    args = parser.parse_args()
    if not re.fullmatch(r'[A-Za-z0-9_-]+', args.batch) or set(args.groups) - set(GROUPS):
        parser.error('Invalid group or batch name.')
    output = ROOT / '.scratch' / 'visual' / args.batch / f'{args.theme}-{args.width}x{args.height}@{args.scale:g}'
    output.mkdir(parents=True, exist_ok=True)
    print(output)
    with server() as url, sync_playwright() as pw:
        browser = pw.chromium.launch(channel='msedge')
        for group in args.groups or GROUPS:
            page = browser.new_page(viewport={'width': args.width, 'height': args.height},
                                    device_scale_factor=args.scale, reduced_motion='reduce')
            page.set_default_timeout(6000)
            page.add_init_script(IPC.replace('THEME', repr(args.theme)))
            capture(page, url, output, group)
            page.close()
            print(f'Captured {group}')
        browser.close()


if __name__ == '__main__':
    main()
