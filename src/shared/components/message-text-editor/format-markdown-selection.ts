import {parseInline, type MarkdownPart} from './editable-markdown';

interface Mark {readonly open: string; readonly close: string;}
interface Run {readonly text: string; readonly marks: readonly Mark[]; readonly selected: boolean;}
const key = (mark: Mark): string => mark.open.startsWith('[') ? mark.open.split(':')[0] : mark.open;

/** Change visible runs, keeping all wrappers balanced even across an existing style. */
export function formatMarkdownSelection(value: string, start: number, end: number, open: string, close: string): {text: string; selectionStart: number; caret: number} {
  const target = {open, close};
  const lines: {heading: string; runs: Run[]}[] = [];
  let offset = 0;
  for (const line of value.split('\n')) {
    const heading = /^((?:#{1,6}|-#|[-+*]|\d+\.) )(?=\S)/u.exec(line)?.[0] ?? '';
    offset += heading.length;
    const runs: Run[] = [];
    const visit = (parts: readonly MarkdownPart[], marks: readonly Mark[]): void => {
      for (const part of parts) {
        if (part.text !== undefined) {
          const from = Math.max(0, Math.min(part.text.length, start - offset));
          const to = Math.max(from, Math.min(part.text.length, end - offset));
          for (const [text, selected] of [[part.text.slice(0, from), false], [part.text.slice(from, to), true], [part.text.slice(to), false]] as const) {
            if (text) runs.push({text, marks, selected});
          }
          offset += part.text.length;
        } else {
          offset += part.open.length;
          visit(part.children, [...marks, part]);
          offset += part.close.length;
        }
      }
    };
    visit(parseInline(line.slice(heading.length)), []);
    lines.push({heading, runs});
    offset++;
  }
  const selected = lines.flatMap(line => line.runs).filter(run => run.selected);
  if (!selected.length) return {text: value, selectionStart: start, caret: end};
  const remove = selected.every(run => run.marks.some(mark => mark.open === open));
  let text = '';
  let caret = end;
  let selectionStart: number | undefined;
  lines.forEach((line, lineIndex) => {
    if (lineIndex) text += '\n';
    text += line.heading;
    let active: readonly Mark[] = [];
    for (const run of line.runs) {
      const marks = run.selected ? run.marks.filter(mark => key(mark) !== key(target)) : [...run.marks];
      if (run.selected && !remove) marks.push(target);
      let common = 0;
      while (common < active.length && common < marks.length && active[common].open === marks[common].open) common++;
      for (const mark of active.slice(common).reverse()) text += mark.close;
      for (const mark of marks.slice(common)) text += mark.open;
      if (run.selected) selectionStart ??= text.length;
      text += run.text;
      if (run.selected) caret = text.length;
      active = marks;
    }
    for (const mark of [...active].reverse()) text += mark.close;
  });
  return {text, selectionStart: selectionStart ?? start, caret};
}
