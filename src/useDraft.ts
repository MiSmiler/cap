import { useLayoutEffect, useRef, useState } from 'react';

type Snapshot = { text: string; start: number; end: number; direction: 'forward' | 'backward' | 'none' };
function snapshot(field: HTMLTextAreaElement): Snapshot {
  return { text: field.value, start: field.selectionStart, end: field.selectionEnd, direction: field.selectionDirection };
}

// WebView2 shares its native undo stack across textareas, including hidden tabs.
// Keep editing native; only replay undo/redo within the current unsent draft.
export function useDraft() {
  const field = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState('');
  const reset = useRef(() => {});
  useLayoutEffect(() => {
    const input = field.current!;
    const undo: Snapshot[] = [];
    const redo: Snapshot[] = [];
    let before = snapshot(input);
    let after = before;
    let group = '';
    let pasting = false;
    let time = 0;
    function restore(backwards: boolean) {
      const step = (backwards ? undo : redo).pop();
      if (!step) return;
      (backwards ? redo : undo).push(snapshot(input));
      group = '';
      input.value = step.text;
      input.setSelectionRange(step.start, step.end, step.direction);
      setDraft(step.text);
      after = step;
    }
    function key(event: KeyboardEvent) {
      if (!event.ctrlKey || event.altKey || event.isComposing || event.keyCode === 229) return;
      const k = event.key.toLowerCase();
      if (k !== 'z' && k !== 'y') return;
      event.preventDefault();
      restore(k === 'z' && !event.shiftKey);
    }
    function prepare(event: InputEvent) {
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
        event.preventDefault();
        restore(event.inputType === 'historyUndo');
      } else {
        pasting = event.inputType === 'insertFromPaste';
        before = snapshot(input);
      }
    }
    function change(event: Event) {
      // The menu's insertText command must not merge a paste with adjacent typing.
      const type = pasting ? 'insertFromPaste' : (event as InputEvent).inputType;
      pasting = false;
      const contiguous = before.start === after.start && before.end === after.end && before.start === before.end;
      const merge = type === group && (type === 'insertCompositionText' || (contiguous && event.timeStamp - time < 1000 &&
        ['insertText', 'deleteContentBackward', 'deleteContentForward'].includes(type)));
      if (!merge) {
        undo.push(before);
        if (undo.length > 100) undo.shift();
      }
      group = type;
      time = event.timeStamp;
      after = snapshot(input);
      redo.length = 0;
      setDraft(input.value);
    }
    function separate() { group = ''; }
    reset.current = () => {
      separate();
      undo.length = redo.length = 0;
      input.value = '';
      before = after = snapshot(input);
      setDraft('');
    };
    input.addEventListener('keydown', key);
    input.addEventListener('beforeinput', prepare);
    input.addEventListener('input', change);
    input.addEventListener('compositionend', separate);
    input.addEventListener('blur', separate);
    return () => {
      input.removeEventListener('keydown', key);
      input.removeEventListener('beforeinput', prepare);
      input.removeEventListener('input', change);
      input.removeEventListener('compositionend', separate);
      input.removeEventListener('blur', separate);
    };
  }, []);
  return { draft, field, clear: () => reset.current() };
}
