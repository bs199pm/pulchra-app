import {reportError} from './report-error';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';

import type { UUIDv4 } from '../types/id.types';
import { toUUID, toUUIDv4 } from '../utils/uuid.utils';
import { ChannelService } from './channel.service';
import { RealtimeEvent, RealtimeService } from './realtime.service';
import { UserService } from './user.service';
import { CHANNEL_TYPING_TIMEOUT_SECONDS } from '../constants/channel.constants';

const TYPING_REFRESH_INTERVAL_MILLISECONDS = 2000;
const TYPING_IDLE_STOP_MILLISECONDS = 3000;

interface TypingChangedPayload {
  profile?: unknown;
  userID?: unknown;
  sourceID?: unknown;
  active?: unknown;
  revision?: unknown;
  anonymous?: unknown;
  count?: unknown;
}

@Injectable({
  providedIn: 'root'
})
export class TypingService {
  private readonly realtimeService = inject(RealtimeService);
  private readonly channelService = inject(ChannelService);
  private readonly userService = inject(UserService);
  private subscriptions?: Subscription;
  private viewedChannelID?: UUIDv4;
  private localTypingChannelID?: UUIDv4;
  private idleTimeoutID?: ReturnType<typeof setTimeout>;
  private typingStart?: ReturnType<typeof setTimeout>;
  private lastTypingUpdateAt = 0;
  private revision = 0;
  private watchRevision = 0;
  private started = false;
  private readonly latestRevisionBySource = new Map<string, number>();
  private readonly anonymousTypingCountsSignal = signal<ReadonlyMap<string, number>>(new Map());
  private readonly anonymousTypingTimeoutIDs = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();

