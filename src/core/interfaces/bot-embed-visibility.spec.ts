import {embedVisible, validateEmbedViewer, visibilityBytes, type EmbedViewer} from './bot-embed-visibility';
import {validateBotEmbed, type BotEmbedNode} from './bot-embed';
import {createBotEmbedControls} from './bot-embed-controls';
import {createBotEmbedView} from './bot-embed-view';
import {applyScriptResult} from './bot-embed-script';
import {createEmbedImages} from './bot-embed-images';

const viewer: EmbedViewer = {member_id: 'ab'.repeat(32), role_ids: ['cd'.repeat(32)], permissions: '129'};
const rule = (condition: unknown) => ({version: 1, condition});
const member = {op: 'member', id: viewer.member_id}, role = {op: 'role', id: viewer.role_ids[0]};
const node = (tag: string, extra: Partial<BotEmbedNode> = {}): BotEmbedNode =>
  ({tag, text: '', styles: {}, command: null, arguments: {}, children: [], ...extra});

describe('Native embed visibility', () => {
  it('keeps signed progress visible during permission refresh while identity rules fail closed', () => {
    const state = {version: 1, values: {sync_live: 'roles', roles_32: true}};
    const active = {op: 'state', key: 'sync_live', equals: 'roles'};
    expect(embedVisible(rule(active), null, state)).toBe(true);
    expect(embedVisible(rule({op: 'state', key: 'roles_32', equals: true}), null, state)).toBe(true);
    expect(embedVisible(rule({op: 'all', conditions: [active, role]}), null, state)).toBe(false);
    expect(embedVisible(rule({op: 'any', conditions: [active, role]}), null, state)).toBe(false);
    expect(embedVisible(rule({op: 'not', condition: role}), null, state)).toBe(false);
  });
  it('uses only the native viewer state and fails closed when it is unavailable', () => {
    const selected = {op: 'state', key: 'selected', equals: true};
    expect(embedVisible(rule(selected), viewer, {version: 1, values: {selected: true}})).toBe(true);
    expect(embedVisible(rule(selected), viewer, {version: 0, values: {}})).toBe(false);
    expect(embedVisible(rule({op: 'not', condition: selected}), viewer)).toBe(false);
    expect(embedVisible(rule({op: 'all', conditions: [member, selected]}), viewer, {version: 1, values: {selected: true}})).toBe(true);
    const tree = validateBotEmbed(node('div', {viewer_state: {version: 1, values: {selected: true}}}));
    expect(tree.viewer_state?.values['selected']).toBe(true);
    expect(() => applyScriptResult(tree, '{"patches":[{"id":"card","viewer_state":{"values":{}}}]}')).toThrow();
    expect(() => validateBotEmbed(node('div', {children: [node('div', {viewer_state: tree.viewer_state})]}))).toThrow();
  });
  it('loads all visible avatar placements and ignores late hidden loads', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const create = vi.fn().mockReturnValue('blob:local');
    vi.stubGlobal('URL', {createObjectURL: create, revokeObjectURL: vi.fn()});
    let selected = 0, complete!: (value: {bytes: Uint8Array; revision: string}) => void;
    const load = vi.fn().mockImplementation(() => new Promise(resolve => {complete = resolve;}));
    const controls = createBotEmbedControls(document, async () => ({rows: [], next: null}));
    const view = createBotEmbedView(document, controls, () => {}, n => n.id !== 'hidden' && (selected === -1 || !n.id || n.id === `avatar${selected}`));
    const images = createEmbedImages(async () => null, async () => true, {load, allowed: async () => true});
    try {
      const tree = validateBotEmbed(node('div', {children: Array.from({length: 8}, (_, i) => node('img', {
        id: `avatar${i}`, visibility: rule(member), image: {asset: {kind: 'viewer_avatar'}, alt: 'Your avatar'},
      }))}));
      const root = view.update(tree) as HTMLElement; images.update(tree, n => view.element(n));
      expect(root.querySelectorAll('img')).toHaveLength(1); expect(load).toHaveBeenCalledTimes(1);
      expect(load).toHaveBeenLastCalledWith({kind: 'viewer_avatar'});
      const old = complete; selected = 1; view.update(tree); images.update(tree, n => view.element(n));
      old({bytes: new Uint8Array([1]), revision: 'ab'.repeat(32)}); await Promise.resolve(); await Promise.resolve();
      expect(create).not.toHaveBeenCalled();
      selected = -1; view.update(tree); images.update(tree, n => view.element(n));
      expect(root.querySelectorAll('img')).toHaveLength(8); expect(load).toHaveBeenCalledTimes(9);
    } finally {images.dispose(); view.dispose(); controls.dispose(); vi.unstubAllGlobals();}
  });
  it('evaluates members, roles, complete permission masks and Boolean combinations', () => {
    for (const condition of [member, role, {op: 'permission', bits: '129'},
      {op: 'all', conditions: [member, role, {op: 'not', condition: {op: 'permission', bits: '2'}}]},
      {op: 'any', conditions: [{op: 'member', id: 'ef'.repeat(32)}, role]}])
      expect(embedVisible(rule(condition), viewer)).toBe(true);
    for (const condition of [{op: 'role', id: 'ef'.repeat(32)}, {op: 'permission', bits: '131'},
      {op: 'not', condition: member}, {op: 'all', conditions: [member, {op: 'permission', bits: '2'}]}])
      expect(embedVisible(rule(condition), viewer)).toBe(false);
  });
  it('fails closed for unavailable information and unknown syntax, including nested unknowns', () => {
    for (const condition of [null, {op: 'future'}, {op: 'not', condition: {op: 'future'}},
      {op: 'any', conditions: [member, {op: 'future'}]}, {op: 'all', conditions: []},
      {...member, extra: true}, {op: 'permission', bits: '-1'}, {op: 'permission', bits: String(1n << 128n)}])
      expect(embedVisible(rule(condition), viewer)).toBe(false);
    expect(embedVisible({...rule(member), version: 2}, viewer)).toBe(false);
    expect(embedVisible(rule({op: 'not', condition: member}), null)).toBe(false);
    expect(embedVisible(undefined, null)).toBe(true);
    expect(validateEmbedViewer({...viewer, member_id: 'untrusted'})).toBeNull();
    expect(validateEmbedViewer({...viewer, permissions: '01'})).toBeNull();
    expect(validateEmbedViewer(viewer)).toEqual(viewer);
  });
  it('bounds individual rules, nesting, work and the total card budget', () => {
    for (const value of ['x'.repeat(2049), Array(129).fill(0), [[[[[[[[0]]]]]]]]])
      expect(() => visibilityBytes(value)).toThrow();
    const oversized = node('div', {children: Array.from({length: 5}, () => node('p', {visibility: 'x'.repeat(1900)}))});
    expect(() => validateBotEmbed(oversized)).toThrow();
    expect(() => validateBotEmbed(node('div', {children: [node('text', {visibility: rule(member)})]}))).toThrow();
  });
  it('detaches hidden subtrees, suppresses their events, and restores controls and drafts locally', () => {
    let current: EmbedViewer | null = null;
    const controls = createBotEmbedControls(document, async () => ({rows: [], next: null})), dispatch = vi.fn();
    const view = createBotEmbedView(document, controls, dispatch, n => embedVisible(n.visibility, current));
    const tree = validateBotEmbed(node('div', {revision: 'ab'.repeat(32), children: [node('div', {id: 'limited', visibility: rule(role),
      children: [node('input', {id: 'draft', field: {kind: 'text', name: 'draft', label: 'Private-looking but public'}}),
        node('button', {id: 'go', action: {id: 'go', required_permissions: '0'}, children: [node('text', {text: 'Go'})]})]})]}));
    const host = document.createElement('div'); document.body.append(host); host.append(view.update(tree));
    expect(host.querySelector('#embed-limited')).toBeNull();
    current = viewer; view.update(tree);
    const input = host.querySelector<HTMLInputElement>('input')!, button = host.querySelector<HTMLButtonElement>('button')!;
    input.value = 'Retained draft'; input.focus(); expect(document.activeElement).toBe(input);
    button.click(); expect(dispatch).toHaveBeenCalledOnce();
    current = {...viewer, role_ids: []}; view.update(tree);
    expect(host.querySelector('label,input,button')).toBeNull(); expect(input.isConnected).toBe(false);
    expect(document.activeElement).not.toBe(input); expect(view.element(tree.children[0])).toBeUndefined();
    button.click(); expect(dispatch).toHaveBeenCalledOnce();
    current = viewer; view.update(tree);
    expect(host.querySelector('input')).toBe(input); expect(input.value).toBe('Retained draft');
    expect(view.visible(tree.children[0].children[1])).toBe(true);
    const patched = applyScriptResult(tree, '{"patches":[{"id":"limited","styles":{"display":"block"}}]}').tree;
    current = null; view.update(patched); expect(host.querySelector('#embed-limited')).toBeNull();
    expect(() => applyScriptResult(tree, '{"patches":[{"id":"limited","visibility":null}]}')).toThrow();
    view.dispose(); controls.dispose(); host.remove();
  });
});
