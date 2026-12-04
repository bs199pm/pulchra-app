import {validateBotEmbed, type BotEmbedNode} from './bot-embed';
import {applyScriptResult} from './bot-embed-script';
import {createBotEmbedControls} from './bot-embed-controls';
import {createBotEmbedView} from './bot-embed-view';

const node = (tag: string, extra: Partial<BotEmbedNode> = {}): BotEmbedNode =>
  ({tag, text: '', styles: {}, command: null, arguments: {}, children: [], ...extra});
const tree = () => node('div', {revision: 'ab'.repeat(32), script_authorized: true,
  script: {version: 1, source: 'e => ({patches:[]})', events: {go: ['click'], amount: ['input']}},
  children: [node('p', {id: 'out', children: [node('text', {text: 'Ready'})]}),
    node('input', {id: 'amount', field: {kind: 'number', name: 'amount', label: 'Amount', value: 1, min: 0, max: 10}}),
    node('button', {id: 'go', children: [node('text', {text: 'Go'})]})]});

describe('Script proposals cross the existing embed boundary', () => {
  it('validates optimistic changes separately and requires an accompanying submission', () => {
    const initial = validateBotEmbed(tree());
    const result = applyScriptResult(initial, JSON.stringify({patches: [], submit: true, optimistic: [{id: 'out', text: 'Saving'}]}));
    expect(result.tree.children[0].children[0].text).toBe('Ready');
    expect(result.optimistic?.children[0].children[0].text).toBe('Saving');
    expect(() => applyScriptResult(initial, '{"patches":[],"optimistic":[]}')).toThrow();
    expect(() => applyScriptResult(initial, '{"patches":[],"submit":true,"optimistic":[{"id":"go","action":{"id":"admin"}}]}')).toThrow();
  });
  it.each(['input', 'textarea'])('clears optional and required %s drafts without submitting or relaxing validation', tag => {
    const controls = createBotEmbedControls(document, async () => ({rows: [], next: null}));
    const dispatch = vi.fn(), view = createBotEmbedView(document, controls, dispatch);
    let current = validateBotEmbed({...tree(), children: [
      node(tag, {id: 'optional', field: {name: 'optional', label: 'Optional', ...(tag === 'input' ? {kind: 'text' as const} : {}), value: 'Initial'}}),
      node(tag, {id: 'required', field: {name: 'required', label: 'Required', ...(tag === 'input' ? {kind: 'text' as const} : {}), required: true, value: 'Initial'}}),
      node('input', {id: 'other', field: {name: 'other', label: 'Other', kind: 'text'}}),
    ], script: {...tree().script!, events: {}}});
    const root = view.update(current) as HTMLElement;
    const optional = root.querySelector<HTMLInputElement>('#embed-optional')!;
    const required = root.querySelector<HTMLInputElement>('#embed-required')!;
    const other = root.querySelector<HTMLInputElement>('#embed-other')!;
    other.value = 'Keep editing';
    for (let i = 0; i < 2; i++) {
      optional.value = 'Optional draft'; required.value = 'Required draft';
      const result = applyScriptResult(current, JSON.stringify({patches: [
        {id: 'optional', value: ''}, {id: 'required', value: ''},
      ]}));
      expect(result.submit).toBe(false);
      current = result.tree; view.update(current);
      expect(optional.value).toBe(''); expect(required.value).toBe('');
      expect(other.value).toBe('Keep editing');
      expect(controls.values(current, true)).toMatchObject({optional: '', required: ''});
      expect(() => controls.values(current)).toThrow('Check Required.');
      required.value = 'Ready';
      expect(controls.values(current)).toEqual({required: 'Ready', other: 'Keep editing'});
      expect(dispatch).not.toHaveBeenCalled();
    }
    expect(() => applyScriptResult(current, '{"patches":[{"id":"required","value":"\\u0000"}]}')).toThrow();
    view.dispose(); controls.dispose();
  });
  it('reconstructs scripted DOM on signed replacement while retaining it for local patches', () => {
    const controls = createBotEmbedControls(document, async () => ({rows: [], next: null}));
    const view = createBotEmbedView(document, controls, () => {}), parent = document.createElement('div');
    const initial = validateBotEmbed({...tree(), id: 'card', attributes: {inert: 'inert'}});
    const original = view.update(initial); parent.append(original);
    const unlocked = applyScriptResult(initial, '{"patches":[{"id":"card","inert":false}]}').tree;
    expect(view.update(unlocked)).toBe(original);
    const replacement = view.update({...initial, revision: 'cd'.repeat(32)});
    expect(replacement).not.toBe(original); expect(parent.firstChild).toBe(replacement);
    expect((replacement as Element).hasAttribute('inert')).toBe(true);
    view.dispose(); controls.dispose();
  });
  it('renders initially inert and validates an animation wait before unlocking locally', () => {
    const source = {...tree(), id: 'card', attributes: {inert: 'inert'}};
    const initial = validateBotEmbed(source);
    const controls = createBotEmbedControls(document, async () => ({rows: [], next: null}));
    const dispatch = vi.fn(), view = createBotEmbedView(document, controls, dispatch);
    const root = view.update(initial) as HTMLElement;
    expect(root.hasAttribute('inert')).toBe(true);
    root.querySelector<HTMLButtonElement>('button')!.click();
    expect(dispatch).not.toHaveBeenCalled();
    const waiting = applyScriptResult(initial, JSON.stringify({patches: [], waitAnimations: [{id: 'out', request: 'intro'}]}));
    const unlocked = applyScriptResult(waiting.tree, JSON.stringify({patches: [{id: 'card', inert: false}]}));
    view.update(unlocked.tree);
    expect(root.hasAttribute('inert')).toBe(false);
    root.querySelector<HTMLButtonElement>('button')!.click();
    expect(dispatch).toHaveBeenCalledOnce();
    view.dispose(); controls.dispose();
  });
  it('applies repeated explicit same-default resets while preserving unrelated drafts', () => {
    const controls = createBotEmbedControls(document, async () => ({rows: [], next: null}));
    const view = createBotEmbedView(document, controls, () => {});
    let current = validateBotEmbed(tree());
    current.children.push(node('input', {id: 'draft', field: {kind: 'text', name: 'draft', label: 'Draft'}}));
    const root = view.update(current) as HTMLElement;
    const amount = root.querySelector<HTMLInputElement>('#embed-amount')!;
    const draft = root.querySelector<HTMLInputElement>('#embed-draft')!;
    draft.value = 'Keep editing';
    for (let i = 0; i < 3; i++) {
      amount.value = '9';
      current = applyScriptResult(current, '{"patches":[{"id":"amount","value":1}]}').tree;
      view.update(current);
      expect(amount.value).toBe('1');
      expect(draft.value).toBe('Keep editing');
    }
    view.dispose(); controls.dispose();
  });
  it('accepts local buttons and bounded text, field, class and style changes', () => {
    const original = validateBotEmbed(tree());
    const result = applyScriptResult(original, JSON.stringify({patches: [
      {id: 'out', text: '<script>not markup</script>', styles: {color: '#123'}, class: 'selected'},
      {id: 'amount', value: 4}]}));
    expect(result.tree.children[0].children[0].text).toBe('<script>not markup</script>');
    expect(result.tree.children[1].field?.value).toBe(4);
    expect(result.tree.script_authorized).toBe(true);
    expect(original.children[1].field?.value).toBe(1);
  });
  it('never converts authored source into a native execution grant', () => {
    const source = tree(); delete source.script_authorized;
    expect(validateBotEmbed(source).script_authorized).toBe(false);
    expect(() => validateBotEmbed({...tree(), children: [node('div', {script_authorized: true})]})).toThrow();
    for (const event of ['focus', 'blur']) {
      const value = tree(); value.children[1].events = {[event]: {id: 'automatic', required_permissions: '0'}};
      expect(() => validateBotEmbed(value)).toThrow();
    }
  });
  it('rejects authority changes, URLs, structural replacement and invalid values atomically', () => {
    const original = validateBotEmbed(tree());
    for (const patch of [
      {id: 'go', command: 'admin'}, {id: 'go', action: {id: 'admin'}}, {id: 'go', events: {}},
      {id: 'out', script_authorized: true}, {id: 'out', children: []}, {id: 'out', html: '<iframe>'},
      {id: 'out', styles: {background: 'url(https://example.invalid/leak)'}},
      {id: 'out', styles: {position: 'fixed', width: '999999px'}}, {id: 'amount', value: 11},
      {id: 'amount', text: 'replace form'}, {id: 'unknown', text: 'x'},
      {id: 'out', inert: 'false'}, {id: 'amount', inert: true},
    ]) expect(() => applyScriptResult(original, JSON.stringify({patches: [patch]}))).toThrow();
    expect(() => applyScriptResult(original, JSON.stringify({patches: [{id: 'out', text: 'first'}, {id: 'go', command: 'admin'}]}))).toThrow();
    expect(original.children[0].children[0].text).toBe('Ready');
  });
  it('rejects prototype keys, extra fields, excessive output and bindings', () => {
    for (const json of ['{"patches":[],"__proto__":{}}', '{"patches":[],"fetch":"https://example.invalid"}',
      '{"patches":[],"waitAnimations":[{"id":"missing","request":"intro"}]}',
      '{"patches":[],"waitAnimations":[{"id":"out","request":"intro","subtree":true}]}',
      JSON.stringify({patches: Array.from({length: 33}, () => ({id: 'out', text: 'x'}))}),
      JSON.stringify({patches: [{id: 'out', text: 'x'.repeat(8192)}]})]) {
      expect(() => applyScriptResult(tree(), json)).toThrow();
    }
    for (const events of [{missing: ['click']}, {out: ['input']}, {go: ['click', 'click']}, {go: ['mouseover']}]) {
      expect(() => validateBotEmbed({...tree(), script: {...tree().script!, events}})).toThrow();
    }
  });
});
