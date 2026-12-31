import {serverControls} from '@core/runtime/server-controls.mjs';
import {PostComposerState} from '@core/services/posts/post-composer-state';
import {StoryUpload} from '@core/services/posts/story-upload';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {PostNotificationService} from '@core/services/posts/post-notification.service';
import {CurrentServerSummary} from '@pages/login/server-status';
import {UpdateButton} from '@shared/components/update-button/update-button';
import {DesktopWindowService} from '@core/services/desktop-window.service';
import {NgTemplateOutlet} from '@angular/common';
import {HeaderContent} from './header-content.service';
import {ChannelService} from '@core/services/channel.service';
import {NotificationCountService} from '@core/services/notification-count.service';
import {WindowControls} from '@shared/components/window-controls/window-controls.component';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, output, signal} from '@angular/core';
import {NavigationEnd, Router, RouterLink, RouterLinkActive} from '@angular/router';
import {toObservable, toSignal} from '@angular/core/rxjs-interop';
import {distinctUntilChanged, filter, map, of, switchMap, timer} from 'rxjs';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideCloudOff, lucideX, lucideChevronRight, lucideLogOut, lucideUserRound, lucideSettings2, lucideMessagesSquare, lucideHouse, lucidePlus, lucideBell, lucideNewspaper, lucideServer} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmCollapsibleImports} from '@spartan-ng/helm/collapsible';
import {HlmSheet, HlmSheetImports} from '@spartan-ng/helm/sheet';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {PULCHRA_AUTHENTICATION_CLIENT} from '@core/services/authentication-client';
import {MessageBoardService} from '@core/services/message-board.service';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import type {BoardUser} from '@core/interfaces/message-board';
import {UserService as AccountUserService} from '@core/services/user.service';
import {CdkDrag, CdkDropList, type CdkDragDrop, moveItemInArray} from '@angular/cdk/drag-drop';
import {CommunityOrderService} from '@core/services/community-order.service';
import type {CommunitySummary} from '@core/interfaces/prototype-api';
import {CommunityListPresence} from '@core/services/community-list-presence.service';

