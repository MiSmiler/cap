import { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { Confirm } from './Confirm';
import { Flyout } from './Flyout';
import { needsConfirmation, selected, type Choice, type ModelConfig, type Selector } from './config';

export type Controls = {
  config: ModelConfig; disabled: boolean; conversation: boolean;
  configure(id: string, value: string): void;
  saveDefault(): void;
};

export function ModelControls({ config, disabled, conversation, configure, saveDefault }: Controls) {
  const [target, setTarget] = useState<Choice>();
  function menu(label: string, field: Selector) {
    const current = selected(field);
    return <Flyout className="config-trigger" label={`${label}: ${current}`} disabled={disabled}
      trigger={<><span>{current}</span><ChevronDown size={12} /></>}>
      {close => <div role="menu" aria-label={label} className="config-menu" onKeyDown={event => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const items = Array.from(event.currentTarget.querySelectorAll('button'));
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }}>
        {field.options.map((item, index) => {
          const active = item.value === field.currentValue;
          return <div role="none" key={item.value}>
            {item.group && field.options[index - 1]?.group !== item.group && <small>{item.group}</small>}
            <button role="menuitemradio" aria-checked={active} title={item.description} onClick={() => {
              close();
              if (active) return;
              if (needsConfirmation(config, field, item.value, conversation)) setTarget(item);
              else configure(field.id, item.value);
            }}><Check size={14} />{item.name}</button>
          </div>;
        })}
        {field === config.model && <button className="save-default" role="menuitem" onClick={() => { close(); saveDefault(); }}>
          Set as default
        </button>}
      </div>}
    </Flyout>;
  }
  return <>
    {menu('Model', config.model)}
    {config.effort && menu('Effort', config.effort)}
    {target && <Confirm title="Switch model?" action="Switch Model" cancel={() => setTarget(undefined)}
      confirm={() => { setTarget(undefined); configure(config.model.id, target.value); }}>
      <p>{selected(config.model)} → {target.name}</p>
      <p>Switching models mid-conversation may prevent context cache reuse and increase token usage.</p>
      <p>Consider starting a new session instead.</p>
    </Confirm>}
  </>;
}
