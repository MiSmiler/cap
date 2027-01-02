import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Copy, Minus, Plus, Square, X } from 'lucide-react';
import { Confirm } from './Confirm';
import './tabs.css';

export const OpenSessions = createContext(new Map<string, () => void>());

export type PageSummary = {
  sessionId?: string;
  title: string;
  status: 'Idle' | 'Connecting' | 'Working' | 'Permission required' | 'Error';
  conversation: boolean;
  draft: boolean;
};
export type Setup = { directory: string; mock: boolean };
type TabState = PageSummary & { id: number; unread: boolean; setup: Setup };
type Target = number | 'window';
type ReportPageSummary = (summary: PageSummary) => void;
const blank = (id: number, setup: Setup): TabState => ({ id, setup, title: 'New Tab', status: 'Idle', conversation: false, draft: false, unread: false });
const busy = (tab: TabState) => tab.status === 'Working' || tab.status === 'Permission required';
const atRisk = (tab: TabState) => busy(tab) || tab.draft;

function Page({ id, active, update, children }: {
  id: number; active: boolean; update: (id: number, summary: PageSummary) => void; children: (report: ReportPageSummary) => ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  const report = useCallback((info: PageSummary) => update(id, info), [id, update]);
  useLayoutEffect(() => {
    if (active) page.current?.querySelector<HTMLElement>('textarea, .launcher-page .primary:enabled, .launcher-page .work-folder')?.focus({ preventScroll: true });
  }, [active]);
  return <div className="page" ref={page} inert={!active} hidden={!active}>{children(report)}</div>;
}

function Confirmation({ target, tabs, cancel, close }: { target: Target; tabs: TabState[]; cancel: () => void; close: () => void }) {
  const tasks = tabs.filter(busy).length;
  const drafts = tabs.filter(tab => tab.draft).length;
  const sessions = tabs.filter(atRisk).length;
  const approvals = tabs.filter(tab => tab.status === 'Permission required').length;
  return <Confirm title={target === 'window' ? 'Quit Cap?' : 'Close tab?'} cancel={cancel} confirm={close}
    action={tasks > 0 ? 'Stop and Close' : target === 'window' ? 'Quit Cap' : 'Close Tab'}>
    <p>{target === 'window' ? `${sessions} ${sessions === 1 ? 'session' : 'sessions'}` : tabs[0].title}
      {` · ${tasks} active · ${drafts} ${drafts === 1 ? 'draft' : 'drafts'}`}
      {approvals > 0 && ` · ${approvals} awaiting permission`}</p>
    <p>{tasks > 0 && 'Active tasks will be stopped. '}{drafts > 0 && 'Unsent drafts will be discarded.'}</p>
  </Confirm>;
}

// WebView2 disables native zoom shortcuts along with browser reload shortcuts.
// Read the current zoom separately from monitor DPI so wheel zoom stays in sync.
async function zoom(key: string) {
  const view = getCurrentWebview();
  if (key === '0') return view.setZoom(1);
  const dpi = await getCurrentWindow().scaleFactor();
  const step = Math.round(window.devicePixelRatio / dpi * 10) + (key === '-' ? -1 : 1);
  await view.setZoom(Math.min(30, Math.max(5, step)) / 10);
}

// Measured on macOS 27.2.1 with traffic_light_position (12, 20): green button ends at 72pt.
const MAC_TRAFFIC_LIGHT_SPACE = 78;
const TAB_BAR_HEIGHT = 36;
const isMacApp = () => isTauri() && navigator.userAgent.includes('Macintosh');

function useMacTabBarZoom(): number | null {
  const [zoom, setZoom] = useState<number | null>(() => (isMacApp() ? 1 : null));
  useEffect(() => {
    if (!isMacApp()) return;
    const win = getCurrentWindow();
    let active = true;
    let frame = 0;
    let request = 0;
    function sync() {
      const current = ++request;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        void Promise.allSettled([win.isFullscreen(), win.scaleFactor(), win.innerSize()]).then(([fullscreen, dpi, size]) => {
          if (!active || current !== request) return;
          if (fullscreen.status === 'fulfilled' && fullscreen.value) {
            setZoom(null);
            return;
          }
          let next = 1;
          if (dpi.status === 'fulfilled' && size.status === 'fulfilled' && dpi.value > 0 && window.innerWidth > 0) {
            const ratio = size.value.width / dpi.value / window.innerWidth;
            if (Number.isFinite(ratio) && ratio > 0) next = ratio;
          }
          setZoom(prev => {
            if (prev === null) return next;
            const prevSpace = Math.ceil(MAC_TRAFFIC_LIGHT_SPACE / prev);
            const nextSpace = Math.ceil(MAC_TRAFFIC_LIGHT_SPACE / next);
            const prevHeight = prev < 1 ? Math.ceil(TAB_BAR_HEIGHT / prev) : TAB_BAR_HEIGHT;
            const nextHeight = next < 1 ? Math.ceil(TAB_BAR_HEIGHT / next) : TAB_BAR_HEIGHT;
            return prevSpace === nextSpace && prevHeight === nextHeight ? prev : next;
          });
        });
      });
    }
    sync();
    window.addEventListener('resize', sync);
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', sync);
    };
  }, []);
  return zoom;
}

