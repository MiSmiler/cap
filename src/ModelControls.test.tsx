// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ModelControls } from './ModelControls';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('choosing a model changes the session only; saving the default is explicit', () => {
  const configure = vi.fn();
  const saveDefault = vi.fn();
  const options = ['Flash', 'Pro'].map(name => ({ name, value: name }));
  const model = { id: 'model', currentValue: 'Flash', options };
  render(<ModelControls config={{ model }} disabled={false} conversation={false}
    configure={configure} saveDefault={saveDefault} />);

  // jsdom has no layout. Give the flyout a visible anchor and a resize observer.
  const trigger = screen.getByRole('button', { name: 'Model: Flash' });
  vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 80, 100, 24));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Pro' }));
  expect(configure).toHaveBeenCalledWith('model', 'Pro');
  expect(saveDefault).not.toHaveBeenCalled();

  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Set as default' }));
  expect(saveDefault).toHaveBeenCalledTimes(1);
  expect(configure).toHaveBeenCalledTimes(1);
});
