import {computed, Directive, ElementRef, Injectable, effect, inject, input} from '@angular/core';
import {inheritCaptureStyles} from '../services/capture-region';
import {mirrorChannelPanel} from './channel-panel-mirror';
import {DESKTOP_WINDOW} from '../services/desktop-window.service';
import {reportError} from '../services/report-error';

// Keep focus, hit testing, scrolling and Angular components in their original
// document. Only the painted copy goes into the excluded click-through window.
function copyAppearance(source: HTMLElement) {
  const copy = source.cloneNode(true) as HTMLElement;
  const targets = [copy, ...copy.querySelectorAll<HTMLElement>('*')];
  [source, ...source.querySelectorAll('*')].forEach((node, index) => {
    const style = getComputedStyle(node);
    const target = targets[index].style;
    for (const key of Array.from(style)) {
      if (!key.startsWith('--')) target.setProperty(key, style.getPropertyValue(key));
    }
    target.animation = target.transition = 'none';
  });
  Object.assign(copy.style, {position:'absolute', inset:'auto', margin:'0', transform:'none', opacity:'1'});
  return copy;
}

interface Row {
  panel: boolean;
  mirror?: ReturnType<typeof mirrorChannelPanel>;
  copy?: HTMLElement;
  dirty: boolean;
  visible: boolean;
  clips: HTMLElement[];
  position?: string;
  width?: number;
}

// A native child doesn't inherit the sidebar or message viewport's overflow.
function clipParents(element: HTMLElement) {
  const parents: HTMLElement[] = [];
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (getComputedStyle(node).overflowY !== 'visible') parents.push(node);
  }
  return parents;
}

function paintRow(doc: Document, source: HTMLElement, row: Row) {
  if (!row.visible || !source.checkVisibility({visibilityProperty:true})) {
    row.copy?.remove();
    return;
  }
  const box = source.getBoundingClientRect();
  let top = box.top, bottom = box.bottom;
  for (const parent of row.clips) {
    const bounds = parent.getBoundingClientRect();
    top = Math.max(top, bounds.top);
    bottom = Math.min(bottom, bounds.bottom);
  }
  if (top >= bottom || !source.contains(document.elementFromPoint(box.x+box.width/2, (top+bottom)/2))) {
    // Keep the panel mounted behind modal dialogs to retain its scroll offsets.
    if (row.mirror) { row.mirror.panel.style.visibility = 'hidden'; return; }
    row.copy?.remove();
    return;
  }
  if (row.panel) {
    row.mirror ??= mirrorChannelPanel(source,doc);
    row.copy = row.mirror.panel;
    row.copy.style.visibility = 'visible';
  } else if (!row.copy || row.dirty || row.width !== box.width) {
    row.copy?.remove();
    row.copy = copyAppearance(source);
    row.width = box.width;
    row.position = undefined;
    row.dirty = false;
  }
  const position = [box.x,box.y,box.height,top,bottom].join();
  if (position !== row.position) {
    row.position = position;
    Object.assign(row.copy.style,{
      left:box.x+'px',top:box.y+'px',width:box.width+'px',height:box.height+'px',
      clipPath:top === box.top && bottom === box.bottom ? 'none' :
        `inset(${top-box.top}px 0 ${box.bottom-bottom}px 0)`,
    });
  }
  if (!row.copy.isConnected) doc.body.append(row.copy);
  row.mirror?.update();
}

@Injectable({providedIn:'root'})
class ChannelCaptureLayer {
  private readonly bridge = inject(DESKTOP_WINDOW)?.captureRegion;
  private readonly rows = new Map<HTMLElement, Row>();
  private unavailable = false;
  private stop?: () => void;

  add(element: HTMLElement, panel: boolean) {
    const bridge = this.bridge;
    if (!bridge?.createLayer || this.unavailable) return;
    const row: Row = {panel,dirty:true, visible:false, clips:clipParents(element)};
    this.rows.set(element, row);
    const original = element.style.opacity;
    element.style.setProperty('opacity','0','important');
    const invalidate = () => { row.dirty = true; };
    const mutations = new MutationObserver(invalidate);
    if (!panel) mutations.observe(element, {subtree:true, childList:true, attributes:true, characterData:true});
    const intersection = new IntersectionObserver(([entry]) => {
      row.visible = entry.isIntersecting;
    });
    intersection.observe(element);
    element.addEventListener('pointerenter', invalidate);
    element.addEventListener('pointerleave', invalidate);
    if (!this.stop) {
      let disposed = false, frame = 0;
      let styles: MutationObserver | undefined;
      let child:Window|null = null, name:string|null = null;
      const close = () => {
        if (name) void bridge.close(name).catch(error => reportError(error,'close channel layer'));
        name = null;
      };
      this.stop = () => {
        disposed = true;
        cancelAnimationFrame(frame);
        close();
        styles?.disconnect();
        this.unavailable = false;
        this.stop = undefined;
      };
      const recover = () => {
        close();
        if (disposed) return;
        this.unavailable = true;
        for (const source of this.rows.keys()) source.style.removeProperty('opacity');
      };
      const open = async () => {
        name = await bridge.createLayer!();
        if (disposed) return close();
        if (!name || !(child = window.open('about:blank', name))) return recover();
        const doc = child.document;
        doc.documentElement.style.cssText = 'background:transparent;overflow:hidden';
        doc.body.style.cssText = 'margin:0;background:transparent';
        let size = '';
        const paint = () => {
          if (disposed || !child || !name) return;
          if (child.closed) return void recover();
          const next = [innerWidth,innerHeight,devicePixelRatio].join();
          if (size !== next) {
            size = next;
            void bridge.bounds(name,{x:0,y:0,width:innerWidth,height:innerHeight})
              .then(ok => { if (!ok && !disposed) void recover(); }, recover);
          }
          try {
            for (const [source, item] of this.rows) {
              if (item.panel) styles ??= inheritCaptureStyles(doc,source);
              paintRow(doc,source,item);
            }
          } catch (error) {
            reportError(error,'paint channel layer');
            return void recover();
          }
          frame = requestAnimationFrame(paint);
        };
        paint();
      };
      void open().catch(error => { reportError(error,'open channel layer'); void recover(); });
    }
    return () => {
      mutations.disconnect();
      intersection.disconnect();
      element.removeEventListener('pointerenter', invalidate);
      element.removeEventListener('pointerleave', invalidate);
      row.mirror?.destroy();
      row.copy?.remove();
      element.style.opacity = original;
      this.rows.delete(element);
      if (!this.rows.size) this.stop?.();
    };
  }
}

@Directive({selector:'[channelCapture]'})
export class ChannelCapture {
  readonly channelCapture = input<boolean | undefined>();
  readonly captureScope = input<'panel'|'row'|'portal'>('row');
  private readonly parent = inject(ChannelCapture, {optional:true,skipSelf:true});
  readonly protectedContent: () => boolean = computed(() =>
    !!this.channelCapture() || !!this.parent?.protectedContent());
  private readonly element = inject(ElementRef<HTMLElement>).nativeElement;
  private readonly layer = inject(ChannelCaptureLayer);

  constructor() {
    effect(cleanup => {
      // CDK portals inherit Angular providers but paint outside the panel.
      if (!this.protectedContent() || (this.captureScope() !== 'portal' && this.parent?.protectedContent())) return;
      const release = this.layer.add(this.element, this.captureScope() === 'panel');
      if (release) cleanup(release);
    });
  }
}
