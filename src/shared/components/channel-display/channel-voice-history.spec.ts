import {Component, computed, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {afterEach, vi} from 'vitest';
import {centralHost} from '@core/runtime/central-host.mjs';
import {channelVoiceHistory, pinHistoryEvent} from './channel-voice-history';

afterEach(() => { centralHost().disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

@Component({template: '@for (row of rows(); track row.messageID) { <p>{{ row.text }}</p> }'})
class Timeline {
  readonly channel = signal({channelID: 'scope_one'});
  readonly pins = signal<ReturnType<typeof pinHistoryEvent>[]>([]);
  private readonly history = channelVoiceHistory(() => this.channel().channelID);
  readonly posts = signal<{messageID: string; text: string; createdAtMs: number}[]>([]);
  readonly more = signal(false);
  readonly rows = computed(() => this.history.timeline(this.posts(), this.pins(), this.more()));
}

it('keeps existing system rows mounted when a pin refreshes the same channel', async () => {
  const endedCall = {id: 'call_1', starter: 'alex', startedMs: 1000, endedMs: 3000};
  vi.stubGlobal('pulchraDesktop', {hostOrigin: 'http://127.0.0.1:43210', hostToken: 'a'.repeat(64)});
  const watchHistory = vi.spyOn(centralHost().media, 'watchHistory');
  watchHistory.mockImplementation(async function* (scopeId, options) {
    if (watchHistory.mock.calls.length === 1) yield {scopeId, calls: [endedCall], next: null};
    await new Promise<void>(resolve => options?.signal?.addEventListener('abort', () => resolve(), {once: true}));
  });
  const fixture = TestBed.createComponent(Timeline);
  const rows = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('p'));
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
  const [start, end] = rows();
  fixture.componentInstance.channel.set({channelID: 'scope_one'});
  await fixture.whenStable();
  expect(rows()[0]).toBe(start);
  expect(rows()[1]).toBe(end);
  fixture.componentInstance.pins.set([pinHistoryEvent({operationId:'pin', messageId:'post', actorIdentity:'alex', acceptedAtMs:4000})]);
  await fixture.whenStable();
  expect(rows().map(row => row.textContent?.trim())).toEqual(['started a voice chat.', 'Voice chat ended after 2 seconds.', 'pinned a message.']);
  expect(watchHistory).toHaveBeenCalledTimes(1);
  fixture.componentInstance.channel.set({channelID: 'scope_two'});
  fixture.componentInstance.pins.set([]);
  await fixture.whenStable();
  expect(rows()).toHaveLength(0);
});

it('keeps older calls from anchoring the reader above an unloaded page of messages', async () => {
  vi.stubGlobal('pulchraDesktop', {hostOrigin: 'http://127.0.0.1:43210', hostToken: 'a'.repeat(64)});
  vi.spyOn(centralHost().media, 'watchHistory').mockImplementation(async function* (scopeId) {
    yield {scopeId, calls: [{id: 'call', starter: 'alex', startedMs: 1000, endedMs: 3000}], next: null};
  });
  const fixture = TestBed.createComponent(Timeline);
  const timeline = fixture.componentInstance;
  const ids = () => timeline.rows().map(row => row.messageID);
  const post = (createdAtMs: number) => ({messageID: String(createdAtMs), text: 'post', createdAtMs});
  await vi.waitFor(() => expect(ids()).toEqual(['call/start', 'call/end']));
  timeline.more.set(true);
  timeline.posts.set([post(4000)]);
  expect(ids()).toEqual(['4000']);
  timeline.posts.set([post(2000), post(4000)]);
  expect(ids()).toEqual(['2000', 'call/end', '4000']);
  timeline.more.set(false);
  expect(ids()).toEqual(['call/start', '2000', 'call/end', '4000']);
});
