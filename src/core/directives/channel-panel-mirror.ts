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
      return doc.createComment('embedded content');
    }
    const copy = doc.importNode(node,false);
    nodes.set(node,copy);
    for (const child of Array.from(node.childNodes)) copy.appendChild(clone(child));
    if (node instanceof Element && (node.scrollTop || node.scrollLeft)) pendingScroll.add(node);
    return copy;
  }

  const panel = clone(source) as HTMLElement;
  Object.assign(panel.style,{position:'absolute',margin:'0',zIndex:'0'});
  panel.style.setProperty('opacity','1','important');
  const observer = new MutationObserver(records => {
    for (const record of records) {
      const origin = record.target;
      const copy = nodes.get(origin);
      if (!copy) continue;
      if (record.type === 'childList') {
        for (const removed of Array.from(record.removedNodes)) {
          const child = nodes.get(removed);
          if (child?.parentNode === copy) copy.removeChild(child);
        }
        for (const added of Array.from(record.addedNodes).reverse()) {
          if (added.parentNode === origin) {
            const next = added.nextSibling && nodes.get(added.nextSibling);
            copy.insertBefore(nodes.get(added) ?? clone(added), next?.parentNode === copy ? next : null);
          }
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

  // A native child sits above the app even when CDK opens a menu. Leave the
  // menu's rectangle clear so the original popup remains visible and usable.
  let lastClip = '';
  function exposePopups() {
    const panes = document.querySelectorAll('.cdk-overlay-pane');
    let clip = '';
    if (panes.length) {
      const box = source.getBoundingClientRect();
      for (const pane of panes) {
        const rect = pane.getBoundingClientRect();
        const x = Math.max(0,rect.left-box.left), y = Math.max(0,rect.top-box.top);
        const right = Math.min(box.width,rect.right-box.left), bottom = Math.min(box.height,rect.bottom-box.top);
        if (x >= right || y >= bottom) continue;
        if (!clip) clip = `M0 0 H${box.width} V${box.height} H0 Z`;
        clip += ` M${x} ${y} V${bottom} H${right} V${y} Z`;
      }
    }
    if (clip !== lastClip) {
      panel.style.clipPath = clip ? `path(evenodd, "${clip}")` : 'none';
      lastClip = clip;
    }
  }

  function update() {
    exposePopups();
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
