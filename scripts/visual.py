"""Capture reproducible UI states without a native agent or user data."""
import argparse
import base64
from contextlib import contextmanager
from pathlib import Path
import re
import subprocess
import socket
from tempfile import TemporaryDirectory
import time
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
VISUAL = ROOT / '.scratch' / 'visual'
# Ownership lets a failed retry invalidate just the requested groups.
GROUPS = {
    'launcher': ('launcher', 'new-session-hover', 'resume-session-hover'),
    'tabs': ('add-hover', 'tabs', 'close-hover'),
    'session': ('ready', 'long-name', 'working', 'disconnected'),
    'menus': ('mock', 'model', 'effort', 'switch'),
    'dialogs': ('settings', 'folder', 'resume', 'close'),
    'content': ('showcase', 'showcase-start', 'long-read', 'long-read-start',
                'tool-calls', 'tool-failure', 'permission'),
}


def invalidate(output, groups):
    for folder in (output, output / 'compare'):
        if folder.resolve() != folder:
            raise ValueError(f'Refusing to clear redirected path: {folder}')
    for group in groups:
        for name in GROUPS[group]:
            for suffix in ('.png', '-detail.png'):
                for folder in (output, output / 'compare'):
                    (folder / (name + suffix)).unlink(missing_ok=True)


def compare(page, baseline, staged):
    target = staged / 'compare'
    target.mkdir()
    for image in staged.glob('*.png'):
        reference = baseline / image.name
        if not reference.is_file():
            print(f'No matching baseline: {reference}')
            continue
        sources = [base64.b64encode(path.read_bytes()).decode() for path in (reference, image)]
        data = page.evaluate('''async sources => {
            const images = await Promise.all(sources.map(async source => {
                const image = new Image();
                image.src = 'data:image/png;base64,' + source;
                await image.decode();
                return image;
            }));
            const width = Math.max(...images.map(image => image.width));
            const canvas = document.createElement('canvas');
            canvas.width = width * 2 + 12;
            canvas.height = Math.max(...images.map(image => image.height)) + 32;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#dedede';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.fillStyle = '#333';
            ctx.font = '14px sans-serif';
            images.forEach((image, i) => {
                const x = i * (width + 12);
                ctx.fillText(i ? 'After' : 'Before', x + 6, 21);
                ctx.drawImage(image, x, 32);
            });
            return canvas.toDataURL().split(',')[1];
        }''', sources)
        (target / image.name).write_bytes(base64.b64decode(data))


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
        if name not in GROUPS[group]:
            raise ValueError(f'Unregistered capture: {group}/{name}')
        page.evaluate('document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))')
        options = dict(animations='disabled', caret='hide')
        page.screenshot(path=output / f'{name}.png', **options)
        if detail:
            clip = page.locator(detail).evaluate('''node => {
                const rect = node.getBoundingClientRect();
                const x = Math.max(0, Math.floor(rect.left) - 16);
                const y = Math.max(0, Math.floor(rect.top) - 16);
                const below = node.matches('.flyout') ? 36 : 16;
                return {x, y, width: Math.min(innerWidth, Math.ceil(rect.right) + 16) - x,
                              height: Math.min(innerHeight, Math.ceil(rect.bottom) + below) - y};
            }''')
            page.screenshot(path=output / f'{name}-detail.png', clip=clip, **options)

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
        button('Model: Mock Flash, Effort: Medium').click()
        page.get_by_role('menuitemradio', name='Mock Pro').hover()
        snap('model', '.flyout')
        page.keyboard.press('ArrowRight')
        page.get_by_role('menuitemradio', name='Low').hover()
        snap('effort', '.flyout')
        dismiss()
        run('Showcase')
        button('Model: Mock Flash, Effort: Medium').click()
        page.get_by_role('menuitemradio', name='Mock Pro').click()
        snap('switch', 'dialog')
    elif group == 'session':
        start(False)
        snap('ready', '.status-bar')
        page.reload()
        start()
        button('Model: Mock Flash, Effort: Medium').click()
        page.get_by_role('group', name='Model', exact=True).get_by_role('menuitemradio').last.click()
        button('Model: Mock Experimental Extended Reasoning Model, Effort: Medium').wait_for()
        dismiss()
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
    parser.add_argument('--fresh', action='store_true', help='Clear previous review captures across all batches')
    parser.add_argument('--compare', metavar='BATCH', help='Pair new captures with matching baseline images')
    parser.add_argument('--theme', choices=['light', 'dark'], default='light')
    parser.add_argument('--width', type=int, default=800)
    parser.add_argument('--height', type=int, default=660)
    parser.add_argument('--scale', type=float, default=1)
    args = parser.parse_args()
    for batch in (args.batch, args.compare):
        if batch is not None and not re.fullmatch(r'[A-Za-z0-9_-]+', batch):
            parser.error('Invalid batch name.')
    if set(args.groups) - set(GROUPS):
        parser.error('Invalid group name.')
    if args.compare and (args.fresh or args.compare.lower() == args.batch.lower()):
        parser.error('Comparison requires a separate, preserved baseline batch.')
    groups = args.groups or GROUPS
    config = f'{args.theme}-{args.width}x{args.height}@{args.scale:g}'
    output = VISUAL / args.batch / config
    if args.fresh:
        for folder in VISUAL.glob('*/*'):
            if re.fullmatch(r'(light|dark)-\d+x\d+@[\d.e+-]+', folder.name) and folder.is_dir():
                invalidate(folder, GROUPS)
    invalidate(output, groups)
    output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=VISUAL) as temp, server() as url, sync_playwright() as pw:
        staged = Path(temp)
        browser = pw.chromium.launch(channel='msedge')
        for group in groups:
            page = browser.new_page(viewport={'width': args.width, 'height': args.height},
                                    device_scale_factor=args.scale, reduced_motion='reduce')
            page.set_default_timeout(6000)
            page.add_init_script(IPC.replace('THEME', repr(args.theme)))
            capture(page, url, staged, group)
            page.close()
        if args.compare:
            compare(browser.new_page(), VISUAL / args.compare / config, staged)
        browser.close()
        for image in staged.rglob('*.png'):
            target = output / image.relative_to(staged)
            target.parent.mkdir(exist_ok=True)
            image.replace(target)
    print(f'Captured {", ".join(groups)}: {output}')


if __name__ == '__main__':
    main()
