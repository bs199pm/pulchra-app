import {renderedEmbedStyle} from './bot-embed-css-motion';
import type {BotEmbedNode} from './bot-embed';
import type {createBotEmbedControls} from './bot-embed-controls';
import {applyEmbedAttributes} from './bot-embed-controls';
import {drawEmbedCanvas} from './bot-embed-canvas';
import {createEmbedElement} from './bot-embed-svg';
import {createCanvasPointerInput,type EmbedCanvasPointer} from './bot-embed-canvas-pointer';
import {continuesCanvasScript} from './bot-embed-script';
import {embedMemberAvatar} from './bot-embed-assets';

interface Slot {node: BotEmbedNode; dom: Node; placeholder: Comment; visible: boolean; children: Slot[]; target?: HTMLElement | SVGElement; syncing: boolean; pointer?: ReturnType<typeof createCanvasPointerInput>; content?: {update(node: BotEmbedNode): void; dispose(): void}}

/** Retain keyed elements: unrelated updates never remove a focused control. */
export function createBotEmbedView(document: Document, controls: ReturnType<typeof createBotEmbedControls>,
  dispatch: (node: BotEmbedNode, event: string, trusted?: boolean, pointer?: EmbedCanvasPointer) => void, visible: (node: BotEmbedNode) => boolean = () => true,
  content?: (host: HTMLElement, node: BotEmbedNode) => {update(node: BotEmbedNode): void; dispose(): void}) {
  let root: Slot | undefined;
  let script: BotEmbedNode['script'];
  let restoring = false;
  const mounted = (slot: Slot): Node => slot.visible ? slot.dom : slot.placeholder;
  const find = (slot: Slot, node: BotEmbedNode): Slot | undefined => slot.node === node ? slot : slot.children.map(child => find(child, node)).find(Boolean);
  // Only local picker toggles can be dismissed this way. Outside input must
  // never invoke a command or a server-side event belonging to the card.
  const dismissPickers = (event: Event) => {
    if (!root || !event.isTrusted || event instanceof KeyboardEvent && event.key !== 'Escape') return;
    const slots: Slot[] = [];
    const collect = (slot: Slot) => {slots.push(slot); slot.children.forEach(collect);};
    collect(root);
    for (const slot of slots) {
      const node = slot.node;
      if (!slot.visible || node.attributes?.['data-control'] !== 'channel-select' || node.action || node.command
        || Object.keys(node.events ?? {}).length || !node.id || !script?.events[node.id]?.includes('click')) continue;
      const popup = slots.find(candidate => candidate.node.id === node.attributes?.['aria-controls'])?.target;
      if (!popup || popup.getClientRects().length === 0 || slot.target?.closest('[inert]')) continue;
      const path = event.composedPath();
      if (!(event instanceof KeyboardEvent) && (path.includes(popup) || !!slot.target && path.includes(slot.target))) continue;
      dispatch(node, 'click', true);
      if (event instanceof KeyboardEvent) {event.preventDefault(); (slot.target as HTMLElement)?.focus();}
    }
  };
  document.addEventListener('pointerdown', dismissPickers, true);
  document.addEventListener('keydown', dismissPickers, true);
  const dispose = (slot: Slot) => {slot.pointer?.dispose();slot.content?.dispose(); if (slot.node.tag === 'canvas') {const canvas=slot.dom as HTMLCanvasElement;canvas.width=0;canvas.height=0;} if (slot.node.field) controls.remove(slot.node); slot.children.forEach(dispose);};
  const sync = (previous: Slot | undefined, node: BotEmbedNode, parentVisible = true): Slot => {
    if (previous && (previous.node.tag !== node.tag || !!embedMemberAvatar(previous.node) !== !!embedMemberAvatar(node) || previous.node.field?.kind !== node.field?.kind || previous.node.field?.name !== node.field?.name)) {
      dispose(previous); previous = undefined;
    }
    const fresh = !previous;
    const dom = previous?.dom ?? (node.tag === 'text' ? document.createTextNode(node.text) : node.field ? controls.render(node) : embedMemberAvatar(node) && content ? document.createElement('span') : createEmbedElement(document,node.tag));
    const slot: Slot = previous ?? {node, dom, placeholder: document.createComment('embed visibility'), visible: false, children: [], syncing: true};
    slot.syncing = true;
    slot.visible = parentVisible && visible(node);
    if (node.tag === 'text') {if (dom.textContent !== node.text) dom.textContent = node.text; slot.node = node; return slot;}
    const target = node.field ? controls.element(slot.node)! : dom as HTMLElement | SVGElement;
    slot.target = target;
    if (node.field) {if (!fresh) controls.update(slot.node, node);}
    else {
      // Text, picker and signed-message updates must not tear down unchanged
      // glass backgrounds, backdrop filters or running CSS animations.
      if (fresh || Object.keys(slot.node.styles).length !== Object.keys(node.styles).length
        || Object.entries(node.styles).some(([key, value]) => slot.node.styles[key] !== value)) {
        target.removeAttribute('style');
        for (const [key, value] of Object.entries(node.styles)) target.style.setProperty(key, renderedEmbedStyle(key, value));
      }
      for (const key of Object.keys(slot.node.attributes ?? {})) {
        if (key !== 'open' && !Object.hasOwn(node.attributes ?? {}, key)) target.removeAttribute(key);
      }
      applyEmbedAttributes(target, {...node, attributes: Object.fromEntries(Object.entries(node.attributes ?? {}).filter(([k]) => k !== 'open'))});
      if (embedMemberAvatar(node) && content) {
        target.setAttribute('data-embed-avatar', '');
        target.setAttribute('role', 'img');
        target.setAttribute('aria-label', node.image!.alt);
      }
      if (node.tag === 'details' && (fresh || slot.node.attributes?.['open'] !== node.attributes?.['open'] || slot.node.value_revision !== node.value_revision)) {
        (target as HTMLDetailsElement).open = node.attributes?.['open'] === 'open';
      }
      if (node.canvas && (fresh || JSON.stringify(slot.node.canvas) !== JSON.stringify(node.canvas))) drawEmbedCanvas(target as HTMLCanvasElement,node.canvas);
      if ((['formatted-message', 'member-name'].includes(node.tag) || embedMemberAvatar(node)) && content) {
        slot.content ??= content(target as HTMLElement, node);
        slot.content.update(node);
      } else {
      const old = slot.children;
      const used = new Set<Slot>();
      slot.children = node.children.map((child, index) => {
        const candidate = child.id ? old.find(s => s.node.id === child.id)
          : child.field ? old.find(s => !s.node.id && s.node.field?.name === child.field!.name)
          : old[index]?.node.id || old[index]?.node.field ? undefined : old[index];
        if (candidate) used.add(candidate);
        const next = sync(candidate, child, slot.visible), element = mounted(next);
        if (dom.childNodes[index] !== element) dom.insertBefore(element, dom.childNodes[index] ?? null);
        return next;
      });
      for (const child of old) if (!used.has(child)) dispose(child);
      const kept = new Set(slot.children.map(mounted));
      for (const child of Array.from(dom.childNodes)) if (!kept.has(child)) dom.removeChild(child);
      }
    }
    slot.node = node;
    if (node.id) target.dataset['embedId'] = node.id; else delete target.dataset['embedId'];
    if (node.tag === 'button') {
      (target as HTMLButtonElement).type = 'button';
      delete target.dataset['action']; delete target.dataset['command'];
      if (node.action) target.dataset['action'] = node.action.id;
      if (node.command) target.dataset['command'] = node.command;
    }
    if (node.events?.['focus'] || node.events?.['blur'] || node.events?.['click'] || node.id && script?.events[node.id]?.includes('click')) {
      if (!['input', 'textarea', 'radio-group', 'select', 'button', 'summary', 'channel-picker'].includes(node.tag)) target.tabIndex = 0;
    } else target.removeAttribute('tabindex');
    if(node.tag==='canvas') {
      const bound=()=>!!slot.node.id&&(!!Object.keys(slot.node.events??{}).length||!!script?.events[slot.node.id]?.length);
      if(bound())target.style.setProperty('touch-action','none');
      slot.pointer??=createCanvasPointerInput(target as HTMLCanvasElement,
        ()=>bound()&&slot.visible&&!slot.syncing&&!restoring&&!target.closest('[inert]'),
        (event,pointer,trusted)=>dispatch(slot.node,event,trusted,pointer));
    }
    if (fresh) {
      for (const event of ['click', 'focus', 'blur', 'input', 'change']) target.addEventListener(event, e => {
        if (event !== 'click' && e.target !== target && slot.node.tag !== 'radio-group' || !slot.visible || slot.syncing || restoring || target.hasAttribute('disabled') || target.closest('[inert]') || e.target instanceof Element && e.target.closest('[inert]')) return;
        if (slot.node.events?.[event] || event === 'click' && (slot.node.command || slot.node.action)
          || slot.node.id && script?.events[slot.node.id]?.includes(event)) dispatch(slot.node, event, e.isTrusted);
      });
      if (node.tag === 'details') {
        let open = (target as HTMLDetailsElement).open;
        target.addEventListener('toggle', () => {
          const next = (target as HTMLDetailsElement).open;
          if (next === open) return;
          open = next;
          // Programmatic updates are acknowledged below before toggle is delivered.
          if (slot.visible && !slot.syncing && !restoring && !target.closest('[inert]')) dispatch(slot.node, next ? 'expand' : 'collapse');
        });
        target.addEventListener('embed-sync-open', () => {open = (target as HTMLDetailsElement).open;});
      }
    }
    target.dispatchEvent(new Event('embed-sync-open'));
    slot.syncing = false;
    return slot;
  };
  return {update(node: BotEmbedNode) {
      script = node.script;
      const scope = root?.dom.getRootNode() as Document | ShadowRoot | undefined;
      const active = scope?.activeElement as HTMLElement | null | undefined;
      const selection = active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement && ['text', 'search'].includes(active.type)
        ? [active.selectionStart, active.selectionEnd, active.selectionDirection] as const : undefined;
      const value = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active.value : undefined;
      restoring = true;
      const oldMount = root && mounted(root), oldParent = oldMount?.parentNode;
      const replaced = root && (root.node.script || node.script) && root.node.revision !== node.revision
        && !continuesCanvasScript(root.node, node) ? root : undefined;
      if (replaced) {dispose(replaced); root = undefined;}
      root = sync(root, node);
      if (oldParent && oldMount && oldMount !== mounted(root)) oldParent.replaceChild(mounted(root), oldMount);
      (root.dom as HTMLElement).setAttribute('data-embed-root', '');
      // Moving a keyed element can blur it in WebView2. Restore only retained,
      // enabled controls, and suppress synthetic focus/blur callback loops.
      if (active?.isConnected && root.dom.contains(active) && scope?.activeElement !== active && !active.hasAttribute('disabled') && !active.closest('[inert]')) {
        active.focus({preventScroll: true});
        if (selection && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && active.value === value) active.setSelectionRange(selection[0], selection[1], selection[2] ?? undefined);
      }
      restoring = false;
      return mounted(root);
    },
    visible(node: BotEmbedNode): boolean {return !!root && find(root, node)?.visible === true;},
    element(node: BotEmbedNode): HTMLElement | SVGElement | undefined {
      const slot = root && find(root, node);
      return slot?.visible ? slot.target : undefined;
    }, dispose() {
      document.removeEventListener('pointerdown', dismissPickers, true);
      document.removeEventListener('keydown', dismissPickers, true);
      if (root) dispose(root); root = undefined;
    }};
}
