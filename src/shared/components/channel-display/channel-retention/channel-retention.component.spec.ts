import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {EMPTY} from 'rxjs';
import {describe, it, expect, vi} from 'vitest';
import {ChannelRetentionComponent} from './channel-retention.component';
import {CommunityCleanupClient} from '@core/services/community-cleanup-client';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';

describe('Channel retention settings', () => {
  it('starts off, saves a limit, reloads it, and disables future expiration', async () => {
    const channel = '11'.repeat(32);
    let days: number | null = null, revision = 1;
    const request = vi.fn(async (_community: string, op: any) => {
      if (op.kind === 'read_channel_retention') return {kind: 'cleanup', policy_revision: String(revision), observed_ms: '180000000',
        channels: [{id: channel, name: 'General'}], retention_days: {[channel]: days}};
      expect(op).toMatchObject({kind: 'request_cleanup', recurring: true, kinds: 15, channel_id: channel});
      days = op.older_than_days; ++revision;
      return {kind: 'saved', operation_id: op.operation_id, policy_revision: String(revision), exact_replay: false};
    });
    TestBed.configureTestingModule({imports: [ChannelRetentionComponent], providers: [
      {provide: CommunityCleanupClient, useValue: {request}},
      {provide: PrototypeCoordinator, useValue: {activeCommunity: signal({community_id: 'community'}), profile: signal(null)}},
      {provide: MESSAGE_BOARD_NATIVE_CHANGES, useValue: EMPTY},
    ]});
    const fixture = TestBed.createComponent(ChannelRetentionComponent);
    fixture.componentRef.setInput('channelID', 'channel05_' + channel);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const toggle = root.querySelector<HTMLElement>('[role=switch]')!;
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    toggle.click(); await fixture.whenStable();
    const age = root.querySelector<HTMLInputElement>('input[type=number]')!;
    age.value = '0'; age.dispatchEvent(new Event('input')); await fixture.whenStable();
    expect([...root.querySelectorAll('button')].some(b => /Save|Discard/.test(b.textContent ?? ''))).toBe(false);
    expect(fixture.componentInstance.valid()).toBe(false);
    age.value = '7'; age.dispatchEvent(new Event('input')); await fixture.whenStable();
    await fixture.componentInstance.save(); await fixture.whenStable();
    expect(days).toBe(7);
    expect(fixture.componentInstance.dirty()).toBe(false);
    fixture.destroy();
    const reopened = TestBed.createComponent(ChannelRetentionComponent);
    reopened.componentRef.setInput('channelID', 'channel05_' + channel); await reopened.whenStable();
    expect(reopened.componentInstance.enabled()).toBe(true);
    expect(reopened.componentInstance.days()).toBe('7');
    reopened.nativeElement.querySelector('[role=switch]').click(); await reopened.whenStable();
    await reopened.componentInstance.save(); await reopened.whenStable();
    expect(days).toBeNull();
  });
});
