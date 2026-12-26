import { Bot, CircleAlert, Folder, LoaderCircle, TriangleAlert } from 'lucide-react';
import { SettingsButton } from './Settings';
import { samples, type Sample } from './mock';
import type { AgentView } from './agent';
import './status.css';

type SessionInfo = {
  directory: string;
  folder: string;
  agent: string;
  state: AgentView['status'];
  approval?: () => void;
  mock?: { sample: Sample; select: (sample: Sample) => void };
};

function SessionStatus({ directory, folder, agent, state, approval, mock }: SessionInfo) {
  const ready = state === 'Ready';
  const disconnected = state === 'Disconnected';
  return <>
    <div className="work-folder" title={directory}><Folder size={14} /><span>{folder}</span></div>
    <div className="agent-name" title={agent} aria-label={agent}><Bot size={15} /><span>{agent}</span></div>
    {import.meta.env.DEV && mock && <select aria-label="Sample" title={`Sample: ${mock.sample}`}
      value={mock.sample} disabled={!ready && !disconnected} onChange={event => mock.select(event.target.value as Sample)}>
      {samples.map(name => <option key={name}>{name}</option>)}
    </select>}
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
