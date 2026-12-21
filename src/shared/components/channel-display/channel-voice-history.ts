import type {UserID} from '@core/services/user.service';
import type {PinHistoryEntry} from '@pulchra/standard-library/central';
import {computed, effect, signal} from '@angular/core';
import {centralHost} from '@core/runtime/central-host.mjs';
import {reportError} from '@core/services/report-error';

type Call = Awaited<ReturnType<ReturnType<typeof centralHost>['media']['history']>>['calls'][number];
export type VoiceEvent = {system: true; id: string; messageID: string; createdAtMs?: number; userID?: never; starter?: string; text: string; target?: string; members?: readonly UserID[]; historyDays?: number|null; icon: 'lucidePhone' | 'lucidePhoneOff' | 'lucidePin' | 'lucideUserPlus' | 'lucideUserX' | 'lucideLogOut'};

function duration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const unit = seconds < 60 ? 'second' : seconds < 3600 ? 'minute' : 'hour';
  const count = unit === 'second' ? seconds : Math.floor(seconds / (unit === 'minute' ? 60 : 3600));
  return count + ' ' + unit + (count === 1 ? '' : 's');
}

export function pinHistoryEvent(pin: Pick<PinHistoryEntry, 'operationId'|'messageId'|'actorIdentity'|'acceptedAtMs'>): VoiceEvent {
  return {
    system: true, id: pin.operationId, messageID: pin.operationId, createdAtMs: pin.acceptedAtMs ?? undefined,
    starter: pin.actorIdentity, target: pin.messageId, text: 'pinned a message.', icon: 'lucidePin',
  };
}

export function voiceHistoryEvents(calls: Iterable<Call>): VoiceEvent[] {
  const rows: VoiceEvent[] = [];
  for (const call of calls) {
    const start = call.id + '/start', end = call.id + '/end';
    rows.push({system: true, id: start, messageID: start, createdAtMs: call.startedMs,
      starter: call.starter, text: 'started a voice chat.', icon: 'lucidePhone'});
    if (call.endedMs != null) rows.push({system: true, id: end, messageID: end, createdAtMs: call.endedMs,
      text: 'Voice chat ended after ' + duration(call.endedMs - call.startedMs) + '.', icon: 'lucidePhoneOff'});
  }
  return rows;
}

export function channelVoiceHistory(selectedChannelID: () => string | null) {
  // A catalog refresh can replace the selected channel object while its ID stays the same.
  const channel = computed(selectedChannelID);
  const latest = signal<readonly Call[]>([]), older = signal<readonly Call[]>([]);
  const cursor = signal<string | null>(null);
  let session: AbortController | undefined, loading = false, paged = false;
  effect(cleanup => {
    const id = channel();
    latest.set([]); older.set([]); cursor.set(null); loading = paged = false;
    if (!id?.startsWith('scope_')) return;
    const controller = new AbortController();
    session = controller;
    cleanup(() => {controller.abort(); session = undefined;});
    const clear = () => {
      if (!controller.signal.aborted) {latest.set([]); older.set([]); cursor.set(null); paged = false;}
    };
    void (async () => {
      try {
        for await (const page of centralHost().media.watchHistory(id,{signal:controller.signal,onError:clear})) {
          if (controller.signal.aborted) return;
          if (!page.next) {older.set([]); paged = false;}
          latest.set(page.calls);
          if (!paged) cursor.set(page.next ?? null);
        }
      } catch (error) {if (!controller.signal.aborted) {clear(); reportError(error,'channel.voice-history');}}
    })();
  });
  const events = computed(() => {
    const records = new Map([...older(), ...latest()].map(call => [call.id, call]));
    return voiceHistoryEvents(records.values());
  });
  return {cursor, async loadOlder() {
    const before = cursor(), controller = session, id = channel();
    if (!before || !id || !controller || loading) return;
    loading = true;
    try {
      const page = await centralHost().media.history(id,before,{signal:controller.signal});
      if (!controller.signal.aborted) {
        older.update(rows => [...rows,...page.calls]); cursor.set(page.next ?? null); paged = true;
      }
    } catch (error) {if (!controller.signal.aborted) reportError(error,'channel.voice-history.older');}
    finally {if (!controller.signal.aborted) loading = false;}
  }, timeline<T extends {createdAtMs?: number}>(posts: readonly T[], pins: readonly VoiceEvent[] = [], hasOlderMessages = false): readonly (T | VoiceEvent)[] {
    // Voice history pages independently. Anchoring on a call before the loaded
    // message range would insert the next message page below the reader.
    let calls = events();
    if (hasOlderMessages && calls.length) {
      let oldest = Infinity;
      for (const post of posts) oldest = Math.min(oldest, post.createdAtMs ?? Infinity);
      for (const pin of pins) oldest = Math.min(oldest, pin.createdAtMs ?? Infinity);
      calls = calls.filter(event => (event.createdAtMs ?? 0) >= oldest);
    }
    const entries = [...calls,...pins];
    if (!entries.length) return posts;
    return [...posts,...entries].sort((a,b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0));
  }};
}
