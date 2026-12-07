import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {EMPTY, Subject} from 'rxjs';
import {describe, it, expect, vi} from 'vitest';
import {ChannelRetentionComponent} from './channel-retention.component';
import {CommunityCleanupClient} from '@core/services/community-cleanup-client';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {MESSAGE_BOARD_NATIVE_CHANGES, NATIVE_CATALOG_CHANGES} from '@core/services/message-board-native-changes';

describe('Channel retention settings', () => {
  it('recovers failed reads and uncertain saves without another event then stays idle',async()=>{
    const changes=new Subject<readonly string[]|null>();
    let available=false, saved=false, failSave=true;
    const request=vi.fn(async(_community:string,operation:any)=>{
      if(operation.kind==='read_channel_retention')return available?{kind:'cleanup',policy_revision:'1',observed_ms:'0',channels:[],retention_days:{channel:saved?7:null}}:{kind:'error',code:'unavailable'};
      if(failSave)return {kind:'error',code:'commit_ambiguous'};
      saved=true;return {kind:'saved',operation_id:operation.operation_id};
    });
    TestBed.configureTestingModule({imports:[ChannelRetentionComponent],providers:[
      {provide:CommunityCleanupClient,useValue:{request}},
      {provide:PrototypeCoordinator,useValue:{activeCommunity:signal({community_id:'community'}),profile:signal(null)}},
      {provide:MESSAGE_BOARD_NATIVE_CHANGES,useValue:EMPTY},{provide:NATIVE_CATALOG_CHANGES,useValue:changes},
    ]});
    vi.useFakeTimers();
    const fixture=TestBed.createComponent(ChannelRetentionComponent);fixture.componentRef.setInput('channelID','channel');
    TestBed.tick();await vi.advanceTimersByTimeAsync(0);TestBed.tick();
    try{
      const initial=request.mock.calls.length;
      available=true;changes.next(['unrelated']);await vi.advanceTimersByTimeAsync(0);expect(request).toHaveBeenCalledTimes(initial);
      await vi.advanceTimersByTimeAsync(1000);TestBed.tick();expect(fixture.componentInstance.state()).not.toBeNull();
      fixture.componentInstance.enabled.set(true);fixture.componentInstance.days.set('7');await fixture.componentInstance.save();
      const pending=fixture.componentInstance.pending(),count=request.mock.calls.length;expect(pending).not.toBeNull();
      failSave=false;await vi.advanceTimersByTimeAsync(1000);TestBed.tick();
      expect(saved).toBe(true);expect(fixture.componentInstance.pending()).toBeNull();
      expect(request.mock.calls.filter(([,op])=>op.kind==='request_cleanup').map(([,op])=>op)).toEqual([pending,pending]);
      const healthy=request.mock.calls.length;await vi.advanceTimersByTimeAsync(300000);expect(request).toHaveBeenCalledTimes(healthy);
      fixture.destroy();const final=request.mock.calls.length;changes.next(null);expect(request).toHaveBeenCalledTimes(final);
    }finally{fixture.destroy();vi.useRealTimers();}
  });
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
      {provide: NATIVE_CATALOG_CHANGES, useValue: EMPTY},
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
