import { expect, test } from 'vitest';
import { needsConfirmation, readConfig, selected } from './config';

const model = { id: 'engine', category: 'model', type: 'select', currentValue: 'a',
  options: [{ name: 'Group', options: [{ name: 'Alpha', value: 'a' }, { name: 'Beta', value: 'b' }] }] };
const effort = { id: 'level', category: 'thought_level', type: 'select', currentValue: 'low',
  options: [{ name: 'Low', value: 'low' }] };

test('reads the agent IDs and groups and discards obsolete effort options', () => {
  const config = readConfig([model, effort])!;
  expect(selected(config.model)).toBe('Alpha');
  expect(config.model.options[1].group).toBe('Group');
  expect(config.effort?.id).toBe('level');
  expect(readConfig([model])?.effort).toBeUndefined();
});

test('only changing models with existing context requires confirmation', () => {
  const config = readConfig([model, effort])!;
  expect(needsConfirmation(config, config.model, 'b', true)).toBe(true);
  expect(needsConfirmation(config, config.model, 'a', true)).toBe(false);
  expect(needsConfirmation(config, config.model, 'b', false)).toBe(false);
  expect(needsConfirmation(config, config.effort!, 'high', true)).toBe(false);
});
