import { expect, test } from 'vitest';
import { applyPreference, needsConfirmation, readConfig, selected } from './config';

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

test('applies model first, then uses the new effort ID and choices', async () => {
  const initial = readConfig([model])!;
  const calls: string[] = [];
  const changed = { ...model, currentValue: 'b' };
  const updated = { ...effort, currentValue: 'high', options: [...effort.options, { name: 'High', value: 'high' }] };
  await applyPreference(initial, { model: 'b', effort: 'low' }, async (id, value) => {
    calls.push(`${id}:${value}`);
    return readConfig([changed, id === 'engine' ? updated : effort])!;
  });
  expect(calls).toEqual(['engine:b', 'level:low']);
  await expect(applyPreference(initial, { model: 'gone' }, async () => initial)).rejects.toThrow();
});

test('only changing models with existing context requires confirmation', () => {
  const config = readConfig([model, effort])!;
  expect(needsConfirmation(config, config.model, 'b', true)).toBe(true);
  expect(needsConfirmation(config, config.model, 'a', true)).toBe(false);
  expect(needsConfirmation(config, config.model, 'b', false)).toBe(false);
  expect(needsConfirmation(config, config.effort!, 'high', true)).toBe(false);
});
