import {reportError} from '@core/services/report-error';
import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { BreakpointObserver } from '@angular/cdk/layout';
import {
  Component,
  afterNextRender,
  afterRenderEffect,
  ElementRef,
  TemplateRef,
  Injector,
  PendingTasks,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowLeft,
  lucideBan,
  lucideCalendarDays,
  lucideCalendarArrowDown,
  lucideCalendarArrowUp,
  lucideCheckCheck,
  lucideCirclePlus,
  lucideImages,
  lucideLink,
  lucideListOrdered,
  lucideMessageCircle,
  lucideSettings2,
  lucidePlus,
  lucideRefreshCw,
  lucideSave,
  lucideTrash2,
  lucideTrendingDown,
  lucideTrendingUp,
  lucideUserCheck,
  lucideUserPlus,
  lucideX,
} from '@ng-icons/lucide';
import { ActivatedRoute, NavigationEnd, NavigationStart, Router, RouterLink } from '@angular/router';
import type { BrnDialogState } from '@spartan-ng/brain/dialog';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import {StoryPickerDialog} from '@shared/components/story-picker/story-picker.component';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import {HeaderContent} from '@shared/layout/header/header-content.service';
import {DiscoverySearch} from '@shared/components/discovery-search/discovery-search';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import {AppNotificationService} from '@core/services/app-notification.service';
import { map } from 'rxjs';
import {
  FollowService,
  UserFollowListItem,
  type UserFollowRelationshipChange,
  UserFollowSummary,
} from '@core/services/follow.service';
import {
  type UserID,
  type UserProfileRole,
  UserProfileTheme,
  UserService,
} from '@core/services/user.service';
import { LoginService } from '@core/services/login.service';
import { ApiError, ApiService } from '@core/services/api.service';
import {ContributionService, type ContributionSummary, type ContributionBreakdown, type ContributionCategory} from '@core/services/contribution.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import type { EpochSecond } from '@core/types/datetime.types';
import { profileWallpaper } from '@core/utils/profile-wallpaper';
import { BlockService } from '@core/services/block.service';
import { ChannelService } from '@core/services/channel.service';
import { AppTitleStrategy } from '@core/services/app-title.strategy';
import { RealtimeService } from '@core/services/realtime.service';
import { PostService } from '@core/services/posts/post.service';
import { toUUID, toUUIDv7 } from '@core/utils/uuid.utils';
import { ChannelDisplayComponent } from '@shared/components/channel-display/channel-display';
import { UserDisplayComponent } from '@shared/components/user-display/user-display';
import { lucideUserQuestionMark } from '@shared/components/user-display/user-question-mark';
import { Skeleton } from '@shared/components/skeleton/skeleton';
import {ProfileSkeleton} from './profile-skeleton';
import { HlmTooltipBehavior, HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import {
  ProfilePostsComponent,
  PROFILE_POST_PAGE_SIZE,
  type ProfilePostSortOption,
} from '@shared/components/profile-posts/profile-posts';

interface ProfileHeaderDetails {
  followers?: number;
  following?: number;
}

type ProfileContentTab = 'chat' | 'posts';
type FollowListTab = 'followers' | 'following';

const PROFILE_TAB_QUERY_PARAM = 'tab';
const FOLLOW_TAB_QUERY_PARAM = 'followTab';
const COMPACT_PROFILE_HEADER_QUERY = '(max-width: 36rem)';
const PROFILE_POST_SORT_LABELS: Readonly<Record<ProfilePostSortOption, string>> = {
  curated: 'Curated',
  newest: 'Newest',
  oldest: 'Oldest',
  'most-reactions': 'Most Reactions',
  'least-reactions': 'Least Reactions',
};
const PROFILE_POST_SORT_ICONS: Readonly<Record<ProfilePostSortOption, string>> = {
  curated: 'lucideListOrdered',
  newest: 'lucideCalendarArrowDown',
  oldest: 'lucideCalendarArrowUp',
  'most-reactions': 'lucideTrendingUp',
  'least-reactions': 'lucideTrendingDown',
};

interface FollowListState {
  readonly items: readonly UserFollowListItem[];
  readonly cursor: string | null;
  readonly loaded: boolean;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: boolean;
}

const EMPTY_FOLLOW_LIST: FollowListState = {
  items: [],
  cursor: null,
  loaded: false,
  loading: false,
  loadingMore: false,
  error: false,
};

const DEFAULT_PROFILE_THEME: UserProfileTheme = {
  accentColor: 'var(--foreground)',
  secondaryAccentColor: 'var(--muted-foreground)',
  pageBackgroundColor: 'var(--background)',
  pageBackgroundPosition: 'center center',
  pageBackgroundSize: 'auto',
  pageBackgroundOverlay: 'none',
  contentBackground: 'none',
};

@Component({
  selector: 'user-profile',
  templateUrl: './user-profile.html',
  styleUrl: './user-profile.css',
  host: {
    '(window:beforeunload)': 'onBeforeUnload($event)',
  },
  imports: [
    HlmTooltipImports,
    NotificationSeenDirective,
    DecimalPipe,
    NgTemplateOutlet,
    NgIcon,
    RouterLink,
    UserDisplayComponent,
    ChannelDisplayComponent,
    ProfilePostsComponent,
    HlmBadgeImports,
    HlmAlertDialogImports,
    HlmButtonImports,
    HlmDialogImports,
    HlmDropdownMenuImports,
    StoryPickerDialog,
    HlmEmptyImports,
    HlmProgressImports,
    HlmSpinnerImports,
    HlmTabsImports,
    DiscoverySearch,
    Skeleton,
    ProfileSkeleton,
  ],
  providers: [
    provideIcons({
  lucideArrowLeft,
      lucideBan,
      lucideCalendarDays,
      lucideCalendarArrowDown,
      lucideCalendarArrowUp,
      lucideCheckCheck,
      lucideCirclePlus,
      lucideImages,
      lucideLink,
      lucideListOrdered,
      lucideMessageCircle,
      lucideSettings2,
      lucidePlus,
      lucideRefreshCw,
      lucideSave,
      lucideTrash2,
      lucideTrendingDown,
      lucideTrendingUp,
      lucideUserCheck,
      lucideUserPlus,
      lucideUserQuestionMark,
      lucideX,
    }),
  ],
})
export class UserProfileComponent {
  private readonly headerContent = inject(HeaderContent);
  private readonly linkSearchTemplate = viewChild.required<TemplateRef<unknown>>('profileLinkSearch');
  protected openPublicSearch(query: string): void {
    void this.router.navigate(['/community-hub'], {queryParams: {q: query}});
  }

  protected readonly copyingProfileLink = signal(false);

  protected async copyProfileLink(): Promise<void> {
    if (this.copyingProfileLink() || !this.isOwnProfile()) return;
    this.copyingProfileLink.set(true);
    try {
      const {link} = await this.apiService.get<{link: string}>('/users/me/link');
      await navigator.clipboard.writeText(link);
      this.appNotifications.sendAppNotification({level: 'success', message: 'Profile link copied.'});
    } catch (error) {
      reportError(error, 'copy_profile_link');
      this.appNotifications.sendAppNotification({level: 'error', message: 'Unable to copy your profile link. Please try again.'});
    } finally {
      this.copyingProfileLink.set(false);
    }
  }

  private readonly appNotifications = inject(AppNotificationService);
  readonly profilePosts = viewChild(ProfilePostsComponent);

  private readonly pendingTasks = inject(PendingTasks);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly breakpointObserver = inject(BreakpointObserver);
  private readonly destroyRef = inject(DestroyRef);
  private readonly userService = inject(UserService);
  private readonly loginService = inject(LoginService);
  private readonly apiService = inject(ApiService);
  private readonly contributionService = inject(ContributionService);
  private readonly followService = inject(FollowService);
  private readonly blockService = inject(BlockService);
  private readonly appTitle = inject(AppTitleStrategy);
  private readonly realtimeService = inject(RealtimeService);
  private readonly postsService = inject(PostService);
  readonly channelService = inject(ChannelService);
  private profileLoadSequence = 0;
  private followLoadSequence = 0;
  private profileRealtimeReconciliationRequired = false;
  private profileReconciliation?: Promise<void>;
  private profileReconcileAgain = false;
  private readonly followListLoadSequence: Record<FollowListTab, number> = {
    followers: 0,
    following: 0,
  };
  private readonly followTabQueryParam = signal<FollowListTab | undefined>(undefined);
  private navigationDecision?: (allow: boolean) => void;

  private readonly requestedProfileTab = signal<ProfileContentTab>('posts');
  readonly activeProfileTab = computed<ProfileContentTab>(() =>
    this.requestedProfileTab() === 'chat' && this.showProfileChat() ? 'chat' : 'posts',
  );
  readonly profileTabTransitionEnabled = signal(false);
  readonly postsHeaderCollapsed = signal(false);
  private readonly profileScroller = viewChild<ElementRef<HTMLElement>>('profileScroller');
  private readonly profileTooltips = viewChildren(HlmTooltipBehavior);
  private readonly expandedProfileHeader = viewChild<ElementRef<HTMLElement>>('expandedProfileHeader');
  private readonly profileTabsBar = viewChild<ElementRef<HTMLElement>>('profileTabsBar');
  private expandedTabsHeight = 0;
  private readonly sizePostGrid = afterRenderEffect((onCleanup) => {
    const scroller = this.profileScroller()?.nativeElement;
    const header = this.expandedProfileHeader()?.nativeElement;
    const tabs = this.profileTabsBar()?.nativeElement;
    const collapsed = this.postsHeaderCollapsed();
    if (!scroller || !header || !tabs || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      if (!scroller.clientHeight) return;
      if (!collapsed) this.expandedTabsHeight = tabs.offsetHeight;
      const gap = parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.2;
      const available = scroller.clientHeight - header.offsetHeight - this.expandedTabsHeight;
      const targetRows = available < 480 ? 1.5 : 2.25;
      const rowGaps = Math.ceil(targetRows) - 1;
      const targetWidth = Math.max(1, (available - rowGaps * gap) / targetRows) * 3 / 4;
      const width = tabs.offsetWidth;
      // Fit the target portrait rows using whole columns, without tiny desktop tiles.
      const columns = Math.max(3, Math.min(
        Math.round((width + gap) / (targetWidth + gap)),
        Math.floor((width + gap) / (120 + gap)),
      ));
      scroller.style.setProperty('--profile-post-columns', String(columns));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    observer.observe(header);
    observer.observe(tabs);
    measure();
    onCleanup(() => observer.disconnect());
  });

  onProfileScroll(): void {
    const scroller = this.profileScroller()?.nativeElement;
    const header = this.expandedProfileHeader()?.nativeElement;
    this.postsHeaderCollapsed.set(this.activeProfileTab() === 'posts' && !!scroller && !!header
      && scroller.scrollTop >= header.offsetHeight);
  }

  private readonly resetProfileScroll = effect(() => {
    this.activeProfileTab();
    this.userID();
    const scroller = this.profileScroller()?.nativeElement;
    if (scroller) scroller.scrollTop = 0;
    this.postsHeaderCollapsed.set(false);
  });
  readonly selectedProfileMessageID = signal<string | undefined>(undefined);
  readonly markProfileChatReadPending = signal(false);
  readonly postCount = computed(() => this.profilePosts()?.postCount());
  readonly postUploadActive = computed(
    () => this.profilePosts()?.postUploadActive() ?? false,
  );
  readonly postReordering = computed(
    () => {
      const posts = this.profilePosts();
      return posts ? posts.reordering() || posts.preparingReorder() : false;
    },
  );
  readonly savingPostOrder = computed(
    () => this.profilePosts()?.savingReorder() ?? false,
  );
  readonly preparingPostOrder = computed(
    () => this.profilePosts()?.preparingReorder() ?? false,
  );
  readonly canReorderPosts = computed(
    () => this.isOwnProfile(),
  );
  readonly postSortOption = computed<ProfilePostSortOption>(
    () => this.profilePosts()?.sortOption() ?? 'curated',
  );
  readonly postSortLabel = computed(
    () => PROFILE_POST_SORT_LABELS[this.postSortOption()],
  );
  readonly postSortIcon = computed(
    () => PROFILE_POST_SORT_ICONS[this.postSortOption()],
  );
  readonly followSummary = signal<UserFollowSummary | undefined>(undefined);
  readonly contributionSummary = signal<ContributionSummary | undefined>(undefined);
  readonly contributionLoading = signal(false);
  readonly contributionError = signal(false);
  readonly contributionDialogState = signal<BrnDialogState>('closed');
  readonly contributionCategory = signal<ContributionCategory | null>(null);
  readonly contributionBreakdown = signal<ContributionBreakdown | undefined>(undefined);
  readonly contributionBreakdownLoading = signal(false);
  readonly contributionBreakdownError = signal(false);
  private readonly communityPresentation = inject(PrototypeCoordinator);
  private readonly failedContributionAvatars = signal<ReadonlySet<string>>(new Set());
  private readonly contributionAvatars = computed(() => new Map(this.communityPresentation.communities()
    .map(community => [community.community_id, community.avatar_url ?? null])));
  contributionCommunityAvatar(id: string): string | null {
    const image = this.contributionAvatars().get(id);
    return image && !this.failedContributionAvatars().has(image) ? image : null;
  }
  contributionAvatarFailed(image: string): void {
    this.failedContributionAvatars.update(current => new Set(current).add(image));
  }
  readonly contributionCategories: readonly {id: ContributionCategory; label: string}[] = [
    {id:'messages', label:'Messages'}, {id:'reactions', label:'Reactions'}, {id:'posts', label:'Posts'},
    {id:'total', label:'Total contributions'},
  ];
  readonly contributionCategoryLabel = computed(() => this.contributionCategories.find(item => item.id === this.contributionCategory())?.label ?? 'Contributions');
  readonly contributionDetail = computed(() => {
    if (this.isOwnProfile()) return this.contributionBreakdown();
    const summary = this.contributionSummary();
    return summary ? {communities: [], other: summary, total: summary} : undefined;
  });
  private readonly contributionInjector = inject(Injector);
  private readonly contributionBack = viewChild<ElementRef<HTMLButtonElement>>('contributionBack');
  private readonly contributionRows = viewChild<ElementRef<HTMLElement>>('contributionRows');
  setContributionDialogState(state: BrnDialogState): void {
    this.contributionDialogState.set(state);
    if (state === 'closed') this.contributionCategory.set(null);
  }
  openContributionCategory(category: ContributionCategory): void {
    this.contributionCategory.set(category);
    afterNextRender(() => this.contributionBack()?.nativeElement.focus(), {injector:this.contributionInjector});
  }
  backToContributions(): void {
    const category = this.contributionCategory();
    this.contributionCategory.set(null);
    afterNextRender(() => this.contributionRows()?.nativeElement.querySelector<HTMLButtonElement>(`[data-contribution-category="${category}"]`)?.focus(), {injector:this.contributionInjector});
  }
  private readonly contributionRefresh = signal(0);
  retryContributions(): void { this.contributionRefresh.update(value => value + 1); }
  readonly followMutationPending = signal(false);
  readonly followRemovalsPending = signal<ReadonlySet<UserID>>(new Set());
  readonly blockMutationPending = signal(false);
  readonly blockDialogState = signal<BrnDialogState>('closed');
  readonly navigationWarningState = signal<BrnDialogState>('closed');
  readonly profilePrivate = signal(false);
  readonly profileLoading = signal(true);
  readonly profileNotFound = signal(false);
  readonly profileUnavailable = signal(false);
  private readonly profileRetry = signal(0);

  retryProfile(): void { this.profileRetry.update(value => value + 1); }
  readonly followDialogState = signal<BrnDialogState>('closed');
  readonly activeFollowTab = signal<FollowListTab>('followers');
  private readonly requestPages = {
    followers: signal(EMPTY_FOLLOW_LIST),
    following: signal(EMPTY_FOLLOW_LIST),
  };
  readonly requests = computed(() => this.requestPages[this.activeFollowTab()]());
  readonly decidingRequest = signal<UserID | null>(null);
  private requestSequence = 0;
  readonly followLists = signal<Record<FollowListTab, FollowListState>>({
    followers: { ...EMPTY_FOLLOW_LIST },
    following: { ...EMPTY_FOLLOW_LIST },
  });
  private readonly followContinuation = viewChild<ElementRef<HTMLElement>>('followContinuation');
  private readonly observeFollowContinuation = afterRenderEffect(onCleanup => {
    const tab = this.activeFollowTab();
    const cursor = this.followList(tab).cursor;
    const target = this.followContinuation()?.nativeElement;
    if (!target || !cursor || this.followDialogState() !== 'open' || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && this.followContinuation()?.nativeElement === target
          && this.activeFollowTab() === tab && this.followList(tab).cursor === cursor && this.followDialogState() === 'open') {
        this.loadMoreFollows(tab);
      }
    }, {root: target.closest('.follow-list-panel'), rootMargin: '0px 0px 96px'});
    observer.observe(target);
    onCleanup(() => observer.disconnect());
  });
  readonly followLoadingPlaceholders = [0, 1, 2, 3, 4];
  readonly followLoadingMorePlaceholders = [0, 1];
  readonly userID = toSignal(
    this.route.paramMap.pipe(map((params) => params.get('userID') ?? '')),
    { initialValue: '' },
  );
  readonly compactProfileHeader = toSignal(
    this.breakpointObserver.observe(COMPACT_PROFILE_HEADER_QUERY).pipe(
      map(({ matches }) => matches),
    ),
    { initialValue: false },
  );
  readonly profileAvatarSize = computed(
    () => this.compactProfileHeader() ? 64 : 96,
  );
  readonly profileDisplayNameSize = computed(() =>
    this.compactProfileHeader() ? 'text-xl' : 'text-3xl',
  );
  readonly profileTabIconSize = computed(
    () => this.compactProfileHeader() ? '20' : '16',
  );

  constructor() {
    effect(onCleanup => {
      const template = this.linkSearchTemplate();
      this.headerContent.search.set(template);
      onCleanup(() => {
        if (this.headerContent.search() === template) this.headerContent.search.set(null);
      });
    });
    // Detaching preserves the post tiles, but the browser resets their scroll container.
    let detached = false;
    let scrollTop = 0;
    this.router.events.pipe(takeUntilDestroyed()).subscribe(event => {
      if (event instanceof NavigationStart && !detached) {
        for (const tooltip of this.profileTooltips()) tooltip.dismissForNavigation();
        scrollTop = this.profileScroller()?.nativeElement.scrollTop ?? 0;
      }
      if (!(event instanceof NavigationEnd)) return;
      const active = this.router.routerState.root.firstChild === this.route;
      if (!active && !detached && this.headerContent.search() === this.linkSearchTemplate()) {
        this.headerContent.search.set(null);
      }
      if (active && detached) {
        this.headerContent.search.set(this.linkSearchTemplate());
        const scroller = this.profileScroller()?.nativeElement;
        if (scroller) scroller.scrollTop = scrollTop;
      }
      detached = !active;
    });
    this.realtimeService.onEvent('profile.account.changed').pipe(takeUntilDestroyed()).subscribe(event => {
      if (event.channelID && event.channelID === this.profileChat()?.channelID) {
        void this.reconcileViewedProfile();
        this.retryContributions();
      }
    });
    this.realtimeService.onEvent<{userID?: string}>('contributions.changed').pipe(takeUntilDestroyed()).subscribe(event => {
      if (event.payload.userID === this.validUserID()) this.retryContributions();
    });
    this.realtimeService.onEvent<{userID?: string}>('profile.posts.changed').pipe(takeUntilDestroyed()).subscribe(event => {
      if (event.payload.userID === this.validUserID()) this.retryContributions();
    });

    this.followService.relationshipChanges
      .pipe(takeUntilDestroyed())
      .subscribe((change) => this.applyFollowRelationshipChange(change));

    this.realtimeService.connectionClosed
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        this.profileRealtimeReconciliationRequired = true;
      });
    this.realtimeService.connectionOpened
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        if (!this.profileRealtimeReconciliationRequired) {
          return;
        }
        this.profileRealtimeReconciliationRequired = false;
        void this.reconcileViewedProfile();
      });

    this.route.queryParamMap
      .pipe(takeUntilDestroyed())
      .subscribe((queryParams) => {
        const selectedMessage = queryParams.get('selectedMessageID');
        try { this.selectedProfileMessageID.set(selectedMessage ? toUUIDv7(selectedMessage) : undefined); }
        catch (caughtError) {reportError(caughtError,'user-profile.ts:392'); this.selectedProfileMessageID.set(undefined); }
        const rawProfileTab = queryParams.get(PROFILE_TAB_QUERY_PARAM);
        const requestedProfileTab = this.toProfileContentTab(rawProfileTab);
        const profileTab = this.postReordering() ? 'posts' : requestedProfileTab;
        const rawFollowTab = queryParams.get(FOLLOW_TAB_QUERY_PARAM);
        const followTab = this.toFollowListTab(rawFollowTab);

        this.requestedProfileTab.set(profileTab);
        this.followTabQueryParam.set(followTab);

        if (followTab) {
          this.activeFollowTab.set(followTab);
          this.followDialogState.set('open');
        } else {
          this.followDialogState.set('closed');
        }

        const normalizedQueryParams: Record<string, string | null> = {};
        // A missing tab already means posts. Replacing the URL here cancels the incoming view transition.
        if (rawProfileTab !== null && rawProfileTab !== profileTab) {
          normalizedQueryParams[PROFILE_TAB_QUERY_PARAM] = profileTab;
        }
        if (rawFollowTab !== null && !followTab) {
          normalizedQueryParams[FOLLOW_TAB_QUERY_PARAM] = null;
        }

        if (Object.keys(normalizedQueryParams).length > 0) {
          void this.updateProfileQueryParams(normalizedQueryParams, true);
        }
      });
  }

  readonly validUserID = computed(() => {
    const userID = this.userID();

    if (!userID) {
      return undefined;
    }

    const resolved = this.resolvedProfile();
    return resolved?.route === userID ? toUUID(resolved.id) : undefined;
  });
  private readonly resolvedProfile = signal<{route: string; id: string; session: ReturnType<ApiService['sessionToken']>} | undefined>(undefined);
  private readonly resolvingProfile = signal(false);
  // A cached name can preview the header, never authorize profile access.
  readonly loadingUserID = computed(() => {
    if (this.validUserID()) return this.blockedByMe() ? undefined : this.user()?.userID;
    if (!this.resolvingProfile() || !this.loginService.authenticated()) return undefined;
    const username = this.userID()?.toLowerCase();
    if (!username) return undefined;
    const matches = this.userService.users().filter(user => user.username === username);
    const id = matches.length === 1 ? matches[0].userID : undefined;
    return id && !this.blockService.isInteractionBlocked(id) ? id : undefined;
  });
  private readonly routeResolutionFailed = signal(false);
  private readonly resolveUsername = effect(onCleanup => {
    const route = this.userID();
    this.profileRetry();
    if (!this.loginService.authenticated()) return;
    const session = this.apiService.sessionToken();
    const previous = untracked(this.resolvedProfile);
    // Retain the editor during revalidation after a focus unlock.
    if (previous?.route !== route || previous?.session !== session) this.resolvedProfile.set(undefined);
    let active = true;
    onCleanup(() => {active = false;});
    this.resolvingProfile.set(true);
    this.routeResolutionFailed.set(false);
    this.profileNotFound.set(false);
    void untracked(() => this.pendingTasks.run(async () => {
      try {
        const id = await this.userService.resolveProfileUsername(route);
        if (!active) return;
        this.resolvedProfile.set(id ? {route, id, session} : undefined);
        this.profileNotFound.set(!id);
      } catch (error) {
        if (!active) return;
        this.resolvedProfile.set(undefined);
        reportError(error, 'profile-username');
        this.routeResolutionFailed.set(true);
      } finally {
        if (active) this.resolvingProfile.set(false);
      }
    }));
  });

  readonly user = computed(() => {
    const userID = this.validUserID();

    if (!userID) {
      return undefined;
    }

    return this.userService.getUserByID(userID);
  });

  private readonly watchViewedProfile = effect((onCleanup) => {
    const userID = this.validUserID();
    this.realtimeService.setViewedProfile(userID);
    onCleanup(() => {
      if (userID) {
        this.realtimeService.clearViewedProfile(userID);
      }
    });
  });

  private readonly updateDocumentTitle = effect(() => {
    const user = this.user();
    if (this.profileNotFound()) {
      this.appTitle.setPageTitle('User not found');
      return;
    }
    this.appTitle.setPageTitle(
      user?.displayName?.trim()
      || (user?.username ? `@${user.username}` : 'Profile'),
    );
  });

  readonly isOwnProfile = computed(() => {
    const profileUserID = this.validUserID();
    return profileUserID !== undefined && this.userService.myUser()?.userID === profileUserID;
  });

  private readonly verifiedChatOwner = signal<UserID | undefined>(undefined);
  readonly showProfileChat = computed(() => this.isOwnProfile() || !!this.profileChat());
  readonly profileChat = computed(() => {
    const profileUserID = this.validUserID();
    if (!this.isOwnProfile() && this.verifiedChatOwner() !== profileUserID) return undefined;
    return profileUserID
      ? this.channelService.profileChatChannels().find(
        channel => channel.profileUserID === profileUserID
      )
      : undefined;
  });

  readonly activeProfileChat = computed(() =>
    this.activeProfileTab() === 'chat' ? this.profileChat() : undefined,
  );

  readonly profileChatUnreadCount = computed(() => {
    const profileChat = this.profileChat();
    return profileChat
      ? this.channelService.unreadCountForChannel(profileChat.channelID)
      : 0;
  });

  readonly profileChatTabAriaLabel = computed(() => {
    const unreadCount = this.profileChatUnreadCount();
    if (unreadCount === 0) {
      return 'Chat';
    }

    return `Chat, ${unreadCount} unread ${unreadCount === 1 ? 'message' : 'messages'}`;
  });

  private readonly loadProfileChat = effect((onCleanup) => {
    const profileUserID = this.validUserID();
    this.apiService.sessionToken();
    if (!profileUserID || !this.loginService.authenticated() || this.profilePrivate()) {
      return;
    }
    // Never open a cached visitor channel before rechecking its current policy.
    let current = true;
    onCleanup(() => {
      current = false;
      this.verifiedChatOwner.set(undefined);
    });
    untracked(() => void this.loadOrProvisionProfileChat(profileUserID, () => current));
  });

  private readonly profileWatchChannel = computed(() => this.loginService.authenticated() && !this.profilePrivate()
    ? this.profileChat()?.channelID : undefined);

  private readonly watchProfileChanges = effect((onCleanup) => {
    this.apiService.sessionToken();
    const channelID = this.profileWatchChannel();
    this.realtimeService.setProfileChannel(channelID);
    onCleanup(() => this.realtimeService.setProfileChannel(undefined));
  });

  private readonly selectVisibleProfileChat = effect(() => {
    const profileChat = this.profileChat();
    if (this.activeProfileTab() === 'chat' && profileChat) {
      this.channelService.setSelectedChannel(profileChat);
    } else if (this.channelService.selectedChannel()?.kind === 'profile_chat') {
      this.channelService.clearSelectedChannel();
    }
  });

  private async loadOrProvisionProfileChat(profileUserID: UserID, current: () => boolean): Promise<void> {
    const session = this.apiService.sessionToken();
    const channels = await this.channelService.loadChannelsFromApi({
      kind: 'profile_chat',
      profileUserID
    }).catch((caughtError) => {reportError(caughtError,'user-profile.ts:529');return [];});

    if (
      !current() || session !== this.apiService.sessionToken() || profileUserID !== this.validUserID()
    ) return;
    if (channels.length > 0) {
      this.verifiedChatOwner.set(profileUserID);
      return;
    }
    if (!this.isOwnProfile()) {
      return;
    }

    try {
      await this.channelService.createChannelInApi({
        kind: 'profile_chat',
        profileUserID,
        name: `${this.user()?.displayName ?? this.user()?.username ?? 'Profile'} Chat`,
        restricted: false
      });
    } catch (caughtError) {reportError(caughtError,'user-profile.ts:549');
      await this.channelService.loadChannelsFromApi({
        kind: 'profile_chat',
        profileUserID
      }).catch((caughtError) => {reportError(caughtError,'user-profile.ts:550');return [];});
    }
  }

  openDirectMessages(): void {
    const recipient = this.validUserID();
    if (recipient) void this.router.navigate(['/a/dm'], {queryParams: {recipient}});
  }

  openPostComposer(): void {
    this.profilePosts()?.openComposer();
  }

  savePostOrder(): void {
    void this.profilePosts()?.saveReordering();
  }

  cancelPostOrder(): void {
    this.profilePosts()?.cancelReordering();
  }

  canDeactivate(): boolean | Promise<boolean> {
    if (!this.postReordering()) return true;
    this.navigationWarningState.set('open');
    return new Promise<boolean>((resolve) => {
      this.navigationDecision?.(false);
      this.navigationDecision = resolve;
    });
  }

  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (!this.postReordering()) return;
    event.preventDefault();
    event.returnValue = '';
  }

  onNavigationWarningStateChanged(state: BrnDialogState): void {
    this.navigationWarningState.set(state);
    if (state === 'closed' && this.navigationDecision) {
      this.resolveNavigation(false);
    }
  }

  keepReordering(): void {
    this.resolveNavigation(false);
  }

  discardPostOrderAndLeave(): void {
    this.profilePosts()?.cancelReordering();
    this.resolveNavigation(true);
  }

  async savePostOrderAndLeave(): Promise<void> {
    if (await this.profilePosts()?.saveReordering()) {
      this.resolveNavigation(true);
    }
  }

  private resolveNavigation(allow: boolean): void {
    const resolve = this.navigationDecision;
    this.navigationDecision = undefined;
    this.navigationWarningState.set('closed');
    resolve?.(allow);
  }

  setPostSortOption(option: ProfilePostSortOption): void {
    this.profilePosts()?.setSortOption(option);
  }

  readonly blockedByMe = computed(() => {
    const userID = this.validUserID();
    return !!userID && this.blockService.isBlockedByMe(userID);
  });

  private readonly applyProfileBlockStatus = effect(() => {
    const userID = this.validUserID();
    if (!userID || this.isOwnProfile()) {
      return;
    }
    const status = this.blockService.statusFor(userID);
    if (!status) {
      return;
    }
    this.postsService.invalidateProfilePosts(userID);
    this.profilePrivate.set(status.interactionBlocked);
    if (status.interactionBlocked) {
      this.userService.removeUser(userID);
    } else {
      untracked(() => this.preloadProfilePosts(userID));
    }
  });

  private preloadProfilePosts(userID: string): void {
    // Start only after access checks and cache invalidation. The grid joins
    // the same request and owns the error and retry UI.
    if (this.profileLoading() && this.activeProfileTab() === 'posts') {
      void this.postsService.list(userID, {limit: PROFILE_POST_PAGE_SIZE, sort: 'curated', direction: 'asc'}).catch(() => {});
    }
  }
  private loadedProfileAccessKey: string | null = null;

  private readonly loadProfileAccess = effect(() => {
    this.profileRetry();
    const userID = this.validUserID();
    const ownProfile = this.isOwnProfile();
    const authenticated = this.loginService.authenticated();
    const session = this.apiService.sessionToken();
    const sequence = ++this.profileLoadSequence;
    // Focus lock conceals the retained page; it must not destroy its editors.
    if (!authenticated) return;
    const accessKey = `${session}:${userID}`;
    if (this.loadedProfileAccessKey !== accessKey) {
      this.profileLoading.set(true);
      this.profilePrivate.set(false);
      this.profileUnavailable.set(false);
    }
    if (!userID) {
      this.profileLoading.set(this.resolvingProfile());
      this.profileUnavailable.set(this.routeResolutionFailed());
      return;
    }
    void untracked(() => this.pendingTasks.run(async () => {
      try {
        if (!ownProfile) {
          const status = await this.blockService.getBlockStatus(userID);
          if (sequence !== this.profileLoadSequence || session !== this.apiService.sessionToken()) return;
          if (status.interactionBlocked) {
            this.profilePrivate.set(true);
            this.userService.removeUser(userID);
            return;
          }
        }
        if (ownProfile) this.preloadProfilePosts(userID);
        await this.userService.getUserProfile(userID);
        if (sequence === this.profileLoadSequence && session === this.apiService.sessionToken()) {
          this.loadedProfileAccessKey = accessKey;
          this.profilePrivate.set(false);
          this.profileUnavailable.set(false);
        }
      } catch (error) {reportError(error,'user-profile.ts:671');
        if (sequence === this.profileLoadSequence && session === this.apiService.sessionToken()) {
          this.loadedProfileAccessKey = null;
          const denied = !ownProfile && error instanceof ApiError && error.status === 403;
          this.profilePrivate.set(denied);
          const missing = error instanceof ApiError && error.status === 404;
          this.profileNotFound.set(missing);
          this.profileUnavailable.set(!denied && !missing);
        }
      } finally {
        if (sequence === this.profileLoadSequence && session === this.apiService.sessionToken()) {
          this.profileLoading.set(false);
        }
      }
    }));
  });

  readonly joinDate = computed(() => {
    const user = this.user();
    if (!user) return undefined;
    let creationTimestamp = user.creationTimestamp;
    // Older Hosts only supplied account registration in the community roster.
    if (creationTimestamp == null) {
      const member = this.communityPresentation.communityRealtime().find(row =>
        !row.departed && (row.account_profile_id ?? row.identity_id) === user.userID && row.registered_at_ms != null);
      if (!member?.registered_at_ms) return undefined;
      creationTimestamp = Math.floor(member.registered_at_ms / 1000) as EpochSecond;
    }

    return {
      display: this.userService.userCreationTimestampToDisplay(creationTimestamp, {
        month: 'long',
        year: 'numeric',
      }),
      iso: this.userService.userCreationTimestampToISO(creationTimestamp),
    };
  });

  readonly description = computed(() => this.user()?.description ?? '');
  readonly roles = computed<readonly UserProfileRole[]>(() => this.user()?.roles ?? []);

  readonly profileDetails = computed<ProfileHeaderDetails>(() => ({
    followers: this.followSummary()?.followerCount,
    following: this.followSummary()?.followingCount,
  }));

  private readonly loadFollowSummary = effect(() => {
    const session = this.apiService.sessionToken();
    const authenticated = this.loginService.authenticated();
    const userID = this.validUserID();
    const own = this.isOwnProfile();
    if (own) this.followService.ownFollowRevision();
    // Delivery acknowledgements can restore remote access after local unblock.
    if (userID) this.blockService.statusFor(userID);
    const privateProfile = this.profilePrivate();
    const sequence = ++this.followLoadSequence;
    this.followSummary.set(
      authenticated && userID ? this.followService.getCachedFollowSummary(userID) : undefined,
    );
    this.resetFollowLists();

    if (!authenticated || !userID || privateProfile) {
      return;
    }

    const load = own ? this.followService.getFollowSummary(userID, {force: true}) : this.followService.getFollowSummary(userID);
    void load.then(
      (summary) => {
        if (session === this.apiService.sessionToken() && sequence === this.followLoadSequence) {
          this.followSummary.set(summary);
        }
      },
      () => {
        if (session === this.apiService.sessionToken() && sequence === this.followLoadSequence) {
          this.appNotifications.sendAppNotification({level: 'error', message: 'Unable to load follow details.'});
        }
      },
    );
  });

  private readonly loadContributionSummary = effect(onCleanup => {
    const session = this.apiService.sessionToken();
    const authenticated = this.loginService.authenticated();
    const userID = this.validUserID();
    const own = this.isOwnProfile();
    const privateProfile = this.profilePrivate();
    this.contributionRefresh();
    let active = true;
    onCleanup(() => { active = false; });
    this.contributionSummary.set(undefined);
    this.contributionError.set(false);
    this.contributionLoading.set(false);
    if (!authenticated || !userID || privateProfile) {
      this.contributionDialogState.set('closed');
      return;
    }
    this.contributionLoading.set(true);
    const current = () => active && session === this.apiService.sessionToken();
    void this.contributionService.getSummary(userID, own).then(summary => {
      if (current()) this.contributionSummary.set(summary);
    }, () => {
      if (current()) this.contributionError.set(true);
    }).finally(() => {
      if (current()) this.contributionLoading.set(false);
    });
  });

  private readonly loadContributionBreakdown = effect(onCleanup => {
    const session = this.apiService.sessionToken();
    const userID = this.validUserID();
    const own = this.isOwnProfile();
    const opened = this.contributionDialogState() === 'open';
    const authenticated = this.loginService.authenticated();
    this.contributionRefresh();
    let active = true;
    onCleanup(() => { active = false; });
    this.contributionBreakdown.set(undefined);
    this.failedContributionAvatars.set(new Set());
    this.contributionBreakdownError.set(false);
    this.contributionBreakdownLoading.set(false);
    if (!opened) this.contributionCategory.set(null);
    if (!opened || !own || !authenticated || !userID) return;
    this.contributionBreakdownLoading.set(true);
    void this.contributionService.getBreakdown().then(detail => {
      if (active && session === this.apiService.sessionToken()) {
        this.contributionBreakdown.set(detail);
        this.contributionSummary.set({...detail.total, visibility:'all'});
      }
    }, () => {
      if (active) this.contributionBreakdownError.set(true);
    }).finally(() => {
      if (active) this.contributionBreakdownLoading.set(false);
    });
  });

  private readonly loadOpenFollowList = effect(() => {
    this.apiService.sessionToken();
    const authenticated = this.loginService.authenticated();
    const userID = this.validUserID();
    const dialogState = this.followDialogState();
    const tab = this.activeFollowTab();

    if (authenticated && userID && dialogState === 'open') {
      void this.ensureFollowListLoaded(tab);
      if (this.isOwnProfile()) {
        const page = this.requests();
        if (!page.loaded && !page.loading && !page.error) {
          untracked(() => void this.loadRequests(tab));
        }
      }
    }
  });

  readonly profileTheme = computed(() => {
    if (this.profilePrivate()) return DEFAULT_PROFILE_THEME;
    const theme = this.user()?.profileTheme;
    if (theme) return theme;
    // A cached own theme is available before the username lookup completes.
    const own = this.userService.myUser();
    return own?.profileTheme && own.username === this.userID().toLowerCase()
      && (!this.validUserID() || this.isOwnProfile()) ? own.profileTheme : DEFAULT_PROFILE_THEME;
  });

  readonly hasProfileTheme = computed(() => this.profileTheme() !== DEFAULT_PROFILE_THEME);

  readonly profileBackgroundImage = profileWallpaper(() => this.profileTheme().pageBackgroundMediaID);

  private reconcileViewedProfile(): Promise<void> {
    this.profileReconcileAgain = true;
    if (this.profileReconciliation) return this.profileReconciliation;
    this.profileReconciliation = (async () => {
      while (this.profileReconcileAgain && !this.destroyRef.destroyed) {
        this.profileReconcileAgain = false;
        await this.refreshViewedProfile();
      }
    })().finally(() => {
      this.profileReconciliation = undefined;
      if (this.profileReconcileAgain && !this.destroyRef.destroyed) void this.reconcileViewedProfile();
    });
    return this.profileReconciliation;
  }

  private async refreshViewedProfile(): Promise<void> {
    const userID = this.validUserID();
    if (!userID) {
      return;
    }
    const session = this.apiService.sessionToken();
    const channelID = this.profileChat()?.channelID;
    const stale = () => this.destroyRef.destroyed || userID !== this.validUserID() || session !== this.apiService.sessionToken();
    const retry = () => { if (!stale() && channelID) this.realtimeService.reconcileProfileOnNextEvent(channelID); };
    const ownProfile = this.isOwnProfile();
    const [followSummary, blockStatus] = await Promise.all([
      this.followService.getFollowSummary(userID, { force: true }).catch((caughtError) => {reportError(caughtError,'user-profile.ts:873'); retry(); return undefined; }),
      ownProfile
        ? Promise.resolve(undefined)
        : this.blockService.getBlockStatus(userID, { force: true }).catch((caughtError) => {reportError(caughtError,'user-profile.ts:876'); retry(); return undefined; }),
      this.userService.getUserProfile(userID, undefined, {force: true}).catch((caughtError) => {reportError(caughtError,'user-profile.ts:877');return retry();}),
    ]);
    if (stale()) {
      return;
    }
    if (followSummary) {
      this.followSummary.set(followSummary);
      // Catch-up notifications may omit individual relationship changes.
      // Invalidate both tabs and any page requested before this reconciliation.
      this.resetFollowLists();
    }
    if (blockStatus?.interactionBlocked) {
      this.profilePrivate.set(true);
      this.userService.removeUser(userID);
    }
    if (!this.postReordering()) this.profilePosts()?.refresh();
  }

  setActiveProfileTab(tab: ProfileContentTab): void {
    if (this.postReordering() && tab !== 'posts') return;
    if (tab !== this.activeProfileTab()) this.profileTabTransitionEnabled.set(true);
    this.requestedProfileTab.set(tab);
    void this.updateProfileQueryParams({ [PROFILE_TAB_QUERY_PARAM]: tab });
  }

  async markProfileChatRead(): Promise<void> {
    const profileChat = this.profileChat();
    if (
      this.markProfileChatReadPending()
      || !profileChat
      || this.profileChatUnreadCount() === 0
    ) {
      return;
    }

    this.markProfileChatReadPending.set(true);
    try {
      await this.channelService.markChannelReadInApi(
        profileChat.channelID,
        profileChat.latestMessageSequence ?? 0,
      );
    } finally {
      this.markProfileChatReadPending.set(false);
    }
  }

  onProfileMessageSelected(messageID: string | undefined): void {
    this.selectedProfileMessageID.set(messageID);
    void this.updateProfileQueryParams({ selectedMessageID: messageID ?? null }, true);
  }

  onProfileTabActivated(tab: string): void {
    if (this.postReordering()) return;
    const profileTab = this.toProfileContentTab(tab);
    if (tab === profileTab && profileTab !== this.activeProfileTab()) {
      this.setActiveProfileTab(profileTab);
    }
  }

  openFollowList(tab: FollowListTab): void {
    this.activeFollowTab.set(tab);
    this.followTabQueryParam.set(tab);
    this.followDialogState.set('open');
    void this.ensureFollowListLoaded(tab);
    void this.updateProfileQueryParams({ [FOLLOW_TAB_QUERY_PARAM]: tab });
  }

  setActiveFollowTab(tab: FollowListTab): void {
    this.activeFollowTab.set(tab);
    this.followTabQueryParam.set(tab);
    void this.ensureFollowListLoaded(tab);
    void this.updateProfileQueryParams({ [FOLLOW_TAB_QUERY_PARAM]: tab });
  }

  onFollowTabActivated(tab: string): void {
    const followTab = this.toFollowListTab(tab);
    if (followTab && followTab !== this.activeFollowTab()) {
      this.setActiveFollowTab(followTab);
    }
  }

  onFollowDialogStateChanged(state: BrnDialogState): void {
    this.followDialogState.set(state);

    if (state === 'closed' && this.followTabQueryParam()) {
      this.followTabQueryParam.set(undefined);
      void this.updateProfileQueryParams({ [FOLLOW_TAB_QUERY_PARAM]: null });
    }
  }

  followList(tab: FollowListTab): FollowListState {
    return this.followLists()[tab];
  }

  async loadRequests(tab: FollowListTab): Promise<void> {
    const owner = this.validUserID();
    const requests = this.requestPages[tab];
    const page = requests();
    if (!owner || !this.isOwnProfile() || tab !== this.activeFollowTab() || page.loading) return;
    const session = this.apiService.sessionToken();
    const sequence = this.requestSequence;
    const current = () => sequence === this.requestSequence && session === this.apiService.sessionToken()
      && this.isOwnProfile() && owner === this.validUserID();
    requests.set({...page, loading: true, error: false});
    try {
      const result = await this.followService.listRequests(owner, tab, page.cursor ?? undefined);
      if (!current()) return;
      requests.set({...EMPTY_FOLLOW_LIST, loaded: true, cursor: result.cursor,
        items: this.mergeFollowListItems(page.items, result.items)});
      void this.loadMissingFollowProfiles(result.items);
    } catch {
      if (current()) requests.set({...page, error: true});
    }
  }

  async resolveRequest(id: UserID, action: 'approve' | 'reject' | 'cancel'): Promise<void> {
    if (!this.isOwnProfile() || this.decidingRequest() || !this.requests().items.some(item => item.userID === id)) return;
    this.decidingRequest.set(id);
    try {
      await this.followService.resolveRequest(id, action);
    } catch {
      this.appNotifications.sendAppNotification({level:'error', message:'Could not update this follow request. Please try again.'});
    } finally {
      this.decidingRequest.set(null);
    }
  }

  retryFollowList(tab: FollowListTab): void {
    void this.loadFollowList(tab, false);
  }

  loadMoreFollows(tab: FollowListTab): void {
    void this.loadFollowList(tab, true);
  }

  async toggleFollow(): Promise<void> {
    const userID = this.validUserID();
    if (!userID || this.isOwnProfile() || this.profilePrivate() || this.followMutationPending()) {
      return;
    }

    // Ignore an older summary request if it finishes after this mutation.
    this.followLoadSequence += 1;
    this.followMutationPending.set(true);
    try {
      const summary = this.followSummary()?.isFollowing || this.followSummary()?.requestPending
        ? await this.followService.unfollowUser(userID)
        : await this.followService.followUser(userID);
      this.followSummary.set(summary);
      this.profilePosts()?.refresh();
      this.followListLoadSequence.followers += 1;
      this.patchFollowList('followers', { ...EMPTY_FOLLOW_LIST });
    } catch (caughtError) {reportError(caughtError,'user-profile.ts:995');
      this.appNotifications.sendAppNotification({level: 'error', message: 'Unable to update this follow. Please try again.'});
    } finally {
      this.followMutationPending.set(false);
    }
  }

  isFollowRemovalPending(userID: UserID): boolean {
    return this.followRemovalsPending().has(userID);
  }

  async removeFollowEntry(tab: FollowListTab, userID: UserID): Promise<void> {
    const profileUserID = this.validUserID();
    if (
      !profileUserID ||
      !this.isOwnProfile() ||
      this.isFollowRemovalPending(userID)
    ) {
      return;
    }

    this.followRemovalsPending.update((pending) => new Set(pending).add(userID));
    try {
      const summary = tab === 'following'
        ? await this.followService.unfollowUser(userID)
        : await this.followService.removeFollower(userID);
      if (profileUserID !== this.validUserID() || !this.isOwnProfile()) {
        return;
      }

      if (summary.userID === profileUserID) this.followSummary.set(summary);
      this.patchFollowList(tab, {
        items: this.followList(tab).items.filter(item => item.userID !== userID),
      });
      this.appNotifications.sendAppNotification({level: 'success', message: tab === 'following' ? 'Unfollowed.' : 'Follower removed.'});
    } catch (caughtError) {reportError(caughtError,'user-profile.ts:1030');
      this.appNotifications.sendAppNotification({level: 'error', message: tab === 'following'
        ? 'Unable to unfollow this user. Please try again.'
        : 'Unable to remove this follower. Please try again.'});
    } finally {
      this.followRemovalsPending.update((pending) => {
        const nextPending = new Set(pending);
        nextPending.delete(userID);
        return nextPending;
      });
    }
  }

  private applyFollowRelationshipChange(change: UserFollowRelationshipChange): void {
    const profileUserID = this.validUserID();
    if (!profileUserID) {
      return;
    }

    const summary = this.followSummary();
    if (summary) {
      const viewingFollowedUser = profileUserID === change.followedUserID;
      const viewingFollower = profileUserID === change.followerUserID;
      const actingUserOwnsRelationship =
        this.userService.myUser()?.userID === change.followerUserID;
      const postVisibilityChanged =
        viewingFollowedUser
        && actingUserOwnsRelationship
        && summary.isFollowing !== (change.type === 'followed');

      if (viewingFollowedUser || viewingFollower) {
        this.followSummary.set({
          ...summary,
          ...(viewingFollowedUser
            ? { followerCount: change.followedUserFollowerCount }
            : {}),
          ...(viewingFollower
            ? { followingCount: change.followerUserFollowingCount }
            : {}),
          ...(viewingFollowedUser && actingUserOwnsRelationship
            ? { isFollowing: change.type === 'followed' }
            : {}),
        });
      }
      if (postVisibilityChanged) {
        this.profilePosts()?.refresh();
      }
    }

    if (profileUserID === change.followedUserID) {
      this.applyRealtimeFollowListChange('followers', change.followerUserID, change);
    }
    if (profileUserID === change.followerUserID) {
      this.applyRealtimeFollowListChange('following', change.followedUserID, change);
    }
  }

  private applyRealtimeFollowListChange(
    tab: FollowListTab,
    relationshipUserID: UserID,
    change: UserFollowRelationshipChange,
  ): void {
    const list = this.followList(tab);
    if (!list.loaded) {
      return;
    }

    if (change.type === 'followed' && change.followedAt !== undefined) {
      const item: UserFollowListItem = {
        userID: relationshipUserID,
        followedAt: change.followedAt,
      };
      this.patchFollowList(tab, {
        items: this.mergeFollowListItems(list.items, [item]),
      });
      void this.loadMissingFollowProfiles([item]);
      return;
    }

    this.patchFollowList(tab, {
      items: list.items.filter((item) => item.userID !== relationshipUserID),
    });
  }

  openBlockDialog(): void {
    this.blockDialogState.set('open');
  }

  onBlockDialogStateChanged(state: BrnDialogState): void {
    this.blockDialogState.set(state);
  }

  async blockUser(): Promise<void> {
    const userID = this.validUserID();
    if (!userID || this.isOwnProfile() || this.blockMutationPending()) return;
    this.blockMutationPending.set(true);
    try {
      await this.blockService.blockUser(userID);
      this.profilePrivate.set(true);
      this.userService.removeUser(userID);
      this.blockDialogState.set('closed');
      this.appNotifications.sendAppNotification({level: 'success', message: 'User blocked.'});
    } catch (caughtError) {reportError(caughtError,'user-profile.ts:1145');
      this.appNotifications.sendAppNotification({level: 'error', message: 'Unable to block this user. Please try again.'});
    } finally {
      this.blockMutationPending.set(false);
    }
  }

  async unblockUser(): Promise<void> {
    const userID = this.validUserID();
    if (!userID || !this.blockedByMe() || this.blockMutationPending()) return;
    this.blockMutationPending.set(true);
    try {
      const status = await this.blockService.unblockUser(userID);
      this.profilePrivate.set(status.interactionBlocked);
      this.appNotifications.sendAppNotification({level: 'success', message: 'User unblocked.'});
    } catch (caughtError) {reportError(caughtError,'user-profile.ts:1160');
      this.appNotifications.sendAppNotification({level: 'error', message: 'Unable to unblock this user. Please try again.'});
    } finally {
      this.blockMutationPending.set(false);
    }
  }

  private resetFollowLists(): void {
    this.requestSequence++;
    this.requestPages.followers.set(EMPTY_FOLLOW_LIST);
    this.requestPages.following.set(EMPTY_FOLLOW_LIST);
    this.followListLoadSequence.followers += 1;
    this.followListLoadSequence.following += 1;
    this.followLists.set({
      followers: { ...EMPTY_FOLLOW_LIST },
      following: { ...EMPTY_FOLLOW_LIST },
    });
  }

  private async ensureFollowListLoaded(tab: FollowListTab): Promise<void> {
    const list = this.followList(tab);
    if (list.loaded || list.loading) {
      return;
    }

    await this.loadFollowList(tab, false);
  }

  private async loadFollowList(tab: FollowListTab, append: boolean): Promise<void> {
    const session = this.apiService.sessionToken();
    const userID = this.validUserID();
    const currentList = this.followList(tab);
    if (
      !this.loginService.authenticated() || !userID ||
      currentList.loading ||
      currentList.loadingMore ||
      (append && !currentList.cursor)
    ) {
      return;
    }

    const sequence = ++this.followListLoadSequence[tab];
    this.patchFollowList(tab, {
      error: false,
      loading: !append,
      loadingMore: append,
    });

    try {
      const response = tab === 'followers'
        ? await this.followService.listFollowers(userID, {
            limit: 25,
            cursor: append ? currentList.cursor ?? undefined : undefined,
          })
        : await this.followService.listFollowing(userID, {
            limit: 25,
            cursor: append ? currentList.cursor ?? undefined : undefined,
          });

      if (session !== this.apiService.sessionToken() || sequence !== this.followListLoadSequence[tab] || userID !== this.validUserID()) {
        return;
      }

      const items = append
        ? this.mergeFollowListItems(currentList.items, response.items)
        : response.items;
      this.patchFollowList(tab, {
        items,
        cursor: response.cursor,
        loaded: true,
        loading: false,
        loadingMore: false,
      });
      void this.loadMissingFollowProfiles(response.items);
    } catch (caughtError) {reportError(caughtError,'user-profile.ts:1231');
      if (session === this.apiService.sessionToken() && sequence === this.followListLoadSequence[tab]) {
        this.patchFollowList(tab, {
          error: true,
          loaded: append ? currentList.loaded : false,
          loading: false,
          loadingMore: false,
        });
      }
    }
  }

  private patchFollowList(tab: FollowListTab, patch: Partial<FollowListState>): void {
    this.followLists.update((lists) => ({
      ...lists,
      [tab]: {
        ...lists[tab],
        ...patch,
      },
    }));
  }

  private mergeFollowListItems(
    currentItems: readonly UserFollowListItem[],
    nextItems: readonly UserFollowListItem[],
  ): readonly UserFollowListItem[] {
    const itemsByUserID = new Map(currentItems.map((item) => [item.userID, item]));
    nextItems.forEach((item) => itemsByUserID.set(item.userID, item));
    return [...itemsByUserID.values()];
  }

  private async loadMissingFollowProfiles(items: readonly UserFollowListItem[]): Promise<void> {
    const missingUserIDs = [...new Set(
      items
        .map((item) => item.userID)
        .filter((userID) => !this.userService.getUserByID(userID)),
    )];

    await this.userService.loadUserSummaries(missingUserIDs).catch((caughtError) => {reportError(caughtError,'user-profile.ts:1269');return [];});
  }

  private updateProfileQueryParams(
    queryParams: Record<string, string | null>,
    replaceUrl = false,
  ): Promise<boolean> {
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl,
    });
  }

  private toProfileContentTab(value: string | null): ProfileContentTab {
    return value === 'chat' ? 'chat' : 'posts';
  }

  private toFollowListTab(value: string | null): FollowListTab | undefined {
    return value === 'followers' || value === 'following' ? value : undefined;
  }
}
