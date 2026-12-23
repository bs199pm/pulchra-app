// The live panel retains focus and handles all input. Keep a persistent copy in
// the click-through layer so scrolling or typing doesn't rebuild message history.
export function mirrorChannelPanel(source: HTMLElement, doc: Document) {
  const nodes = new WeakMap<Node, Node>();
  const frames = new Map<HTMLVideoElement | HTMLCanvasElement, HTMLCanvasElement>();
  const element = (node: Node) => nodes.get(node) as HTMLElement | undefined;
  const pendingScroll = new Set<Element>();
  const events = new AbortController();
  const options = {capture:true, signal:events.signal};

  function clone(node: Node): Node {
    if (node instanceof HTMLVideoElement || node instanceof HTMLCanvasElement) {
      const canvas = doc.createElement('canvas');
      for (const attr of Array.from(node.attributes)) canvas.setAttribute(attr.name,attr.value);
      if (node instanceof HTMLVideoElement) {
        const style = getComputedStyle(node);
        Object.assign(canvas.style, {position:style.position,width:'100%',height:'100%',
          objectFit:style.objectFit,transform:style.transform});
      }
      frames.set(node,canvas);
      nodes.set(node,canvas);
      return canvas;
    }
    // Never instantiate a second embedded browsing context or media player.
    if (node instanceof HTMLIFrameElement || node instanceof HTMLAudioElement || node instanceof HTMLScriptElement) {
      const placeholder = doc.createComment('embedded content');
      nodes.set(node, placeholder);
      return placeholder;
    }
    const copy = doc.importNode(node,false);
    nodes.set(node,copy);
    if (node instanceof Element && node.matches('.message-container:hover')) {
      (copy as Element).setAttribute('data-mirror-hover','');
    }
    for (const child of Array.from(node.childNodes)) copy.appendChild(clone(child));
    if (node instanceof Element && (node.scrollTop || node.scrollLeft)) pendingScroll.add(node);
    return copy;
  }

  const panel = clone(source) as HTMLElement;
  // The click-through document never receives CSS hover. Mirror row boundaries
  // only, including when the pointer moves between a message and its toolbar.
  const syncHover = (event: Event) => {
    const target = event.target;
    if (target instanceof Element && target.matches('.message-container')) {
      element(target)?.toggleAttribute('data-mirror-hover', event.type === 'pointerenter');
    }
  };
  source.addEventListener('pointerenter',syncHover,options);
  source.addEventListener('pointerleave',syncHover,options);
  Object.assign(panel.style,{position:'absolute',margin:'0',zIndex:'0'});
  panel.style.setProperty('opacity','1','important');
  const observer = new MutationObserver(records => {
    const insertions = new Map<Node, Set<Node>>();
    for (const record of records) {
      const origin = record.target;
      const copy = nodes.get(origin);
      if (!copy) continue;
      if (record.type === 'childList') {
        for (const removed of Array.from(record.removedNodes)) {
          const child = nodes.get(removed);
          if (child?.parentNode === copy) copy.removeChild(child);
        }
        for (const added of Array.from(record.addedNodes)) {
          if (added.parentNode !== origin) continue;
          let pending = insertions.get(origin);
          if (!pending) insertions.set(origin, pending = new Set());
          pending.add(added);
        }
      } else if (record.type === 'characterData') {
        copy.nodeValue = origin.nodeValue;
      } else if (origin instanceof Element && record.attributeName) {
        const key = record.attributeName;
        if (origin === source && key === 'style') continue;
        const value = origin.getAttribute(key);
        if (value === null) (copy as Element).removeAttribute(key);
        else (copy as Element).setAttribute(key,value);
      }
    }
    // Angular can insert a page one row per record. Walk the final sibling
    // order backwards so each new row has its insertion anchor in the copy.
    for (const [origin, pending] of insertions) {
      const copy = nodes.get(origin)!;
      for (let child = origin.lastChild; child && pending.size; child = child.previousSibling) {
        if (!pending.delete(child)) continue;
        const next = child.nextSibling && nodes.get(child.nextSibling);
        copy.insertBefore(nodes.get(child) ?? clone(child), next?.parentNode === copy ? next : null);
      }
    }
  });
  observer.observe(source,{subtree:true,attributes:true,childList:true,characterData:true});
  source.addEventListener('scroll', e => {
    if (e.target instanceof Element) pendingScroll.add(e.target);
  },options);
  const syncInput = (e: Event) => {
    const input = e.target;
    if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement || input instanceof HTMLSelectElement) {
      const copy = nodes.get(input) as typeof input | undefined;
      if (copy) copy.value = input.value;
    }
  };
  source.addEventListener('input',syncInput,options);
  source.addEventListener('change',syncInput,options);
  let selectionChanged = true;
  document.addEventListener('selectionchange',() => selectionChanged = true,options);

  function update() {
    for (const node of pendingScroll) {
      const copy = element(node);
      if (copy) { copy.scrollTop = node.scrollTop; copy.scrollLeft = node.scrollLeft; }
    }
    pendingScroll.clear();
    const active = document.activeElement && element(document.activeElement);
    if (active && doc.activeElement !== active) active.focus({preventScroll:true});
    if (!active && doc.activeElement && panel.contains(doc.activeElement)) (doc.activeElement as HTMLElement).blur();
    if (selectionChanged) {
      selectionChanged = false;
      const selection = document.getSelection();
      const anchor = selection?.anchorNode && nodes.get(selection.anchorNode);
      const focus = selection?.focusNode && nodes.get(selection.focusNode);
      if (selection && anchor?.isConnected && focus?.isConnected) {
        doc.getSelection()?.setBaseAndExtent(anchor,selection.anchorOffset,focus,selection.focusOffset);
      } else doc.getSelection()?.removeAllRanges();
    }
    for (const [media,canvas] of frames) {
      if (!source.contains(media)) { frames.delete(media); continue; }
      if (media instanceof HTMLVideoElement && media.readyState < 2) continue;
      const width = media instanceof HTMLVideoElement ? media.videoWidth : media.width;
      const height = media instanceof HTMLVideoElement ? media.videoHeight : media.height;
      if (!width || !height || !media.clientWidth) continue;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      canvas.getContext('2d')?.drawImage(media,0,0);
    }
  }
  return {panel, update, destroy: () => {observer.disconnect();events.abort();panel.remove();}};
}
