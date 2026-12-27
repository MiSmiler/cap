import type { Permission, SessionEvent, Tool } from './session';

function file(path: string, content: string) {
  return {
    title: `File ${path.split('/').at(-1)}`,
    input: JSON.stringify({ Content: content, Path: path }, null, 2),
    detail: `${path}\n${content}`,
  };
}

const write = file('C:/Demo/test-cap/notes.md', '# Release notes\n\n**Settings**\n\n- Keep existing preferences.\n- Default to an empty object.\n- Report invalid data.\n');
const edit = file('src/settings.ts', "export const load = () => JSON.parse(localStorage.settings ?? '{}');");
const command = { title: 'Run command', input: JSON.stringify({ CommandLine: 'pnpm test', WaitMsBeforeAsync: 5000 }, null, 2) };
const longText = Array.from({ length: 60 }, (_, i) => `Fixture ${i + 1}: load saved settings and verify the fallback.`).join('\n');
const cases = {
  'Simple command': { title: 'Run command', input: 'echo CAP_DEMO' },
  'Structured command': command,
  'File write': write,
  'File edit': edit,
  'Long file': file('docs/fixtures.txt', longText),
  'Complex input': { title: 'Run command', input: JSON.stringify({ CommandLine: 'pnpm test', cwd: '../other-project' }, null, 2) },
  'Unknown tool': { title: 'Publish snapshot', input: '{"target":"preview"}', detail: 'Replace the previous snapshot.' },
};
export type PermissionCase = keyof typeof cases | 'All';
const names = Object.keys(cases) as (keyof typeof cases)[];
export const permissionCases: PermissionCase[] = [...names, 'All'];
const options: Permission['options'] = [
  { optionId: 'deny', kind: 'reject_once', name: 'Reject' },
  { optionId: 'allow', kind: 'allow_once', name: 'Allow once' },
];
let nextKey = 0;
export function* requests(selected: PermissionCase = 'Simple command') {
  for (const name of selected === 'All' ? names : [selected]) {
    yield {
      kind: 'permission' as const, key: ++nextKey, id: name, changes: cases[name],
      options: name === 'Long file' ? [...options, { optionId: 'always', kind: 'allow_always', name: 'Remember' }] : options,
    };
  }
}

export function* gallery(): Generator<SessionEvent> {
  function entry(id: string, fields: Pick<Tool, 'title'> & Partial<Tool>): Tool {
    return { kind: 'tool', id, status: 'done', ...fields };
  }
  yield { kind: 'thought', text: 'Check the existing fallback before editing the loader.' };
  yield entry('list', { title: 'List src', detail: 'settings.ts\nsettings.test.ts' });
  yield entry('read', { title: 'Read src/settings.ts', detail: 'export const load = () => JSON.parse(localStorage.settings);' });
  yield entry('find', { title: 'Search for loadSettings', input: 'loadSettings', output: 'src/main.ts:24' });
  yield entry('path', { title: 'Read packages/workspace/settings/integration/fixtures/imported/preferences/legacy/defaults/user-settings.json', detail: '{}' });
  yield { kind: 'text', text: 'The loader assumes the key exists. I’ll add a fallback and check the fixtures.' };
  yield entry('edit', { ...edit, title: 'Edit src/settings.ts' });
  yield entry('write', { ...write, decision: 'Selected: Allow once' });
  yield entry('lint', { title: 'Run pnpm lint', input: 'pnpm lint', output: 'No warnings.' });
  yield entry('test', { ...command, status: 'failed', detail: 'Settings loader · missing key', output: 'Expected {} but received undefined.' });
  yield entry('fixture', { title: 'Read test fixtures', detail: longText });
  yield entry('empty', { title: 'Refresh fixture index' });
  yield entry('custom', { ...cases['Unknown tool'], status: 'stopped', decision: 'Selected: Reject' });
  yield entry('remote', { title: 'Check remote cache', status: 'unknown' });
  yield entry('failed', { title: 'Restore cached result', status: 'failed' });
  yield entry('retry', { title: 'Run local checks', input: `pnpm test --filter ${'settings-loader-'.repeat(10)}integration`, output: '18 tests passed.' });
  yield { kind: 'text', text: 'The cache was unavailable. All 18 local checks passed.' };
}
