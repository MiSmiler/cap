import { useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Star } from 'lucide-react';
import { Confirm } from './Confirm';
import { Flyout } from './Flyout';
import { needsConfirmation, selected, type Choice, type ModelConfig, type Selector } from './config';

export type Controls = {
  config: ModelConfig; disabled: boolean; configuring?: boolean; conversation: boolean;
  configure(id: string, value: string): void;
  saveDefault(): void;
};

function navigate(event: KeyboardEvent<HTMLDivElement>) {
  const key = event.key;
  if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
  event.preventDefault();
  const menu = event.currentTarget;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const column = menu.querySelectorAll('[role=group]')[key === 'ArrowLeft' ? 0 : 1];
    (column.querySelector<HTMLButtonElement>('[aria-checked=true]') ?? column.querySelector('button'))?.focus();
    return;
  }
  const column = (event.target as HTMLElement).closest('[role=group]');
  const items = Array.from((column ?? menu).querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
  const index = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1
    : (index + (key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
}

function ModelPanel({ config, configuring, conversation, configure, saveDefault, close }: Controls & { close(): void }) {
  const [target, setTarget] = useState<Choice>();
  function column(label: string, field?: Selector) {
    return <div role="group" aria-label={label}>
      <div className="config-heading">{label}</div>
      <div className="config-options">
        {field ? field.options.map((item, index) => {
          const active = item.value === field.currentValue;
          return <div role="none" key={item.value}>
            {item.group && field.options[index - 1]?.group !== item.group && <small>{item.group}</small>}
            <button role="menuitemradio" aria-checked={active} aria-disabled={!!configuring} title={item.description}
              onClick={() => {
                if (active || configuring) return;
                if (needsConfirmation(config, field, item.value, conversation)) setTarget(item);
                else configure(field.id, item.value);
              }}><Check size={14} />{item.name}</button>
          </div>;
        }) : <small>Not available</small>}
      </div>
    </div>;
  }
  return <>
    <div role="menu" aria-label="Model and effort" className="config-menu" onKeyDown={navigate}>
      {column('Model', config.model)}
      {column('Effort', config.effort)}
      <footer><button className="save-default" role="menuitem" disabled={configuring}
        onClick={() => { close(); saveDefault(); }}><Star size={14} />Set as default</button></footer>
    </div>
    {target && <div onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
      <Confirm title="Switch model?" action="Switch Model" cancel={() => setTarget(undefined)}
        confirm={() => { setTarget(undefined); configure(config.model.id, target.value); }}>
        <p>{selected(config.model)} → {target.name}</p>
        <p>Switching models mid-conversation may prevent context cache reuse and increase token usage.</p>
        <p>Consider starting a new session instead.</p>
      </Confirm>
    </div>}
  </>;
}

export function ModelControls(props: Controls) {
  const model = selected(props.config.model);
  const effort = props.config.effort && selected(props.config.effort);
  return <Flyout className="config-trigger" disabled={props.disabled}
    label={`Model: ${model}${effort ? `, Effort: ${effort}` : ''}`}
    trigger={<><span>{model}</span>{effort && <span className="config-effort">· {effort}</span>}<ChevronDown size={12} /></>}>
    {close => <ModelPanel {...props} close={close} />}
  </Flyout>;
}
