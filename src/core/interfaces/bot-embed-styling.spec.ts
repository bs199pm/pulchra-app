import {validateBotEmbed, type BotEmbedNode} from './bot-embed';
import cases from '../../../contracts/bot-embeds/style-cases.json';
import selectors from '../../../contracts/bot-embeds/selector-cases.json';
import {validBotEmbedStyle} from './bot-embed-style';
import {embedSelector} from './bot-embed-selectors';
import tree from '../../../contracts/bot-embeds/styling.tree.json';
import {createBotEmbedControls} from './bot-embed-controls';
import {createBotEmbedView} from './bot-embed-view';
import {createEmbedPresentation} from './bot-embed-presentation';

const root = (styles: Record<string,string> = {}): BotEmbedNode => ({tag:'div',text:'',command:null,arguments:{},children:[],styles});

describe('authored embed control styling', () => {
  it('renders the native stylesheet fixture with local classes, state and actual checkbox siblings', () => {
    const checked=validateBotEmbed(tree), host=document.createElement('div'), scope=host.attachShadow({mode:'open'});
    document.body.append(host);
    const controls=createBotEmbedControls(document, async()=>({rows:[],next:null}));
    const view=createBotEmbedView(document,controls,()=>undefined), presentation=createEmbedPresentation(host,scope);
    try {
      scope.append(view.update(checked));presentation.update(checked);
      const checkbox=scope.querySelector<HTMLInputElement>('.switch')!;
      expect(checkbox.nextElementSibling?.className).toBe('thumb');
      checkbox.checked=true;
      expect(scope.querySelector('.switch:checked + .thumb')).not.toBeNull();
      expect(scope.querySelector('[data-state=open]')?.id).toBe('embed-save');
      expect(scope.querySelector('style')?.textContent).toContain('@keyframes enter');
      expect(scope.querySelector('style')?.textContent).not.toContain('outline:2px solid #fff !important');
    } finally {presentation.dispose();view.dispose();controls.dispose();host.remove();}
  });
  it('accepts an inline control with a pill radius and fractional sizing', () => {
    const tree: BotEmbedNode = {tag: 'div', text: '', command: null, arguments: {}, children: [],
      styles: {display: 'inline-flex', height: '18.4px', 'border-radius': '9999px', padding: '0 4px'}};
    expect(() => validateBotEmbed(tree)).not.toThrow();
  });
  it('matches the shared property and selector grammar corpus', () => {
    for (const [name,value,valid] of cases) expect(validBotEmbedStyle(String(name),String(value)), `${name}:${value}`).toBe(valid);
    for (const [selector,valid] of selectors) expect(!!embedSelector(String(selector)), String(selector)).toBe(valid);
  });
  it('validates expanded variables, fallbacks, inheritance, cycles and calculations', () => {
    const tree=root({'--size':'18.4px','--color':'oklch(.7 .2 120)'});
    tree.children=[root({height:'var(--size)',color:'var(--missing, var(--color))',padding:'calc(2px * 2)'})];
    expect(() => validateBotEmbed(tree)).not.toThrow();
    expect(() => validateBotEmbed(root({'--inset':'', 'box-shadow':'var(--inset) 0 0 0 2px #fff'}))).not.toThrow();
    expect(() => validateBotEmbed(root({'box-shadow':'var(--inset,) 0 0 0 2px #fff'}))).not.toThrow();
    const rejected: Record<string,string>[] = [
      {'--x':'url(https://example.com)',background:'var(--x)'},
      {'--x':'inherit',background:'var(--x)'},
      {'--x':'-1px',padding:'var(--x)'},
      {'--x':'500px',width:'calc(var(--x) * 2)'},
      {'--x':'var(--y)','--y':'var(--x)',width:'var(--x)'},
      {width:'var(--host-token)'},
    ];
    for (const styles of rejected) expect(() => validateBotEmbed(root(styles))).toThrow();
    tree.presentation={rules:[{selector:':hover',styles:{'--size':'url(x)'}}],keyframes:{}};
    expect(() => validateBotEmbed(tree)).toThrow();
  });
  it('accepts local filter variables and motion but rejects resource references in every style context', () => {
    const tree=root({'--glass':'blur(4px) saturate(150%)',filter:'var(--glass)',transition:'filter 150ms'});
    tree.presentation={rules:[{selector:':hover',styles:{'backdrop-filter':'var(--glass)'}}],keyframes:{
      soften:[{offset:0,styles:{filter:'blur(0)'}},{offset:100,styles:{filter:'blur(4px)'}}],
    }};
    tree.styles['animation']='soften 200ms ease-out';
    expect(() => validateBotEmbed(tree)).not.toThrow();
    for (const resource of ['url(https://example.com/f.svg#x)','url(#local)','url(data:image/svg+xml,x)','url(file:///C:/x.svg#f)']) {
      const inline=structuredClone(tree);inline.styles['--glass']=resource;
      expect(() => validateBotEmbed(inline)).toThrow();
      const rule=structuredClone(tree);rule.presentation!.rules[0].styles['backdrop-filter']=resource;
      expect(() => validateBotEmbed(rule)).toThrow();
      const frame=structuredClone(tree);frame.presentation!.keyframes['soften'][1].styles['filter']=resource;
      expect(() => validateBotEmbed(frame)).toThrow();
    }
    const repeated=structuredClone(tree);repeated.styles['animation']='soften 1s infinite';
    expect(() => validateBotEmbed(repeated)).toThrow();
  });
  it('requires local keyframes and accepts 100/150/200ms finite effects', () => {
    const tree=root();
    tree.presentation={rules:[],keyframes:{enter:[{offset:0,styles:{opacity:'0',transform:'scale(.95)'}},{offset:100,styles:{opacity:'1',transform:'scale(1)'}}]}};
    for (const duration of [100,150,200]) {
      tree.styles={animation:`enter ${duration}ms ease-out both`,transition:`all ${duration}ms ease`};
      expect(() => validateBotEmbed(tree)).not.toThrow();
    }
    for (const animation of ['outside 150ms','enter 1ms','enter 150ms infinite']) {
      tree.styles={animation};expect(() => validateBotEmbed(tree)).toThrow();
    }
  });
});
