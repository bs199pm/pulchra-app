import type {DesktopWindow} from '../interfaces/desktop';
import {reportError} from './report-error';

/** Keep the layout slot in the app and move its live content into a protected child. */
export function protectRegion(slot: HTMLElement, bridge: DesktopWindow['captureRegion'], fittedSurface?: HTMLElement) {
  const element = fittedSurface ?? slot.firstElementChild;
  if (!(element instanceof HTMLElement)) throw new Error('A capture region requires a content wrapper');
  const surface = element;
  const nextSibling = surface.nextSibling;
  const originalHeight = slot.style.height;
  const visibility = surface.style.visibility;
  let name: string | null = null;
  let child: Window | null = null;
  let styles: MutationObserver | undefined;
  let disposed = false;
  let frame = 0;

  function closeChild() {
    if (name) void bridge?.close(name).catch(error => reportError(error, 'close capture region'));
    name = null;
    child = null;
  }

  function restore() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    styles?.disconnect();
    if (surface.parentElement !== slot) slot.insertBefore(surface, nextSibling?.parentNode === slot ? nextSibling : null);
    slot.style.height = originalHeight;
    surface.style.visibility = visibility;
    closeChild();
  }

  async function open() {
    if (!bridge) return false;
    surface.style.visibility = 'hidden';
    try {
      name = await bridge.create();
      if (disposed) { closeChild(); return false; }
      if (!name) { restore(); return false; }
      child = window.open('about:blank', name);
      if (!child || !await bridge.bounds(name, null) || disposed) { restore(); return false; }
      const doc = child.document;
      styles = inheritCaptureStyles(doc, slot);
      Object.assign(doc.documentElement.style, {background:'transparent',overflow:'hidden'});
      Object.assign(doc.body.style, {margin:'0',padding:'0',background:'transparent',overflow:'hidden',width:'max-content',height:'auto'});
      if (fittedSurface) {
        doc.documentElement.style.height = '100%';
        Object.assign(doc.body.style, {width:'100%', height:'100%', borderRadius:getComputedStyle(slot).borderRadius});
      }
      doc.addEventListener('contextmenu', event => event.preventDefault());
      doc.body.append(surface);
      surface.style.visibility = visibility;
      const id = name;
      let last = '';
      const update = () => {
        if (disposed || !child || !bridge) return;
        if (child.closed) { restore(); return; }
        const width = slot.clientWidth;
        const limit = width + 'px';
        if (doc.body.style.maxWidth !== limit) {
          doc.body.style.maxWidth = limit;
          doc.body.style.setProperty('--capture-width', limit);
        }
        const viewport = window.innerHeight + 'px';
        if (doc.body.style.getPropertyValue('--capture-viewport') !== viewport) {
          doc.body.style.setProperty('--capture-viewport', viewport);
        }
        // The standard gallery already reserves its own aspect ratio. Follow
        // its animated panel bounds without feeding the child size back into layout.
        const rect = slot.getBoundingClientRect();
        const content = fittedSurface ? rect : surface.getBoundingClientRect();
        const height = Math.ceil(content.height) + 'px';
        if (!fittedSurface && slot.style.height !== height) slot.style.height = height;
        const x = Math.round(rect.left + (fittedSurface ? 0 : (width - content.width) / 2));
        const y = Math.round(rect.top);
        const w = Math.ceil(content.width), h = Math.ceil(content.height);
        const visible = w && h && width && slot.checkVisibility({visibilityProperty:true,opacityProperty:true})
          && slot.contains(document.elementFromPoint(x + w / 2, y + h / 2));
        const key = visible ? [x,y,w,h,devicePixelRatio].join() : 'hidden';
        if (key !== last) {
          last = key;
          void bridge.bounds(id, visible ? {x,y,width:w,height:h} : null)
            .then(ok => { if (!ok) restore(); })
            .catch(error => { restore(); reportError(error, 'position capture region'); });
        }
        frame = requestAnimationFrame(update);
      };
      update();
      return true;
    } catch (error) {
      restore();
      reportError(error, 'open capture region');
      return false;
    }
  }
  return {ready: open(), release: restore};
}

export function inheritCaptureStyles(doc: Document, slot: HTMLElement) {
  // Angular can mount components (such as video controls) after the
  // protected window opens. Their styles are added to the main document.
  const selector = 'style,link[rel="stylesheet"]';
  const copies = new WeakMap<Node, Element>();
  const copyStyle = (sheet: Node) => {
    if (!(sheet instanceof Element) || !sheet.matches(selector)) return;
    const copy = sheet.cloneNode(true) as Element;
    copies.set(sheet, copy);
    doc.head.append(copy);
  };
  document.querySelectorAll(selector).forEach(copyStyle);
  const styles = new MutationObserver(records => {
    for (const record of records) {
      record.removedNodes.forEach(sheet => copies.get(sheet)?.remove());
      record.addedNodes.forEach(copyStyle);
    }
  });
  styles.observe(document.head, {childList:true});
  const inherited = getComputedStyle(slot);
  doc.documentElement.className = document.documentElement.className;
  doc.documentElement.style.fontSize = getComputedStyle(document.documentElement).fontSize;
  for (const key of Array.from(inherited)) {
    if (key.startsWith('--')) doc.body.style.setProperty(key, inherited.getPropertyValue(key));
  }
  doc.body.style.font = inherited.font;
  doc.body.style.color = inherited.color;
  return styles;
}
