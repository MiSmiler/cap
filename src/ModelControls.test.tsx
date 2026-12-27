// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ModelControls } from './ModelControls';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function selector(id: string, currentValue: string, names: string[]) {
  return { id, currentValue, options: names.map(name => ({ name, value: name })) };
}

function open() {
  const configure = vi.fn();
  const saveDefault = vi.fn();
  const model = selector('model', 'Flash', ['Flash', 'Pro', 'Lite']);
  const effort = selector('level', 'Medium', ['Low', 'Medium', 'High']);
  const props = { configure, saveDefault, disabled: false, conversation: false, config: { model, effort } };
  const { rerender } = render(<ModelControls {...props} />);
  const trigger = screen.getByRole('button', { name: 'Model: Flash, Effort: Medium' });
  vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 80, 100, 24));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  fireEvent.click(trigger);
  return { trigger, configure, saveDefault, props, rerender };
}

const option = (name: string) => screen.getByRole('menuitemradio', { name });
const save = () => screen.getByRole('menuitem', { name: 'Set as default' });

test('model and effort changes keep the panel open; only explicit saving closes it and saves', () => {
  const { configure, saveDefault, props, rerender } = open();
  fireEvent.click(option('Pro'));
  expect(configure).toHaveBeenCalledWith('model', 'Pro');
  rerender(<ModelControls {...props} configuring />);
  fireEvent.click(option('Low'));
  fireEvent.click(save());
  expect(configure).toHaveBeenCalledTimes(1);
  expect(saveDefault).not.toHaveBeenCalled();

  const model = { ...props.config.model, currentValue: 'Pro' };
  const effort = selector('level', 'High', ['High', 'Max']);
  rerender(<ModelControls {...props} config={{ model, effort }} />);
  expect(screen.queryByRole('menuitemradio', { name: 'Medium' })).toBeNull();
  fireEvent.click(option('Max'));
  expect(configure).toHaveBeenLastCalledWith('level', 'Max');
  expect(saveDefault).not.toHaveBeenCalled();
  fireEvent.click(save());
  expect(saveDefault).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('menu')).toBeNull();
});

test('keyboard moves between columns without changing settings and Escape restores focus', () => {
  const { trigger, configure } = open();
  expect(document.activeElement).toBe(option('Flash'));
  fireEvent.keyDown(option('Flash'), { key: 'ArrowRight' });
  expect(document.activeElement).toBe(option('Medium'));
  fireEvent.keyDown(option('Medium'), { key: 'ArrowDown' });
  expect(document.activeElement).toBe(option('High'));
  fireEvent.keyDown(option('High'), { key: 'ArrowLeft' });
  expect(document.activeElement).toBe(option('Flash'));
  fireEvent.keyDown(option('Flash'), { key: 'Escape' });
  expect(document.activeElement).toBe(trigger);
  expect(configure).not.toHaveBeenCalled();
});

test('a model without effort keeps the panel layout and removes the old effort from the trigger', () => {
  const { trigger, props, rerender } = open();
  fireEvent.click(option('Lite'));
  rerender(<ModelControls {...props} config={{ model: { ...props.config.model, currentValue: 'Lite' } }} />);
  expect(trigger.getAttribute('aria-label')).toBe('Model: Lite');
  expect(screen.getByRole('group', { name: 'Effort' }).textContent).toContain('Not available');
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('menu')).toBeNull();
});
