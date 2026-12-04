import {MessageViewport, centeredMessageTop, distanceFromMessageBottom, findMessageElement} from './message-viewport';

function viewport() {
  const area = document.createElement('div');
  area.scrollTop = 100;
  Object.defineProperties(area, {clientHeight: {value: 400}, scrollHeight: {value: 900}});
  area.getBoundingClientRect = () => ({top: 50}) as DOMRect;
  return area;
}

describe('message viewport geometry', () => {
  it('preserves the conversation prompt delay and cancels its timers on teardown', () => {
    vi.useFakeTimers();
    try {
      const area = viewport();
      const state = new MessageViewport(48, 'center', 'downward-intent');
      state.updatePosition(area);
      area.scrollTop += 10; state.updatePosition(area);
      expect(state.showJumpToLatest()).toBe(false);
      vi.advanceTimersByTime(600);
      area.scrollTop += 10; state.updatePosition(area);
      expect(state.showJumpToLatest()).toBe(true);
      vi.advanceTimersByTime(5000);
      expect(state.showJumpToLatest()).toBe(false);
      state.destroy();
      expect(vi.getTimerCount()).toBe(0);
    } finally {vi.useRealTimers();}
  });
  it('finds exact identifiers safely and tolerates absent areas or messages', () => {
    const area = viewport();
    const row = document.createElement('div');
    row.dataset['messageId'] = 'id"with[special]characters';
    area.append(row);
    expect(findMessageElement(area, row.dataset['messageId'])).toBe(row);
    expect(findMessageElement(area, 'id')).toBeUndefined();
    expect(findMessageElement(undefined, 'id')).toBeUndefined();
  });
  it('centers regular targets and preserves each stack?s oversized-message policy', () => {
    const area = viewport();
    const row = document.createElement('div');
    row.getBoundingClientRect = () => ({top: 450, height: 100}) as DOMRect;
    expect(centeredMessageTop(area, row, 'start')).toBe(350);
    expect(centeredMessageTop(area, row, 'center')).toBe(350);
    row.getBoundingClientRect = () => ({top: 450, height: 600}) as DOMRect;
    expect(centeredMessageTop(area, row, 'start')).toBe(500);
    expect(centeredMessageTop(area, row, 'center')).toBe(600);
    row.getBoundingClientRect = () => ({top: -200, height: 100}) as DOMRect;
    expect(centeredMessageTop(area, row, 'center')).toBe(0);
  });
  it('measures the bottom independently of each owner?s follow/read threshold', () => {
    const area = viewport();
    expect(distanceFromMessageBottom(area)).toBe(400);
    area.scrollTop = 500;
    expect(distanceFromMessageBottom(area)).toBe(0);
  });
});

describe.each([
  {name: 'boards', threshold: 48, oversized: 'start' as const},
  {name: 'DMs and profiles', threshold: 300, oversized: 'center' as const},
])('shared viewport policy for $name', ({threshold, oversized}) => {
  afterEach(() => {vi.restoreAllMocks(); vi.useRealTimers();});

  function setup() {
    const state = new MessageViewport(threshold, oversized);
    const area = document.createElement('div');
    let height = 1000, offset = 0;
    Object.defineProperties(area, {clientHeight: {value: 300}, scrollHeight: {get: () => height}});
    area.getBoundingClientRect = () => ({top: 0}) as DOMRect;
    const row = document.createElement('div'); row.dataset['messageId'] = 'reading';
    row.getBoundingClientRect = () => ({top: 100 + offset, bottom: 200 + offset, height: 100}) as DOMRect;
    area.append(row);
    const scroll = vi.fn(); Object.defineProperty(area, 'scrollTo', {value: scroll});
    return {state, area, scroll, grow: () => {height += 80; offset += 80;}};
  }

  it('preserves the visible row when media above it grows, and follows growth at the bottom', () => {
    const {state, area, grow} = setup();
    area.scrollTop = 100;
    state.updatePosition(area);
    expect(state.followedLatest).toBe(false);
    grow(); state.restore(area);
    expect(area.scrollTop).toBe(180);
    area.scrollTop = 780; state.updatePosition(area);
    expect(state.followedLatest).toBe(true);
    grow(); state.restore(area);
    expect(area.scrollTop).toBe(area.scrollHeight);
  });

  it('does not resume a finished smooth jump when the user subsequently scrolls up', () => {
    const {state, area, scroll} = setup();
    area.scrollTop = 100; state.jumpToLatest(area, true);
    expect(scroll).toHaveBeenCalledExactlyOnceWith({top: 700, behavior: 'smooth'});
    area.scrollTop = 700; state.updatePosition(area);
    expect(state.smoothScrollTarget).toBeNull();
    area.scrollTop = 100; state.updatePosition(area); state.restore(area);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(area.scrollTop).toBe(100);
  });

  it('respects reduced motion and expires message highlights using one timer policy', () => {
    vi.useFakeTimers();
    const {state, area, scroll} = setup();
    vi.spyOn(window, 'matchMedia').mockReturnValue({matches: true} as MediaQueryList);
    state.jumpToLatest(area, true);
    expect(scroll).not.toHaveBeenCalled();
    expect(area.scrollTop).toBe(area.scrollHeight);
    state.highlight('reading'); vi.advanceTimersByTime(3999);
    expect(state.highlightedMessageID()).toBe('reading');
    vi.advanceTimersByTime(1); expect(state.highlightedMessageID()).toBeNull();
    state.highlight('other'); state.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