function WindowControls({ quit }: { quit: () => void }) {
  const [visible, setVisible] = useState(false);
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    const win = getCurrentWindow();
    let frame = 0;
    function sync() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { void win.isMaximized().then(setMaximized); });
    }
    void win.isDecorated().then(decorated => setVisible(!decorated));
    sync();
    window.addEventListener('resize', sync);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', sync);
    };
  }, []);
  if (!visible) return null;
  const win = getCurrentWindow();
  const label = maximized ? 'Restore' : 'Maximize';
  return <div className="window-controls">
    <button title="Minimize" aria-label="Minimize" onClick={() => win.minimize()}><Minus size={15} /></button>
    <button title={label} aria-label={label} onClick={() => win.toggleMaximize()}>
      {maximized ? <Copy size={12} /> : <Square size={12} />}
    </button>
    <button className="quit" title="Close window" aria-label="Close window" onClick={quit}><X size={16} /></button>
  </div>;
}

export function Tabs({ children, settings, initial }: {
  children: (report: ReportPageSummary, setup: Setup, configure: (setup: Setup) => void) => ReactNode;
  settings: () => void;
  initial: Setup;
}) {
  const [tabs, setTabs] = useState(() => [blank(1, initial)]);
  const [active, setActive] = useState(1);
  const [closeError, setCloseError] = useState(false);
  const [confirm, setConfirm] = useState<Target | null>(null);
  const next = useRef(2);
  const selected = useRef<HTMLDivElement>(null);
  const current = useRef(active);
  const update = useCallback((id: number, summary: PageSummary) => {
    const background = current.current !== id;
    setTabs(prev => prev.map(tab => tab.id !== id ? tab : { ...tab, ...summary,
      unread: background && (tab.unread || (busy(tab) && summary.status === 'Idle' && summary.conversation)),
    }));
  }, []);
  useLayoutEffect(() => {
    const tab = selected.current;
    if (!tab?.parentElement) return;
    const reveal = () => tab.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(tab.parentElement);
    return () => observer.disconnect();
  }, [active]);

  function select(id: number) {
    current.current = id;
    setActive(id);
    setTabs(prev => prev.map(tab => tab.id === id ? { ...tab, unread: false } : tab));
  }
  function add() {
    const tab = blank(next.current++, tabs.find(item => item.id === active)?.setup ?? initial);
    setTabs(prev => [...prev, tab]);
    select(tab.id);
  }
  function close(target: Target) {
    setConfirm(null);
    if (target === 'window') {
      void invoke('quit_app').catch(error => {
        console.error('Could not close Cap.', error);
        setCloseError(true);
      });
      return;
    }
    const index = tabs.findIndex(tab => tab.id === target);
    const rest = tabs.filter(tab => tab.id !== target);
    setTabs(rest);
    if (!rest.length) add();
    else if (active === target) select(rest[Math.min(index, rest.length - 1)].id);
  }
  function request(target: Target) {
    if (confirm !== null) return;
    if (tabs.some(tab => (target === 'window' || tab.id === target) && atRisk(tab))) setConfirm(target);
    else close(target);
  }
  const quit = useRef(() => request('window'));
  useLayoutEffect(() => { quit.current = () => request('window'); });
  useEffect(() => {
    if (!isTauri()) return;
    const registration = getCurrentWindow().onCloseRequested(event => {
      event.preventDefault();
      quit.current();
    });
    return () => { void registration.then(unlisten => unlisten()); };
  }, []);
  useLayoutEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' && !event.repeat && !event.defaultPrevented && !document.querySelector('dialog[open]')) {
        document.querySelector<HTMLButtonElement>('.page:not([hidden]) button[aria-label="Stop"]')?.click();
        return;
      }
      if (event.key === 'Enter' && event.target === document.body && !event.defaultPrevented && !event.repeat &&
          !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !document.querySelector('dialog[open]')) {
        document.querySelector<HTMLButtonElement>('.page:not([hidden]) .launch-actions .primary')?.click();
        return;
      }
      if (!event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (isTauri() && navigator.userAgent.includes('Windows') && ['=', '+', '-', '0'].includes(key) && !event.metaKey) {
        event.preventDefault();
        void zoom(key).catch(error => console.error('Could not zoom the window.', error));
        return;
      }
      if (!['t', 'w', 'tab', ','].includes(key) && !/^[1-9]$/.test(key)) return;
      event.preventDefault();
      if (event.repeat && key !== 'tab') return;
      const modal = document.querySelector('dialog[open]');
      if (modal && !(key === 'w' && modal.matches('.session-picker'))) return;
      const index = tabs.findIndex(tab => tab.id === active);
      if (key === 't') add();
      else if (key === 'w') request(active);
      else if (key === ',') settings();
      else if (key === 'tab') select(tabs[(index + (event.shiftKey ? -1 : 1) + tabs.length) % tabs.length].id);
      else {
        const tab = tabs.at(key === '9' ? -1 : Number(key) - 1);
        if (tab) select(tab.id);
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  });

  const open = new Map<string, () => void>();
  for (const tab of tabs) {
    if (tab.sessionId && !tab.setup.mock) open.set(tab.sessionId, () => {
      // The picker belongs to an empty setup tab, never a conversation.
      setTabs(prev => prev.filter(item => item.id !== active));
      select(tab.id);
    });
  }
  const macZoom = useMacTabBarZoom();
  const macInset: CSSProperties | undefined = macZoom === null ? undefined : {
    paddingInlineStart: Math.ceil(MAC_TRAFFIC_LIGHT_SPACE / macZoom),
    ...(macZoom < 1 ? { height: Math.ceil(TAB_BAR_HEIGHT / macZoom) } : {}),
  };
  return <div className="workspace">
    <nav className="tab-bar" aria-label="Sessions" data-tauri-drag-region="deep"
      data-mac-inset={macZoom !== null || undefined} style={macInset}>
      <div className="tabs" onWheel={event => {
        if (!event.ctrlKey && !event.shiftKey && !event.deltaX) event.currentTarget.scrollLeft += event.deltaY;
      }}>{tabs.map(tab => {
        const status = tab.unread && tab.status === 'Idle' ? 'Unread' : tab.status;
        return <div className="tab" key={tab.id} ref={tab.id === active ? selected : null} data-active={tab.id === active}>
          <button className="tab-title" title={`${tab.title} — ${status}`} aria-current={tab.id === active} onClick={() => select(tab.id)}>
            <span className="dot" data-status={status} aria-label={status} />{tab.title}
          </button>
          <button className="icon" title="Close tab (Ctrl+W)" aria-label={`Close ${tab.title}`} onClick={() => request(tab.id)}><X size={14} /></button>
        </div>;
      })}</div>
      <button className="icon" title="New tab (Ctrl+T)" aria-label="New tab" onClick={add}><Plus size={16} /></button>
      <div className="drag-space" data-tauri-drag-region="true" />
      <WindowControls quit={() => request('window')} />
    </nav>
    <OpenSessions.Provider value={open}>
      {tabs.map(tab => <Page key={tab.id} id={tab.id} active={tab.id === active} update={update}>
        {report => children(report, tab.setup, setup => setTabs(prev => prev.map(item => item.id === tab.id ? { ...item, setup } : item)))}
      </Page>)}
    </OpenSessions.Provider>
    {closeError && <div className="notice" role="alert">Could not close Cap. Please try again.<button onClick={() => setCloseError(false)}>Dismiss</button></div>}
    {confirm !== null && <Confirmation tabs={tabs.filter(tab => confirm === 'window' || tab.id === confirm)} target={confirm}
      cancel={() => setConfirm(null)} close={() => close(confirm)} />}
  </div>;
}
