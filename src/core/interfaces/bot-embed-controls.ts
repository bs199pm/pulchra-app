import {reportError} from '@core/services/report-error';
import {renderedEmbedStyle} from './bot-embed-css-motion';
import {BOT_EMBED_POLICY, type BotEmbedNode, validBotEmbedValue} from './bot-embed';
import type {BotCommandArguments} from '../services/bot-commands.service';

export interface EmbedChannelPage {rows: {id: string; name: string}[]; next: string | null}
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLFieldSetElement;
export function applyEmbedAttributes(target: HTMLElement | SVGElement, node: BotEmbedNode) {
  for (const [key, value] of Object.entries(node.attributes ?? {})) target.setAttribute(key,
    ['aria-labelledby', 'aria-describedby', 'aria-controls'].includes(key) ? value.split(' ').map(id => `embed-${id}`).join(' ') : value);
  if (node.id) target.id = `embed-${node.id}`; else target.removeAttribute('id');
}

/** Inert controls; values leave the client only through authored event bindings. */
export function createBotEmbedControls(document: Document,
  search: (query: string, after: string | null) => Promise<EmbedChannelPage>) {
  const readers = new Map<BotEmbedNode, () => string | number | boolean | undefined>();
  const controls: (Control | HTMLButtonElement)[] = [];
  const elements = new Map<BotEmbedNode, {wrapper: HTMLElement; input: Control; caption: HTMLElement}>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let disposed = false, disabled = false;
  const render = (node: BotEmbedNode): HTMLElement => {
    const field = node.field!;
    const wrapper = document.createElement('div');
    const label = document.createElement('label');
    const caption = document.createElement('span');
    caption.textContent = field.label + (field.required ? ' (required)' : '');
    label.append(caption); wrapper.append(label);
    if (node.tag === 'radio-group') {
      const group = document.createElement('fieldset');
      const legend = document.createElement('legend'); legend.textContent = caption.textContent;
      group.append(legend); wrapper.replaceChildren(group);
      const populate = (value: string) => {
        for (const option of field.options ?? []) {
          const item = document.createElement('label'), radio = document.createElement('input');
          radio.type = 'radio'; radio.name = `embed-field-${field.name}`; radio.value = option.value;
          radio.checked = option.value === value; radio.required = !!field.required;
          for (const [key, value] of Object.entries(node.styles)) radio.style.setProperty(key, renderedEmbedStyle(key, value));
          item.append(radio, document.createTextNode(option.label)); group.append(item);
        }
      };
      populate(String(field.value ?? ''));
      readers.set(node, () => group.querySelector<HTMLInputElement>('input:checked')?.value);
      controls.push(group); elements.set(node, {wrapper, input: group, caption: legend});
      applyEmbedAttributes(group, node);
      return wrapper;
    } else if (node.tag === 'textarea') {
      const input = document.createElement('textarea'); input.value = String(field.value ?? '');
      input.required = !!field.required; input.maxLength = field.max_length ?? 256;
      readers.set(node, () => input.value || undefined); controls.push(input); label.append(input);
    } else if (node.tag === 'input') {
      const input = document.createElement('input');
      input.type = field.kind === 'decimal' ? 'number' : field.kind!; input.autocomplete = 'off'; input.required = !!field.required;
      if (field.kind === 'checkbox') {input.checked = field.value === true; input.required = false;}
      else {input.value = String(field.value ?? '');}
      if (field.kind === 'text') input.maxLength = field.max_length ?? 256;
      if (field.kind === 'number') {
        input.step = '1'; input.min = String(field.min ?? -Number.MAX_SAFE_INTEGER); input.max = String(field.max ?? Number.MAX_SAFE_INTEGER);
      }
      if (field.kind === 'decimal' || field.kind === 'range') {
        input.min = String(field.min ?? 0); input.max = String(field.max ?? 100); input.step = String(field.step ?? (field.kind === 'range' ? 1 : 0.01));
        input.value = String(field.value ?? (field.kind === 'range' ? field.min ?? 0 : ''));
      }
      readers.set(node, () => input.type === 'checkbox' ? input.checked : input.value === '' ? undefined : ['number', 'range'].includes(input.type) ? input.valueAsNumber : input.value);
      controls.push(input); label.append(input);
    } else {
      const select = document.createElement('select');
      select.required = !!field.required;
      const option = (value: string, text: string) => {const item = document.createElement('option'); item.value = value; item.textContent = text; return item;};
      select.append(option('', 'Choose an option'));
      for (const choice of field.options ?? []) select.append(option(choice.value, choice.label));
      if (node.tag === 'channel-picker' && typeof field.value === 'string') select.append(option(field.value, `Channel ${field.value}`));
      select.value = String(field.value ?? '');
      readers.set(node, () => select.value || undefined);
      controls.push(select); label.append(select);
      if (node.tag === 'channel-picker') {
        const searchLabel = document.createElement('label'), query = document.createElement('input');
        query.type = 'search'; query.maxLength = 128; query.autocomplete = 'off';
        searchLabel.append(document.createTextNode(`Search ${field.label}`), query);
        wrapper.prepend(searchLabel);
        const more = document.createElement('button'), status = document.createElement('p');
        more.type = 'button'; more.textContent = 'More channels'; more.hidden = true;
        status.setAttribute('role', 'status'); wrapper.append(more, status);
        controls.push(query, more);
        let generation = 0, next: string | null = null, timer: ReturnType<typeof setTimeout> | undefined;
        const load = async (after: string | null) => {
          const current = ++generation;
          more.hidden = true; status.textContent = 'Loading channels…';
          try {
            const page = await search(query.value, after);
            if (disposed || current !== generation) return;
            const selected = select.selectedOptions[0];
            const value = select.value;
            select.replaceChildren(option('', 'Choose an option'));
            if (value && selected && !page.rows.some(r => r.id === value)) select.append(option(value, selected.textContent ?? value));
            for (const row of page.rows) select.append(option(row.id, row.name));
            select.value = value; next = page.next; more.hidden = !next;
            status.textContent = page.rows.length ? '' : 'No matching permitted channels.';
          } catch (caughtError) {reportError(caughtError,'bot-embed-controls.ts:98');
            if (!disposed && current === generation) status.textContent = 'Channels unavailable. Search again to retry.';
          }
        };
        query.addEventListener('focus', () => {if (!disabled) void load(null);});
        query.addEventListener('input', () => {
          ++generation; more.hidden = true;
          if (timer) {clearTimeout(timer); timers.delete(timer);}
          timer = setTimeout(() => {timers.delete(timer!); if (!disposed && !disabled) void load(null);}, 200);
          timers.add(timer);
        });
        more.addEventListener('click', () => {if (!disabled && next) void load(next);});
      }
    }
    const input = label.querySelector('input,select,textarea') as Control;
    const authoredLabel = node.tag !== 'channel-picker' && (node.attributes?.['aria-label'] || node.attributes?.['aria-labelledby']);
    elements.set(node, {wrapper: authoredLabel ? input : wrapper, input, caption});
    for (const [name, value] of Object.entries(node.styles)) input.style.setProperty(name, renderedEmbedStyle(name, value));
    applyEmbedAttributes(input, node);
    return authoredLabel ? input : wrapper;
  };
  return {
    render,
    element(node: BotEmbedNode) {return elements.get(node)?.input;},
    update(previous: BotEmbedNode, node: BotEmbedNode) {
      const entry = elements.get(previous)!;
      const {input, caption} = entry, field = node.field!;
      const reset = previous.value_revision !== node.value_revision || previous.field!.value !== field.value;
      caption.textContent = field.label + (field.required ? ' (required)' : '');
      if (input instanceof HTMLFieldSetElement) {
        const current = input.querySelector<HTMLInputElement>('input:checked')?.value;
        if (JSON.stringify(previous.field!.options) !== JSON.stringify(field.options)) {
          for (const label of Array.from(input.querySelectorAll('label'))) label.remove();
          for (const option of field.options ?? []) {
            const label = document.createElement('label'), radio = document.createElement('input');
            radio.type = 'radio'; radio.name = `embed-field-${field.name}`; radio.value = option.value;
            radio.checked = option.value === current; label.append(radio, document.createTextNode(option.label)); input.append(label);
          }
        }
        for (const radio of Array.from(input.querySelectorAll('input'))) {
          radio.required = !!field.required; if (reset) radio.checked = radio.value === field.value;
          radio.removeAttribute('style'); for (const [key, value] of Object.entries(node.styles)) radio.style.setProperty(key, renderedEmbedStyle(key, value));
        }
      } else if (input instanceof HTMLTextAreaElement) {
        input.required = !!field.required; input.maxLength = field.max_length ?? 256; if (reset) input.value = String(field.value ?? '');
      } else if (input instanceof HTMLInputElement) {
        input.required = !!field.required;
        if (field.kind === 'checkbox') {input.required = false; if (reset) input.checked = field.value === true;}
        else if (reset) input.value = String(field.value ?? '');
        if (field.kind === 'text') input.maxLength = field.max_length ?? 256;
        if (field.kind === 'number') {input.min = String(field.min ?? -Number.MAX_SAFE_INTEGER); input.max = String(field.max ?? Number.MAX_SAFE_INTEGER);}
        if (field.kind === 'decimal' || field.kind === 'range') {input.min = String(field.min ?? 0); input.max = String(field.max ?? 100); input.step = String(field.step ?? (field.kind === 'range' ? 1 : 0.01));}
      } else {
        input.required = !!field.required;
        const current = input.value;
        if (node.tag === 'select' && JSON.stringify(previous.field!.options) !== JSON.stringify(field.options)) {
          input.replaceChildren(new Option('Choose an option', ''), ...(field.options ?? []).map(o => new Option(o.label, o.value)));
          input.value = current;
        }
        if (reset) {
          if (node.tag === 'channel-picker' && field.value && !Array.from(input.options).some(o => o.value === field.value)) input.add(new Option(`Channel ${field.value}`, String(field.value)));
          input.value = String(field.value ?? '');
        }
      }
      input.removeAttribute('style');
      for (const [key, value] of Object.entries(node.styles)) input.style.setProperty(key, renderedEmbedStyle(key, value));
      for (const key of Object.keys(previous.attributes ?? {})) input.removeAttribute(key);
      applyEmbedAttributes(input, node);
      input.disabled = disabled || node.attributes?.['disabled'] !== undefined;
      const read = readers.get(previous)!;
      readers.delete(previous); elements.delete(previous);
      readers.set(node, read); elements.set(node, entry);
    },
    remove(node: BotEmbedNode) {const entry = elements.get(node); if (entry) for (let i = controls.length - 1; i >= 0; i--) if (entry.wrapper === controls[i] || entry.wrapper.contains(controls[i])) controls.splice(i, 1); readers.delete(node); elements.delete(node);},
    values(button: BotEmbedNode, draft = false): BotCommandArguments {
      const values = {...button.arguments};
      for (const [node, read] of readers) {
        const value = read();
        if (!draft && !validBotEmbedValue(node.tag, node.field!, value)) throw new Error(`Check ${node.field!.label}.`);
        if (draft && typeof value === 'number' && !Number.isFinite(value)) continue;
        if (draft && (node.field!.kind === 'text' || node.tag === 'textarea') && value === undefined) {values[node.field!.name] = ''; continue;}
        if (value !== undefined) values[node.field!.name] = value;
      }
      if (new TextEncoder().encode(JSON.stringify(values)).length > BOT_EMBED_POLICY.maxBytes) throw new Error('Field values exceed the embed submission size limit.');
      return values;
    },
    snapshot(): () => void {
      const restore = [...elements.values()].flatMap(({input}) => {
        const inputs = input instanceof HTMLFieldSetElement ? [...input.querySelectorAll('input')] : [input];
        return inputs.map(control => {
          const value = control.value, checked = control instanceof HTMLInputElement ? control.checked : undefined;
          return () => {control.value = value; if (control instanceof HTMLInputElement && checked !== undefined) control.checked = checked;};
        });
      });
      return () => restore.forEach(apply => apply());
    },
    setDisabled(value: boolean) {disabled = value; controls.forEach(control => {control.disabled = value;});
      if (!value) for (const [node, entry] of elements) entry.input.disabled = node.attributes?.['disabled'] !== undefined;
    },
    dispose() {disposed = true; timers.forEach(clearTimeout); timers.clear();},
  };
}
