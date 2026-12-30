import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {EMPTY} from 'rxjs';
import {MessageBoards} from './message-boards.component';
import {MessageBoardService} from '@core/services/message-board.service';
import {UserService} from '@core/services/user.service';
import {RealtimeService} from '@core/services/realtime.service';
import {CommunityListPresence} from '@core/services/community-list-presence.service';
import {AppNotificationService} from '@core/services/app-notification.service';
import {CallRuntimeService} from '@core/services/call-runtime.service';
import {ChannelNotificationPreferencesService} from '@core/services/channel-notification-preferences.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {CommunityRulesService} from '@core/services/community-rules.service';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';
import {NotificationCountService} from '@core/services/notification-count.service';
import {PinnedChannelsService} from '@core/services/pinned-channels.service';

it.runIf(typeof ResizeObserver !== 'undefined').each([false, true])('floats offscreen unread counts above and below the community channels (animated %s)', async animated => {
  const {page, userEvent} = await import('vitest/browser');
  const original = [innerWidth, innerHeight] as const;
  await page.viewport(1100, 680);
  const counts = signal(new Map<string, number>(animated ? [['ch0', 3], ['ch30', 5], ['ch59', 12]] : [['ch0', 2], ['ch4', 1], ['ch55', 4], ['ch59', 5]]));
  const channels = signal(Array.from({length: 60}, (_,i) => ({
    channelID: 'ch'+i, name: 'Channel '+i, kind:'board', permissions:1025, callingEnabled:false,
  })));
  const selectChannel = vi.fn();
  TestBed.overrideProvider(PinnedChannelsService, {useValue: {
    load: async()=>true, preferences:()=>({channelIDs:['ch0']}), error:()=>'', isPinned:(id:string)=>id==='ch0',
  }});
  TestBed.configureTestingModule({animationsEnabled: animated, providers:[
    provideRouter([]),
    {provide:RealtimeService,useValue:{onEvent:()=>EMPTY}},
    {provide:CommunityRulesService,useValue:{blocked:()=>false,rules:()=>null}},
    {provide:CallRuntimeService,useValue:{inCall:()=>false}},
    {provide:ChannelNotificationPreferencesService,useValue:{error:()=>''}},
    {provide:UserService,useValue:{myUser:()=>null}},
    ...[CommunityListPresence, CommunityRoleIconsService, AppNotificationService,
      NotificationCountService, TRUSTED_OPAQUE_HANDLE_PICKER].map(provide=>({provide,useValue:{}})),
    {provide:MessageBoardService,useValue:{
      prototype:{activeCommunity:()=>null,profile:()=>null},
      ui:{unlocked:()=>false,changingCommunity:()=>false,authenticatedTransition:()=>0},
      releaseMessageView:vi.fn(),cancelNsfwChannel:vi.fn(),nsfwWarningChannel:()=>null,
      canManageChannelGroups:()=>false,canCreateChannels:()=>false,hasCommunityPermission:()=>false,
      communityUsers:()=>[],channelRecoveryAttempts:()=>0,channelViewers:()=>new Map(),
      boardChannels:channels, communityChannels:channels, selectedChannel:signal(null), selectChannel,
      channelGroups:()=>[], channelLoadState:signal('ready'), canOpenChannel:()=>true,
      unreadCountForChannel:(id:string)=>counts().get(id) ?? 0,
    }},
  ]});
  const fixture = TestBed.createComponent(MessageBoards);
  // Angular's animationsEnabled does not control native scrollIntoView.
  const media = window.matchMedia.bind(window);
  const reducedMotion = !animated ? vi.spyOn(window, 'matchMedia').mockImplementation(query =>
    media(query === '(prefers-reduced-motion: reduce)' ? 'all' : query)) : undefined;
  // A busy browser can detach the leaving button before animationstart bubbles.
  // Inspect the CSS animations when Angular attaches the enter and leave classes.
  const animations = new Set<string>();
  const observer = new MutationObserver(records => {
    for (const {target} of records) {
      if (!(target instanceof HTMLElement) || !target.matches('.home-board-unread-indicator')) continue;
      for (const animation of target.getAnimations()) {
        if (animation instanceof CSSAnimation) animations.add(animation.animationName);
      }
    }
  });
  if (animated) observer.observe(fixture.nativeElement, {subtree:true, attributeFilter:['class']});
  try {
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const viewport = root.querySelector<HTMLElement>('.home-board-channel-scroll-window')!;
    const above = () => root.querySelector<HTMLButtonElement>('.home-board-unread-indicator--top');
    const below = () => root.querySelector<HTMLButtonElement>('.home-board-unread-indicator--bottom');
    expect(viewport.scrollHeight).toBeGreaterThan(viewport.clientHeight);
    expect(root.querySelectorAll('.channel-button')).toHaveLength(61);
    if (animated) {
      const fadeSizes = () => getComputedStyle(viewport).maskSize.split(', ').slice(1);
      await vi.waitFor(()=>expect(below()?.textContent).toContain('17 unread messages'));
      await vi.waitFor(()=>expect(fadeSizes()).toEqual(['100% 0px', '100% 34px']));
      const badgeColor = getComputedStyle(root.querySelector('.channel-button .unread-count')!).backgroundColor;
      const checkHover = async (badge: HTMLButtonElement) => {
        await userEvent.hover(badge);
        await vi.waitFor(() => {
          const color = getComputedStyle(badge).backgroundColor;
          expect(color).not.toBe(badgeColor);
          expect(getComputedStyle(badge, '::before').backgroundColor).toBe(color);
          expect(getComputedStyle(badge, '::after').backgroundColor).toBe(color);
        });
      };
      expect(getComputedStyle(below()!).backgroundColor).toBe(badgeColor);
      await checkHover(below()!);
      expect(getComputedStyle(below()!).color).toBe('rgb(255, 255, 255)');
      expect(above()).toBeNull();
      expect(Array.from(root.querySelectorAll('.channel-button .unread-count'), badge => badge.textContent?.trim()))
        .toEqual(['3', '3', '5', '12']);
      viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
      await vi.waitFor(()=>expect(below()?.textContent).toContain('12 unread messages'));
      await vi.waitFor(()=>expect(fadeSizes()).toEqual(['100% 34px', '100% 34px']));
      expect(above()?.textContent).toContain('3 unread messages');
      viewport.scrollTop = viewport.scrollHeight;
      await vi.waitFor(()=>expect(above()?.textContent).toContain('8 unread messages'));
      expect(getComputedStyle(above()!).backgroundColor).toBe(badgeColor);
      expect(getComputedStyle(above()!).color).toBe('rgb(255, 255, 255)');
      await vi.waitFor(()=>expect(below()).toBeNull());
      await vi.waitFor(()=>expect(fadeSizes()).toEqual(['100% 34px', '100% 0px']));
      expect([...animations]).toContainEqual(expect.stringContaining('unread-in'));
      expect([...animations]).toContainEqual(expect.stringContaining('unread-out'));
      await checkHover(above()!);
      above()!.click();
      await vi.waitFor(()=>expect(above()?.textContent).toContain('3 unread messages'), {timeout:2000});
      expect(document.activeElement?.textContent).toContain('Channel 30');
      expect(selectChannel).not.toHaveBeenCalled();
      return;
    }
    await vi.waitFor(()=>expect(below()?.textContent).toContain('9 unread messages'));
    expect(above()).toBeNull();
    expect(viewport.contains(below())).toBe(false);
    const bottom = below()!.getBoundingClientRect().bottom;
    viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
    await vi.waitFor(()=>expect(above()?.textContent).toContain('3 unread messages'));
    expect(below()!.getBoundingClientRect().bottom).toBeCloseTo(bottom,0);
    fixture.componentInstance.membersVisible.set(true);
    await vi.waitFor(()=>expect(root.querySelector('.home-board-unread-indicator')).toBeNull());
    fixture.componentInstance.membersVisible.set(false);
    await fixture.whenStable();
    viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
    counts.set(new Map([['ch4',1],['ch55',4],['ch59',5]]));
    await vi.waitFor(()=>expect(above()?.textContent?.trim()).toBe('1 unread message'));
    above()!.click();
    await vi.waitFor(()=>expect(above()).toBeNull(), {timeout:2000});
    await vi.waitFor(()=>expect(viewport.scrollTop).toBeLessThan(2), {timeout:2000});
    expect(document.activeElement?.textContent).toContain('Channel 4');
    below()!.click();
    await vi.waitFor(()=>expect(below()?.textContent ?? '').not.toContain('9 unread messages'), {timeout:2000});
    expect(document.activeElement?.textContent).toContain('Channel 55');
    expect(selectChannel).not.toHaveBeenCalled();
    counts.set(new Map());
    await vi.waitFor(()=>expect(root.querySelector('.home-board-unread-indicator')).toBeNull());
  } finally {
    observer.disconnect();
    reducedMotion?.mockRestore();
    fixture.destroy();
    await page.viewport(...original);
  }
});
