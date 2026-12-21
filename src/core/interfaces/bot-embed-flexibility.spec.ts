import tree from '../../../contracts/bot-embeds/flexibility.tree.json';
import motionTree from '../../../contracts/bot-embeds/motion.tree.json';
import styleCases from '../../../contracts/bot-embeds/style-cases.json';
import {validateBotEmbed, validBotEmbedValue, type BotEmbedNode} from './bot-embed';
import {createBotEmbedControls} from './bot-embed-controls';
import {createBotEmbedView} from './bot-embed-view';
import {validBotEmbedStyle} from './bot-embed-style';
import {createEmbedImages} from './bot-embed-images';

describe('Embed flexibility production tree', () => {
  it('accepts internal community asset references without treating them as uploaded attachments', () => {
    const sources = [
      {kind:'channel_icon', channel_id:'12'.repeat(32)},
      {kind:'member_avatar', member_id:'34'.repeat(32)},
      {kind:'community_icon'}, {kind:'community_banner'},
      {kind:'emoji', emoji_id:'ce_'+'ab'.repeat(14)},
    ];
    const check=(image:unknown)=>validateBotEmbed({tag:'div',text:'',styles:{},command:null,arguments:{},children:[image]});
    for (const asset of sources) {
      const root = {tag:'img',text:'',styles:{},command:null,arguments:{},children:[],image:{asset,alt:'Community asset'}};
      expect(() => check(root)).not.toThrow();
      for (const invalid of [{...asset,url:'https://invalid.example/a.png'}, {kind:'url',url:'file:///C:/secret'},
        {kind:'member_avatar',member_id:'0'.repeat(64)}, {kind:'emoji',emoji_id:'../private'}]) {
        expect(() => check({...root,image:{asset:invalid,alt:'Invalid'}})).toThrow();
      }
      expect(() => check({...root,image:{asset,attachment_id:'56'.repeat(32),alt:'Ambiguous'}})).toThrow();
    }
  });
  it('reloads changed internal assets and removes them when access is revoked', async () => {
    vi.useFakeTimers();
    const OriginalURL=URL,create=vi.fn().mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:second'),revoke=vi.fn();
    vi.stubGlobal('URL',class extends OriginalURL {static override createObjectURL=create;static override revokeObjectURL=revoke;});
    vi.stubGlobal('IntersectionObserver',undefined);
    const node:BotEmbedNode={tag:'img',text:'',styles:{},command:null,arguments:{},children:[],image:{asset:{kind:'community_icon'},alt:'Community'}};
    const image=document.createElement('img'),attachments=vi.fn();
    const assets={load:vi.fn().mockResolvedValueOnce({bytes:new Uint8Array([1]),revision:'first'})
      .mockResolvedValueOnce({bytes:new Uint8Array([2]),revision:'second'}).mockRejectedValue(new Error('Access denied')),
      allowed:vi.fn().mockResolvedValue(false)};
    const presentation=createEmbedImages(attachments,attachments,assets);
    try {
      presentation.update(node,()=>image);await vi.advanceTimersByTimeAsync(0);
      expect(image.src).toBe('blob:first');
      await vi.advanceTimersByTimeAsync(5000);expect(image.hasAttribute('src')).toBe(false);
      expect(assets.allowed).toHaveBeenLastCalledWith({kind:'community_icon'},'first');
      await vi.advanceTimersByTimeAsync(2000);expect(image.src).toBe('blob:second');
      await vi.advanceTimersByTimeAsync(7000);expect(image.hasAttribute('src')).toBe(false);
      expect(revoke.mock.calls).toEqual([['blob:first'],['blob:second']]);
      expect(attachments).not.toHaveBeenCalled();
    } finally {presentation.dispose();vi.useRealTimers();vi.unstubAllGlobals();}
  });
  it('accepts managed image references and rejects URLs and missing alternatives', () => {
    const image: BotEmbedNode = {tag:'img', text:'', styles:{}, command:null, arguments:{}, children:[], image:{attachment_id:'12'.repeat(32),alt:'Landscape'}};
    const root: BotEmbedNode = {tag:'div',text:'',styles:{},command:null,arguments:{},children:[image]};
    expect(() => validateBotEmbed(root)).not.toThrow();
    for (const id of ['https://example.com/a.png', 'data:image/png;base64,AA==', '0'.repeat(64)]) {
      expect(() => validateBotEmbed({...root,children:[{...image,image:{attachment_id:id,alt:'Landscape'}}]})).toThrow();
    }
    expect(() => validateBotEmbed({...root,children:Array.from({length:8},()=>image)})).not.toThrow();
    expect(() => validateBotEmbed({...root,children:Array.from({length:1000},()=>image)})).toThrow('Embed exceeds its size limit.');
    expect(() => validateBotEmbed({...root,children:[{...image,image:{attachment_id:'12'.repeat(32),alt:''}}]})).toThrow();
  });
  it('renders and loads all eight managed images through the production view', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const create = vi.fn(() => 'blob:managed-image'), revoke = vi.fn();
    vi.stubGlobal('URL', {createObjectURL: create, revokeObjectURL: revoke});
    const load = vi.fn().mockResolvedValue(new Uint8Array([1, 2]));
    const controls = createBotEmbedControls(document, async () => ({rows: [], next: null}));
    const view = createBotEmbedView(document, controls, () => {});
    const images = createEmbedImages(load, async () => true);
    try {
      const tree = validateBotEmbed({tag:'div', text:'', styles:{}, command:null, arguments:{},
        children:Array.from({length:8}, (_, i) => ({tag:'img', id:`image${i}`, text:'', styles:i === 0 ? {height:'32px'} : {}, command:null, arguments:{}, children:[],
          image:{attachment_id:(i + 1).toString(16).padStart(64, '0'), alt:`Image ${i + 1}`}}))});
      const root = view.update(tree) as HTMLElement;
      images.update(tree, n => view.element(n));
      await Promise.resolve(); await Promise.resolve();
      expect(root.querySelectorAll('img')).toHaveLength(8);
      expect(root.querySelector('img')!.hasAttribute('data-embed-image-frame')).toBe(false);
      expect(root.querySelectorAll('img[data-embed-image-frame]')).toHaveLength(7);
      expect(load).toHaveBeenCalledTimes(8);
      expect([...root.querySelectorAll('img')].map(image => image.dataset['embedImageState'])).toEqual(Array(8).fill('loaded'));
      images.dispose();
      expect(revoke).toHaveBeenCalledTimes(8);
    } finally {images.dispose(); view.dispose(); controls.dispose(); vi.unstubAllGlobals();}
  });
  it('revokes image URLs on lost access and ignores decoding results after disposal', async () => {
    vi.useFakeTimers();
    const OriginalURL = URL, create = vi.fn(() => 'blob:owned-image'), revoke = vi.fn();
    vi.stubGlobal('URL', class extends OriginalURL {static override createObjectURL=create; static override revokeObjectURL=revoke;});
    vi.stubGlobal('IntersectionObserver', undefined);
    const image = document.createElement('img');
    const root: BotEmbedNode = {tag:'img',text:'',styles:{},command:null,arguments:{},children:[],image:{attachment_id:'12'.repeat(32),alt:'Landscape'}};
    const allowed=vi.fn().mockResolvedValue(false);
    let finish!: (value: Uint8Array) => void;
    const loader=vi.fn().mockResolvedValueOnce(new Uint8Array([1,2])).mockImplementationOnce(()=>new Promise<Uint8Array>(resolve=>{finish=resolve;}));
    const presentation=createEmbedImages(loader,allowed);
    try {
      presentation.update(root,()=>image); await Promise.resolve(); await Promise.resolve();
      expect(image.src).toBe('blob:owned-image'); expect(image.alt).toBe('Landscape');
      await vi.advanceTimersByTimeAsync(5000);
      expect(revoke).toHaveBeenCalledWith('blob:owned-image'); expect(image.hasAttribute('src')).toBe(false);
      await vi.advanceTimersByTimeAsync(2000);
      presentation.dispose(); finish(new Uint8Array([3])); await Promise.resolve();
      expect(create).toHaveBeenCalledTimes(1); expect(image.hasAttribute('src')).toBe(false);
    } finally {presentation.dispose(); vi.useRealTimers(); vi.unstubAllGlobals();}
  });
  it('agrees with the shared native CSS corpus', () => {
    for (const [property, value, valid] of styleCases) expect(validBotEmbedStyle(String(property), String(value)), `${property}:${value}`).toBe(valid);
  });
  it('validates scoped motion and rejects selector escapes, flashing and forbidden animated properties', () => {
    expect(() => validateBotEmbed(motionTree)).not.toThrow();
    const mutations = [
      (v: BotEmbedNode) => {v.presentation!.rules[0].selector = ':host';},
      (v: BotEmbedNode) => {v.presentation!.keyframes['spin'][0].styles = {position: 'fixed'};},
      (v: BotEmbedNode) => {v.presentation!.keyframes['spin'][1].offset = 101;},
      (v: BotEmbedNode) => {v.children[0].motion!.animation!.duration_ms = 1;},
      (v: BotEmbedNode) => {v.children[1].motion!.animation!.iterations = 'infinite';},
      (v: BotEmbedNode) => {v.children[0].motion!.animation!.duration_ms = 999;},
      (v: BotEmbedNode) => {v.presentation!.keyframes['spin'].splice(1, 0, {offset: 1, styles: {transform: 'rotate(180deg)'}});},
      (v: BotEmbedNode) => {v.presentation!.keyframes['enter'].splice(1, 0, {offset: 50, styles: {opacity: '1'}});},
      (v: BotEmbedNode) => {v.children[2].motion!.transition!.properties = ['width'];},
    ];
    for (const mutate of mutations) {const value = validateBotEmbed(structuredClone(motionTree)); mutate(value); expect(() => validateBotEmbed(value)).toThrow();}
  });
  it('renders typed controls with field styling and retains textarea drafts through unrelated updates', () => {
    const checked = validateBotEmbed(tree), controls = createBotEmbedControls(document, async () => ({rows: [], next: null}));
    const view = createBotEmbedView(document, controls, () => undefined), host = document.createElement('div');
    host.append(view.update(checked));
    expect(host.querySelector<HTMLInputElement>('#embed-title')?.style.fontSize).toBe('17px');
    expect(host.querySelector<HTMLInputElement>('#embed-title')?.placeholder).toBe('Title');
    expect(host.querySelectorAll('input[type=radio]').length).toBe(2);
    const textarea = host.querySelector('textarea')!; textarea.value = 'Keep this draft';
    const amount = host.querySelector<HTMLInputElement>('input[type=number]')!; amount.value = '1.25';
    const values = controls.values({arguments: {}} as BotEmbedNode);
    expect(values['notes']).toBe('Keep this draft'); expect(values['amount']).toBe(1.25);
    expect(values['day']).toBe('2026-09-23'); expect(values['volume']).toBe(25);
    const changed = validateBotEmbed(structuredClone(tree)); changed.children[0].styles = {...changed.children[0].styles, padding: '16px'};
    view.update(validateBotEmbed(changed));
    expect(host.querySelector('textarea')).toBe(textarea); expect(textarea.value).toBe('Keep this draft');
    view.dispose(); controls.dispose();
  });
  it('removes fixed field, option and node caps while enforcing the complete serialized byte budget', () => {
    const n = (tag: string): BotEmbedNode => ({tag, text: '', children: [], styles: {}, command: null, arguments: {}});
    const root = n('div'); root.children = Array.from({length: 300}, () => n('br'));
    expect(() => validateBotEmbed(root)).not.toThrow();
    root.children = Array.from({length: 12}, (_, i) => ({...n('input'), field: {name: `f${i}`, label: `Field ${i}`, kind: 'text' as const}}));
    root.children.push({...n('select'), field: {name: 'choice', label: 'Choice', options: Array.from({length: 30}, (_, i) => ({label: `Option ${i}`, value: String(i)}))}});
    expect(() => validateBotEmbed(root)).not.toThrow();
    root.children.push({...n('text'), text: 'x'.repeat(65536)});
    expect(() => validateBotEmbed(root)).toThrow();
  });
  it('validates entire gradients, effects, numeric ranges and typed submissions', () => {
    for (const value of ['linear-gradient(90deg, #abc 0%, #fff 100%)']) expect(validBotEmbedStyle('background-image', value)).toBe(true);
    for (const value of ['url(https://example.com)', 'linear-gradient(90deg, #abc, #fff)', 'linear-gradient(90deg, #abc 80%, #fff 20%)', 'linear-gradient(90deg, #abc 0%, url(x) 100%)', 'linear-gradient(90deg, #abc 0%, #fff 100%);color:#fff']) expect(validBotEmbedStyle('background-image', value)).toBe(false);
    expect(validBotEmbedStyle('position', 'fixed')).toBe(false);
    expect(validBotEmbedStyle('box-shadow', '0px 0px 200px 0px #fff')).toBe(false);
    expect(validBotEmbedStyle('transform', 'translateX(641px)')).toBe(false);
    const field = {name: 'n', label: 'Number', kind: 'decimal' as const, min: 0, max: 10, step: 0.25};
    expect(validBotEmbedValue('input', field, 1.25)).toBe(true);
    for (const value of [1.3, 11, '1.25', Infinity]) expect(validBotEmbedValue('input', field, value)).toBe(false);
    for (const date of ['2026-02-29', '0000-01-01', '2026-9-23']) expect(validBotEmbedValue('input', {...field, kind: 'date'}, date)).toBe(false);
  });
});
