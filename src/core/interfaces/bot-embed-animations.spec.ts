import {createEmbedAnimationWaits} from './bot-embed-animations';

describe('Scoped animation settlement', () => {
  const animation = (name: string, pseudoElement = '', playState = 'running') => Object.assign(new EventTarget(), {animationName: name, effect: {pseudoElement, target: null as Element | null}, playState});
  const target = (...animations: ReturnType<typeof animation>[]) => {
    const element = document.createElement('p');
    animations.forEach(a => a.effect.target = element);
    return Object.assign(element, {getAnimations: () => animations});
  };
  let host: HTMLElement;
  beforeEach(() => {host = document.createElement('div'); vi.useFakeTimers(); vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);});
  afterEach(() => {vi.useRealTimers(); vi.restoreAllMocks();});
  it('distinguishes multiple names and pseudo-elements and acknowledges cancellation', () => {
    const a = animation('intro'), b = animation('accent', '::before'), notify = vi.fn();
    const child = animation('child'), element = target(a, b);
    child.effect.target = document.createElement('span');
    Object.assign(element, {getAnimations: vi.fn((options?: GetAnimationsOptions) => options?.subtree ? [a, b, child] : [a])});
    const waits = createEmbedAnimationWaits(host, () => element, notify);
    waits.wait([{id: 'heading', request: 'opening'}]);
    a.dispatchEvent(new Event('finish')); expect(notify).not.toHaveBeenCalled();
    b.dispatchEvent(new Event('cancel'));
    expect(notify).toHaveBeenCalledWith({id: 'heading', request: 'opening', type: 'animationssettled', reason: 'settled', animations: [
      {name: 'intro', pseudoElement: '', status: 'finished'}, {name: 'accent', pseudoElement: '::before', status: 'cancelled'}]});
    waits.dispose();
  });
  it('settles missing and reduced-motion animations without an event', async () => {
    for (const reduced of [false, true]) {
      vi.spyOn(window, 'matchMedia').mockReturnValue({matches: reduced} as MediaQueryList);
      const notify = vi.fn(), element = target();
      const waits = createEmbedAnimationWaits(host, () => element, notify);
      waits.wait([{id: 'heading', request: 'opening'}]); await vi.runAllTimersAsync();
      expect(notify.mock.calls[0][0].reason).toBe(reduced ? 'reduced-motion' : 'none'); waits.dispose();
    }
  });
  it('bounds infinite or authored-paused animations without spending hidden-card time', async () => {
    const a = animation('loop'), notify = vi.fn(), element = target(a);
    const waits = createEmbedAnimationWaits(host, () => element, notify);
    waits.wait([{id: 'heading', request: 'opening'}]);
    host.setAttribute('data-embed-paused', ''); await vi.advanceTimersByTimeAsync(70000); expect(notify).not.toHaveBeenCalled();
    host.removeAttribute('data-embed-paused'); await vi.advanceTimersByTimeAsync(60000);
    expect(notify.mock.calls[0][0].reason).toBe('timeout'); expect(notify.mock.calls[0][0].animations[0].status).toBe('timeout'); waits.dispose();
  });
  it('drops replaced waits and removes observers on disposal', () => {
    const a = animation('intro'), notify = vi.fn(), element = target(a);
    const remove = vi.spyOn(a, 'removeEventListener'), waits = createEmbedAnimationWaits(host, () => element, notify);
    waits.wait([{id: 'heading', request: 'old'}]); waits.wait([{id: 'heading', request: 'new'}]);
    a.dispatchEvent(new Event('finish'));
    expect(notify).toHaveBeenCalledOnce(); expect(notify.mock.calls[0][0].request).toBe('new');
    waits.wait([{id: 'heading', request: 'disposed'}]); waits.dispose(); a.dispatchEvent(new Event('cancel'));
    expect(notify).toHaveBeenCalledOnce(); expect(remove).toHaveBeenCalledTimes(6);
  });
});