  constructor() {
    this.start();
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  start(): void {
    if (this.started) {
      return;
    }

    this.started = true;
    const subscriptions = new Subscription();
    this.subscriptions = subscriptions;
    subscriptions.add(
      this.realtimeService.connectionOpened.subscribe(() => {
        this.resetLocalTypingState();
        this.sendWatch();
      })
    );
    subscriptions.add(
      this.realtimeService.connectionClosed.subscribe(() => {
        this.resetLocalTypingState();
        this.latestRevisionBySource.clear();
        this.channelService.clearAllTypingUsers();
        this.clearAllAnonymousTypingCounts();
      })
    );
    subscriptions.add(
      this.realtimeService
        .onEvent<TypingChangedPayload>('typing.changed')
        .subscribe(event => this.applyTypingChanged(event))
    );

    if (this.realtimeService.isConnected()) {
      this.sendWatch();
    }
  }

  stop(): void {
    if (!this.started) {
      return;
    }

    this.stopTyping();
    this.sendUnwatch(this.viewedChannelID);
    this.started = false;
    this.subscriptions?.unsubscribe();
    this.subscriptions = undefined;
    this.viewedChannelID = undefined;
    this.resetLocalTypingState();
    this.channelService.clearAllTypingUsers();
    this.latestRevisionBySource.clear();
    this.clearAllAnonymousTypingCounts();
  }

  setViewedChannel(channelID: UUIDv4 | string | null | undefined): void {
    const normalizedChannelID = channelID ? toUUIDv4(channelID) : undefined;
    if (normalizedChannelID === this.viewedChannelID) {
      return;
    }

    const previousChannelID = this.viewedChannelID;
    this.stopTyping();
    if (!normalizedChannelID) {
      this.sendUnwatch(previousChannelID);
    }
    if (previousChannelID) {
      this.channelService.clearChannelTypingUsers(previousChannelID);
      this.clearSourceRevisionsForChannel(previousChannelID);
      this.clearAnonymousTypingCount(previousChannelID);
    }

    this.viewedChannelID = normalizedChannelID;
    this.sendWatch();
  }

  recordActivity(channelID: UUIDv4 | string): void {
    const normalizedChannelID = toUUIDv4(channelID);
    if (
      !this.started
      || normalizedChannelID !== this.viewedChannelID
      || !this.realtimeService.isConnected()
    ) {
      return;
    }

    this.scheduleIdleStop();
    // Match the board composer. A quick paste and send should not compete
    // with a pair of short-lived typing announcements.
    if (!this.localTypingChannelID && normalizedChannelID.startsWith('scope_')) {
      this.typingStart ??= setTimeout(() => {
        this.typingStart = undefined;
        if (this.started && this.viewedChannelID === normalizedChannelID && this.realtimeService.isConnected()) {
          this.publishTyping(normalizedChannelID);
        }
      }, 300);
      return;
    }
    this.publishTyping(normalizedChannelID);
  }

  private publishTyping(normalizedChannelID: UUIDv4): void {
    const now = Date.now();
    if (
      this.localTypingChannelID === normalizedChannelID
      && now - this.lastTypingUpdateAt < TYPING_REFRESH_INTERVAL_MILLISECONDS
    ) {
      return;
    }

    this.revision += 1;
    if (this.sendTypingUpdate(normalizedChannelID, true, this.revision)) {
      this.localTypingChannelID = normalizedChannelID;
      this.lastTypingUpdateAt = now;
    }
  }

  stopTyping(channelID?: UUIDv4 | string): void {
    const normalizedChannelID = channelID ? toUUIDv4(channelID) : this.localTypingChannelID;
    if (this.typingStart !== undefined && (!channelID || normalizedChannelID === this.viewedChannelID)) {
      this.resetLocalTypingState();
      return;
    }
    if (!normalizedChannelID || this.localTypingChannelID !== normalizedChannelID) {
      return;
    }

    this.clearIdleTimer();
    this.revision += 1;
    this.sendTypingUpdate(normalizedChannelID, false, this.revision);
    this.localTypingChannelID = undefined;
    this.lastTypingUpdateAt = 0;
  }

  getAnonymousTypingCount(channelID: UUIDv4 | string): number {
    return this.anonymousTypingCountsSignal().get(toUUIDv4(channelID)) ?? 0;
  }

  private sendWatch(): void {
    if (!this.started || !this.viewedChannelID || !this.realtimeService.isConnected()) {
      return;
    }

    this.watchRevision += 1;
    this.realtimeService.send({
      action: 'channel.watch',
      channelID: this.viewedChannelID,
      revision: this.watchRevision
    });
  }

  private sendUnwatch(channelID: UUIDv4 | undefined): void {
    if (!this.started || !channelID || !this.realtimeService.isConnected()) {
      return;
    }

    this.watchRevision += 1;
    this.realtimeService.send({
      action: 'channel.unwatch',
      channelID,
      revision: this.watchRevision
    });
  }

  private sendTypingUpdate(channelID: UUIDv4, active: boolean, revision: number): boolean {
    if (!this.started || !this.realtimeService.isConnected()) {
      return false;
    }

    return this.realtimeService.send({
      action: 'typing.update',
      channelID,
      active,
      revision
    });
  }

  private scheduleIdleStop(): void {
    this.clearIdleTimer();
    this.idleTimeoutID = setTimeout(() => {
      this.idleTimeoutID = undefined;
      this.stopTyping();
    }, TYPING_IDLE_STOP_MILLISECONDS);
  }

  private clearIdleTimer(): void {
    if (this.idleTimeoutID === undefined) {
      return;
    }

    clearTimeout(this.idleTimeoutID);
    this.idleTimeoutID = undefined;
  }

  private resetLocalTypingState(): void {
    clearTimeout(this.typingStart);
    this.typingStart = undefined;
    this.clearIdleTimer();
    this.localTypingChannelID = undefined;
    this.lastTypingUpdateAt = 0;
  }

  private clearSourceRevisionsForChannel(channelID: UUIDv4): void {
    const prefix = `${channelID}:`;
    for (const key of this.latestRevisionBySource.keys()) {
      if (key.startsWith(prefix)) {
        this.latestRevisionBySource.delete(key);
      }
    }
  }

  private applyTypingChanged(event: RealtimeEvent<TypingChangedPayload>): void {
    if (!event.channelID || event.channelID !== this.viewedChannelID) {
      return;
    }

    const payload = event.payload;
    if (
      payload?.anonymous === true
      && this.channelService.getChannelByID(toUUIDv4(event.channelID))?.anonymousMode
      && Number.isSafeInteger(payload.count)
      && (payload.count as number) >= 0
    ) {
      this.setAnonymousTypingCount(event.channelID, payload.count as number);
      return;
    }

    if (
      !payload
      || typeof payload.sourceID !== 'string'
      || !payload.sourceID.trim()
      || typeof payload.active !== 'boolean'
      || !Number.isSafeInteger(payload.revision)
      || (payload.revision as number) < 0
    ) {
      return;
    }

    try {
      const channelID = toUUIDv4(event.channelID);
      if (this.channelService.getChannelByID(channelID)?.anonymousMode) return;
      const userID = toUUID(payload.userID as string);
      if (userID === this.userService.myUser()?.userID) {
        return;
      }
      // Native admission verified this short-lived author's signed profile.
      // Historical presence must never replace a newer cached appearance.
      if (!this.userService.getUserByID(userID) && payload.profile && typeof payload.profile === 'object') {
        const profile = this.userService.createUser(payload.profile as Parameters<UserService['createUser']>[0]);
        if (profile.userID !== userID) return;
        this.userService.addUser(profile);
      }

      const sourceKey = `${channelID}:${userID}:${payload.sourceID}`;
      const revision = payload.revision as number;
      const latestRevision = this.latestRevisionBySource.get(sourceKey);
      if (latestRevision !== undefined && revision <= latestRevision) {
        return;
      }
      this.latestRevisionBySource.set(sourceKey, revision);
      while (this.latestRevisionBySource.size > 512) this.latestRevisionBySource.delete(this.latestRevisionBySource.keys().next().value!);

      if (payload.active) {
        this.channelService.setUserTyping(
          channelID,
          userID,
          payload.sourceID,
          revision
        );
      } else {
        this.channelService.clearUserTypingSource(
          channelID,
          userID,
          payload.sourceID,
          revision
        );
      }
    } catch (caughtError) {reportError(caughtError,'typing.service.ts:302');
      // Ignore malformed realtime payloads without disrupting the connection.
    }
  }

  private setAnonymousTypingCount(channelID: UUIDv4 | string, count: number): void {
    const normalizedChannelID = toUUIDv4(channelID);
    this.clearAnonymousTypingTimeout(normalizedChannelID);

    this.anonymousTypingCountsSignal.update(counts => {
      const nextCounts = new Map(counts);
      if (count > 0) {
        nextCounts.set(normalizedChannelID, count);
      } else {
        nextCounts.delete(normalizedChannelID);
      }
      return nextCounts;
    });

    if (count > 0) {
      this.anonymousTypingTimeoutIDs.set(
        normalizedChannelID,
        setTimeout(
          () => this.clearAnonymousTypingCount(normalizedChannelID),
          CHANNEL_TYPING_TIMEOUT_SECONDS * 1000
        )
      );
    }
  }

  private clearAnonymousTypingCount(channelID: UUIDv4 | string): void {
    const normalizedChannelID = toUUIDv4(channelID);
    this.clearAnonymousTypingTimeout(normalizedChannelID);
    this.anonymousTypingCountsSignal.update(counts => {
      if (!counts.has(normalizedChannelID)) {
        return counts;
      }
      const nextCounts = new Map(counts);
      nextCounts.delete(normalizedChannelID);
      return nextCounts;
    });
  }

  private clearAnonymousTypingTimeout(channelID: UUIDv4): void {
    const timeoutID = this.anonymousTypingTimeoutIDs.get(channelID);
    if (timeoutID !== undefined) {
      clearTimeout(timeoutID);
      this.anonymousTypingTimeoutIDs.delete(channelID);
    }
  }

  private clearAllAnonymousTypingCounts(): void {
    for (const timeoutID of this.anonymousTypingTimeoutIDs.values()) {
      clearTimeout(timeoutID);
    }
    this.anonymousTypingTimeoutIDs.clear();
    this.anonymousTypingCountsSignal.set(new Map());
  }
}
