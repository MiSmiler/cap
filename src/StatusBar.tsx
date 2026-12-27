import { ModelControls, type Controls } from './ModelControls';
import { Flyout } from './Flyout';
import { Bot, X, CircleAlert, Folder, LoaderCircle, TriangleAlert } from 'lucide-react';
import { SettingsButton } from './Settings';
import { samples, scenarios, type Simulation, type Sample } from './mock';
import { permissionCases, type PermissionCase } from './mockTools';
import type { AgentView } from './agent';
import './status.css';

type SessionInfo = {
  directory: string;
  folder: string;
  agent: string;
  state: AgentView['status'];
  models?: Controls;
  approval?: () => void;
  mock?: Simulation & { select(value: Simulation): void; run(): void; reset(): void };
};

function SessionStatus({ directory, folder, agent, state, approval, mock, models }: SessionInfo) {
  const ready = state === 'Ready';
  const disconnected = state === 'Disconnected';
  return <>
    <div className="work-folder" title={directory}><Folder size={14} /><span>{folder}</span></div>
    {import.meta.env.DEV && mock ? <Flyout label="Mock Agent" className="agent-name" trigger={<><Bot size={15} /><span>{agent}</span></>}>
      {close => <div className="mock-panel">
        <header>Mock Agent<button aria-label="Close" onClick={close}><X size={15} /></button></header>
        <label>Scenario<select value={mock.sample} onChange={event => mock.select({ sample: event.target.value as Sample, speed: mock.speed })}>
          {samples.map(name => <option key={name}>{name}</option>)}
        </select></label>
        {mock.sample === 'Permission' && <label>Case<select value={mock.permissionCase ?? permissionCases[0]}
          onChange={event => mock.select({ sample: mock.sample, speed: mock.speed, permissionCase: event.target.value as PermissionCase })}>
          {permissionCases.map(name => <option key={name}>{name}</option>)}
        </select></label>}
        <p>{scenarios[mock.sample][1]}</p>
        <div role="group" aria-label="Playback">{(['Instant', 'Normal'] as const).map(speed =>
          <button key={speed} aria-pressed={speed === mock.speed} onClick={() => mock.select({ sample: mock.sample, speed, permissionCase: mock.permissionCase })}>{speed}</button>)}</div>
        <footer><button disabled={!ready && !disconnected} onClick={() => { close(); mock.reset(); }}>Reset Session</button>
          <button disabled={!ready} onClick={() => { close(); mock.run(); }}>Run Scenario</button></footer>
      </div>}
    </Flyout> : <div className="agent-name" title={agent} aria-label={agent}><Bot size={15} /><span>{agent}</span></div>}
    {models && <ModelControls {...models} />}
    {approval ? <button className="session-status waiting" onClick={approval} title="Go to permission request" aria-label="Go to permission request">
      <TriangleAlert size={14} /><span className="full-status">Waiting for permission</span><span className="short-status">Permission</span>
    </button> : <span role="status" title={state} aria-label={state} className={`session-status ${ready ? 'ready' : disconnected ? 'offline' : ''}`}>
      {ready ? <i /> : disconnected ? <CircleAlert size={14} /> : <LoaderCircle className="running" size={14} />}
      <span>{state}</span>
    </span>}
  </>;
}

export function StatusBar({ session, settings }: { session?: SessionInfo; settings: () => void }) {
  return <footer className="column status-bar">
    {session && <SessionStatus {...session} />}
    <SettingsButton onOpen={settings} />
  </footer>;
}