@Component({
  selector: 'site-header',
  imports: [HlmDialogImports, CurrentServerSummary, UpdateButton, NgTemplateOutlet, WindowControls, RouterLink, RouterLinkActive, NgIcon, HlmButtonImports, HlmCollapsibleImports, HlmSheetImports, HlmTooltipImports, UserDisplay, CdkDrag, CdkDropList],
  providers: [provideIcons({lucideCloudOff, lucideX, lucideChevronRight, lucideLogOut, lucideUserRound, lucideSettings2, lucideMessagesSquare, lucideHouse, lucidePlus, lucideBell, lucideNewspaper, lucideServer})],
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SiteHeader {
  protected readonly canConfigureServers = !!serverControls()?.serverList;
  readonly content = inject(HeaderContent);
  private readonly router = inject(Router);
  private readonly routeUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(event => event.urlAfterRedirects),
    ),
    {initialValue: this.router.url},
  );
  readonly window = inject(DesktopWindowService);
  protected readonly storyUpload = inject(StoryUpload);
  protected readonly postUpload = inject(PostNotificationService);
  private readonly composer = inject(PostComposerState);
  protected readonly uploadThumbnail = computed(() => {
    const {nsfw, spoilered} = this.composer.model();
    if (nsfw || spoilered) return undefined;
    return this.composer.files().find(item => item.file.type.startsWith('image/'))?.previewUrl;
  });
  protected readonly accountProfileRoute = computed(() => {
    const username = this.profiles.myUser()?.username;
    return username ? ['/a/u', username] : ['/profile'];
  });
  readonly notifications = inject(NotificationCountService);
  private readonly channels = inject(ChannelService);
  readonly directMessageUnreadCount = computed(() => this.channels.dmChannels().reduce(
    (total, channel) => total + this.channels.unreadCountForChannel(channel.channelID), this.notifications.unreadDirectRequests()));
  // Viewed mentions briefly enter the inbox before their read acknowledgement arrives.
  // Only reveal the bell for sustained unread state; clear it immediately when read.
  readonly showNotificationBell = toSignal(toObservable(this.notifications.unread).pipe(
    map(count => count > 0),
    distinctUntilChanged(),
    switchMap(unread => unread ? timer(1000).pipe(map(() => true)) : of(false)),
  ), {initialValue: false});
  readonly boards = inject(MessageBoardService);
  private readonly profiles = inject(AccountUserService);
  readonly presenceReady = computed(() => this.profiles.myUser() !== null);
  readonly accountLabel = input<string | null>(null);
  readonly accountActionLabel = input('Log out');
  readonly accountLocked = output<void>();
  readonly joinedExpanded = signal(true);
  readonly pendingExpanded = signal(true);
  readonly communityOrder = inject(CommunityOrderService);
  readonly joinedCommunities = computed(() => this.communityOrder.ordered(this.boards.prototype.communities()));
  private readonly listPresence = inject(CommunityListPresence);
  private readonly observeListPresence = effect(() => {
    this.listPresence.show(this.boards.prototype.boardOpening?.() ? [] : this.joinedCommunities()
      .filter(row => row.admission_state === 'active').map(row => row.community_id).sort());
  });
  isCommunityOpen(community: CommunitySummary): boolean {
    if (this.currentCommunity() === null) return false;
    const routeCommunity = /^\/(?:a\/c|community-notices)\/([^/?#]+)/u.exec(this.routeUrl())?.[1];
    return routeCommunity ? routeCommunity === community.community_id : community.active;
  }
  communityPresence(community: CommunitySummary) {
    const observed = this.listPresence.counts().get(community.community_id);
    if (observed) return observed;
    const current = community.active && this.boards.prototype.communityRealtimeReady()
      ? this.boards.communityPresenceCounts() : [];
    if (current.length) return current;
    return (['online', 'away', 'busy', 'offline'] as const)
      .map(status => ({status, count: community.presence_counts?.[status] ?? 0}))
      .filter(summary => summary.count > 0);
  }
  readonly reorderAnnouncement = signal('');
  protected suppressCommunityClick = false;
  readonly currentCommunity = computed(() => {
    if (!/^\/(?:a\/c\/[^/?#]+|message-boards|community-management|community-notices)(?:[/?#]|$)/u.test(this.routeUrl())) return null;
    const profile = this.boards.prototype.profile();
    if (profile?.state !== 'ready') return null;
    const community = this.boards.prototype.activeCommunity();
    const name = community?.community_name ?? profile.community_name;
    return name ? {name, avatar: community?.avatar_url ?? null} : null;
  });
  readonly pendingCommunities = computed(() => this.boards.prototype.pendingCommunities());
  readonly accountUser = computed<BoardUser | null>(() => {
    const currentUser = this.boards.currentUser();
    const profile = this.profiles.myUser();
    if (profile !== null) return {
      userID: currentUser?.userID ?? profile.userID,
      username: profile.username,
      displayName: profile.displayName,
      profilePicture: {backgroundColor: profile.profilePicture.backgroundColor},
      status: currentUser?.status ?? 'online',
    };
    if (currentUser !== null) return currentUser;
    const label = this.accountLabel();
    return label === null ? null : {
      userID: '',
      username: label,
      displayName: label,
      status: 'online',
    };
  });
  private readonly authentication = inject(PULCHRA_AUTHENTICATION_CLIENT);

  readonly serverDisconnected = signal(false);
  constructor() {
    const unsubscribe = window.pulchraDesktop?.onServerDisconnected?.(value => this.serverDisconnected.set(value));
    if (unsubscribe) inject(DestroyRef).onDestroy(unsubscribe);
    inject(DestroyRef).onDestroy(() => this.communitySheetStateChanged('closed'));
  }

  preloadMessages(): void {
    // Fetch the lazy route during the sheet animation. Navigation can retry a failed import.
    void import('@pages/messages/messages').catch(() => undefined);
  }

  communitySheetStateChanged(state: 'open' | 'closed'): void {
    if (state !== 'open') return;
    void this.communityOrder.load();
    // Catalog and presence counts are maintained by the shared native-event
    // subscriptions, including while this sheet is closed.
  }

  async openCommunity(communityId: string, sheet: HlmSheet, event?: MouseEvent): Promise<void> {
    if (event?.detail && this.suppressCommunityClick) return;
    const prototype = this.boards.prototype;
    if (prototype.busy()) return;
    sheet.close();
    const alreadyOpen = prototype.profile()?.state === 'ready'
      && prototype.activeCommunity()?.community_id === communityId;
    if (!alreadyOpen && !(await prototype.selectCommunity(communityId))) {
      // Selection errors are presented in the existing switcher.
      sheet.open();
      return;
    }
    prototype.startAutomaticConnection();
    await this.router.navigate(['/a/c', communityId]);
  }

  async createCommunity(sheet: HlmSheet): Promise<void> {
    const prototype = this.boards.prototype;
    if (prototype.busy()) return;
    sheet.close();
    await this.router.navigateByUrl('/create-community');
  }

  communityPointerDown(): void {
    this.suppressCommunityClick = false;
  }

  async reorderCommunities(event: CdkDragDrop<readonly CommunitySummary[], readonly CommunitySummary[], string>): Promise<void> {
    if (!event.isPointerOverContainer || this.boards.prototype.busy()) return;
    const items = [...this.joinedCommunities()];
    const from = items.findIndex(item => item.community_id === event.item.data);
    if (from < 0) return;
    await this.moveCommunity(items, from, event.currentIndex);
  }

  async reorderCommunityWithKeyboard(event: KeyboardEvent, communityId: string): Promise<void> {
    if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    if (this.boards.prototype.busy()) return;
    const items = [...this.joinedCommunities()];
    const from = items.findIndex(item => item.community_id === communityId);
    if (from < 0) return;
    await this.moveCommunity(items, from, from + (event.key === 'ArrowUp' ? -1 : 1));
  }

  private async moveCommunity(items: CommunitySummary[], from: number, to: number): Promise<void> {
    if (to < 0 || to >= items.length || from === to) return;
    const name = items[from].community_name;
    moveItemInArray(items, from, to);
    if (await this.communityOrder.save(items.map(item => item.community_id))) {
      this.reorderAnnouncement.set(`${name} moved to position ${to + 1} of ${items.length}.`);
    }
  }

  async switchAccount(): Promise<void> {
    // End the renderer session before teardown can yield or destroy this header.
    const locking = this.authentication.lockAccount();
    this.accountLocked.emit();
    this.boards.prototype.stopAutomaticConnection();
    this.boards.prototype.clearProtectedState();
    this.boards.prototype.resetCommunityCreationDraft();
    const closingEvents = this.boards.ui.closeEvents();
    this.boards.ui.shieldImmediately();
    await closingEvents;
    await locking;
    await this.router.navigateByUrl('/login', {replaceUrl: true});
  }
}
