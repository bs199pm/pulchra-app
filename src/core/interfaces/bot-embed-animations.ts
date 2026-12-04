export interface EmbedAnimationWait {id: string; request: string}
export interface EmbedAnimationNotice extends EmbedAnimationWait {
  type: 'animationssettled';
  reason: 'settled' | 'none' | 'reduced-motion' | 'timeout';
  animations: {name: string; pseudoElement: string; status: 'finished' | 'cancelled' | 'timeout'}[];
}

/** Observe actual CSS animation instances; never expose DOM or animation objects. */
export function createEmbedAnimationWaits(host: HTMLElement, element: (id: string) => Element | undefined,
  notify: (event: EmbedAnimationNotice) => void) {
  const pending = new Map<string, {cancel(): void; count: number}>();
  let disposed = false;
  return {
    wait(requests: EmbedAnimationWait[]) {
      for (const request of requests) {
        pending.get(request.id)?.cancel();
        if (disposed) return;
        const target = element(request.id);
        if (!target) throw new Error('Animation target unavailable.');
        // getAnimations flushes style after the result's patches are rendered.
        // Pseudo-elements are included only with subtree enumeration. Filter
        // the originating element so descendants never enter this ID's wait.
        const animations = target.getAnimations({subtree: true}).filter(a =>
          (a.effect as KeyframeEffect | null)?.target === target && typeof (a as CSSAnimation).animationName === 'string') as CSSAnimation[];
        if (pending.size >= 16 || animations.length + [...pending.values()].reduce((n, p) => n + p.count, 0) > 32) throw new Error('Animation wait limit.');
        let done = false, timer: ReturnType<typeof setTimeout> | undefined;
        const detach: (() => void)[] = [];
        const results: EmbedAnimationNotice['animations'] = animations.map(a => ({name: a.animationName,
          pseudoElement: (a.effect as KeyframeEffect | null)?.pseudoElement ?? '', status: 'timeout'}));
        const cancel = () => {done = true; clearTimeout(timer); detach.forEach(remove => remove()); pending.delete(request.id);};
        pending.set(request.id, {cancel, count: animations.length});
        const finish = (reason: EmbedAnimationNotice['reason']) => {
          if (done || disposed) return;
          cancel(); notify({...request, type: 'animationssettled', reason, animations: results});
        };
        if (!animations.length) {
          queueMicrotask(() => finish(host.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced-motion' : 'none'));
          continue;
        }
        let remaining = animations.length;
        animations.forEach((animation, index) => {
          let settled = false;
          const settle = (status: 'finished' | 'cancelled') => {
            if (done || settled) return;
            settled = true;
            results[index].status = status;
            if (--remaining === 0) finish('settled');
          };
          const onFinish = () => settle('finished'), onCancel = () => settle('cancelled');
          animation.addEventListener('finish', onFinish);
          animation.addEventListener('cancel', onCancel);
          detach.push(() => {animation.removeEventListener('finish', onFinish); animation.removeEventListener('cancel', onCancel);});
          if (animation.playState === 'finished') queueMicrotask(onFinish);
        });
        // Bound even infinite/authored-paused animations. Platform visibility
        // pausing does not spend this 60-second active-card deadline.
        let elapsed = 0, previous = performance.now();
        const tick = () => {
          if (done) return;
          const now = performance.now();
          if (!host.hasAttribute('data-embed-paused') && !host.ownerDocument.hidden) elapsed += now - previous;
          previous = now;
          if (elapsed >= 60000) finish('timeout'); else timer = setTimeout(tick, 250);
        };
        timer = setTimeout(tick, 250);
      }
    },
    dispose() {disposed = true; for (const entry of pending.values()) entry.cancel(); pending.clear();},
  };
}
