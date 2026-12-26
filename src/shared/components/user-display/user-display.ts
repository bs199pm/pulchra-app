import {ActiveStories} from '@core/services/posts/active-stories';
import {storyRingGradient, VIEWED_STORY_RING} from '@core/utils/story-ring';
import { NgClass, NgStyle, NgTemplateOutlet } from '@angular/common';
import {OverlayModule, type ConnectedPosition} from '@angular/cdk/overlay';
import {
  Component,
  InjectionToken,
  Input,
  ElementRef,
  viewChild,
  booleanAttribute,
  computed,
  effect,
  untracked,
  inject,
  input,
  numberAttribute,
  signal
} from '@angular/core';
import {ProfileWallpaperDirective} from './profile-wallpaper.directive';
import {MiniProfileMembership} from './mini-profile-membership';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBot } from '@ng-icons/lucide';
import { lucideUserQuestionMark } from './user-question-mark';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import {
  DEFAULT_PROFILE_PICTURE_BACKGROUND_COLOR,
  type DisplayNameStyle,
  UserService,
  type UserID,
  type UserProfilePicture,
  type UserProfileTheme,
} from '@core/services/user.service';
import {defaultAvatarColor} from '@core/utils/profile-color';
import { toUUID } from '@core/utils/uuid.utils';
import { PresenceService } from '@core/services/presence.service';
import {AccountPresenceService} from '@core/services/account-presence.service';
import type {PresenceStatus} from '@core/interfaces/message-board';
import { BlockService } from '@core/services/block.service';
import { GoogleIconComponent } from '../google-icon/google-icon';
import { MediaDisplayComponent } from '../media-display/media-display';
import { displayNameStyleLayers, synchronizeDisplayNameAnimation } from './display-name-style';
import {NameFontReadinessDirective} from './name-font-readiness.directive';

export const HIDE_STORY_RINGS = new InjectionToken<boolean>('Hide story rings');

export interface UserDisplaySnapshot {
  unknownAccount?: boolean;
  creationTimestamp?: number | null;
  presenceVisible?: boolean;
  userID?: UserID;
  username?: string;
  displayName?: string;
  description?: string;
  profileTheme?: UserProfileTheme;
  profilePicture?: UserProfilePicture;
  displayNameStyle?: DisplayNameStyle;
}

@Component({
  selector: 'user-display, pm-user-display',
  templateUrl: './user-display.html',
  styleUrls: ['./user-display.css', './user-display.desktop.css'],
  imports: [
    NameFontReadinessDirective,
    MiniProfileMembership,
    ProfileWallpaperDirective,
    NgClass,
    NgStyle,
    NgTemplateOutlet,
    OverlayModule,
    NgIcon,
    HlmTooltipImports,
    GoogleIconComponent,
    MediaDisplayComponent,
    RouterLink
  ],
  providers: [provideIcons({ lucideBot, lucideUserQuestionMark })],
})
export class UserDisplayComponent {
  readonly previewChannel = input<string>();
  readonly previewIdentity = input<string | null>();
  readonly miniProfile = input(false);
  readonly previewOpen = signal(false);
  readonly previewPositions: ConnectedPosition[] = [
    {originX:'end', originY:'top', overlayX:'start', overlayY:'top', offsetX:8},
    {originX:'start', originY:'bottom', overlayX:'start', overlayY:'top', offsetY:6},
    {originX:'start', originY:'top', overlayX:'start', overlayY:'bottom', offsetY:-6},
  ];
  private readonly panel = viewChild<ElementRef<HTMLElement>>('previewPanel');
  private previewTimer?: ReturnType<typeof setTimeout>;
  private previewPinned = false;

  cancelPreviewTimer() { clearTimeout(this.previewTimer); }
  previewEnter(event: PointerEvent) {
    this.cancelPreviewTimer();
    if(event.pointerType==='mouse') this.previewTimer=setTimeout(()=>this.previewOpen.set(true),250);
  }
  previewLeave() {
    this.cancelPreviewTimer();
    if(!this.previewPinned) this.previewTimer=setTimeout(()=>this.closePreview(),180);
  }
  togglePreview(event: MouseEvent) {
    event.stopPropagation();
    this.cancelPreviewTimer();
    if(this.previewPinned){this.closePreview();return;}
    // Mouse clicks open immediately but still dismiss on pointer leave.
    this.previewPinned = !event.detail || (event instanceof PointerEvent &&
      (event.pointerType === 'touch' || event.pointerType === 'pen'));
    this.previewOpen.set(true);
    if(!event.detail) this.previewTimer=setTimeout(()=>this.panel()?.nativeElement.focus(),0);
  }
  previewFocusOut(event: FocusEvent, trigger: HTMLElement) {
    if(event.relatedTarget!==trigger && !this.panel()?.nativeElement.contains(event.relatedTarget as Node | null)) this.closePreview();
  }
  previewKey(event: KeyboardEvent, trigger: HTMLElement) {
    if(event.key!=='Escape') return;
    event.stopPropagation();
    const restore=this.panel()?.nativeElement.contains(document.activeElement);
    this.closePreview();
    if(restore) trigger.focus();
  }
  closePreview() {
    this.cancelPreviewTimer();
    this.previewPinned=false;
    this.previewOpen.set(false);
  }
  ngOnDestroy() { this.cancelPreviewTimer(); }
  private readonly userService = inject(UserService);
  private readonly presenceService = inject(PresenceService);
  private readonly blockService = inject(BlockService);

  private readonly userIDSignal = signal<UserID | undefined>(undefined);
  private readonly userSnapshotSignal = signal<UserDisplaySnapshot | undefined>(undefined);
  private readonly profilePictureSizeSignal = signal(36);

  readonly statusIndicatorDiameterPercent = 40;
  readonly defaultProfilePictureBackgroundColor = computed(() => {
    const id = this.userIDSignal() ?? this.userSnapshotSignal()?.userID;
    return id?.startsWith('pid_') ? defaultAvatarColor(id) : DEFAULT_PROFILE_PICTURE_BACKGROUND_COLOR;
  });

  @Input() set userID(value: string | UserID | null | undefined) {
    this.userIDSignal.set(value ? toUUID(value) : undefined);
  }

  @Input() set userSnapshot(value: UserDisplaySnapshot | null | undefined) {
    this.userSnapshotSignal.set(value ?? undefined);
  }

  @Input({ transform: booleanAttribute }) showProfilePicture: boolean = true;
  @Input({ transform: booleanAttribute }) showDisplayName: boolean = true;
  @Input({ transform: booleanAttribute }) showUsername: boolean = true;
  @Input({ transform: booleanAttribute }) showActivityStatus: boolean = true;
  readonly reserveStatusSpace = input(false, {transform:booleanAttribute});
  readonly storyHandledByParent = input(false);
  protected openStory(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.closePreview();
    const id = this.user()?.userID ?? this.userIDSignal();
    if (id) this.stories?.openViewer(id, this.userService.getUserByID(id));
  }

  readonly showStoryRing = input(true, {transform:booleanAttribute});
  readonly showStoryRingWithoutPresence = input(false, {transform:booleanAttribute});
  private readonly stories = inject(HIDE_STORY_RINGS, {optional:true})
    ? null : inject(ActiveStories, {optional:true});
  readonly enteringStory = computed(() => {
    const id = this.user()?.userID ?? this.userIDSignal();
    return !!id && this.stories?.enteringAuthors().has(id);
  });
  readonly storyGradient = computed(() => {
    if (!this.showStoryRing() || this.isBot()) return null;
    const user = this.user();
    const id = user?.userID ?? this.userIDSignal();
    if (!id || !this.stories?.authorIDs().has(id) || this.blockService.isInteractionBlocked(id)) return null;
    if (this.stories.viewedAuthors().has(id)) return VIEWED_STORY_RING;
    return storyRingGradient(user?.profileTheme?.storyRing ?? this.userService.getUserByID(id)?.profileTheme?.storyRing);
  });
  readonly showDisplayNameStyles = input(true, { transform: booleanAttribute });
  readonly animateDisplayName = input(false, { transform: booleanAttribute });
  readonly isBot = input(false);
  readonly profilePicturePreviewUrl = input<string | null>(null);
  readonly roleIcon = input<{roleId: string; name: string; url: string; animatedUrl?: string} | null>(null);
  readonly presenceStatus = input<PresenceStatus | undefined>(undefined);
  readonly profilePictureLoadImmediately = input(false, {
    transform: booleanAttribute,
  });

  @Input({ transform: numberAttribute }) set profilePictureSize(value: number) {
    this.profilePictureSizeSignal.set(this.normalizeProfilePictureSize(value));
  }

  get profilePictureSize(): number {
    return this.profilePictureSizeSignal();
  }

  @Input({ transform: booleanAttribute }) clickable: boolean = true;

  @Input() displayNameSize: string = 'text-base';
  @Input() usernameSize: string = 'text-sm';
  @Input() contentGap: number = 0.5;

  readonly interactionBlocked = computed(() => {
    const userID = this.userIDSignal();
    return !!userID && this.blockService.isInteractionBlocked(userID);
  });

  readonly identityConcealed = computed(() =>
    this.interactionBlocked() && !this.userSnapshotSignal()
  );

  readonly user = computed(() => {
    const userID = this.userIDSignal();
    const snapshot = this.userSnapshotSignal();

    if (snapshot && (!userID || snapshot.userID === userID)) {
      return snapshot;
    }

    if (!userID || this.interactionBlocked()) {
      return undefined;
    }

    return this.userService.getUserByID(userID);
  });

  protected readonly synchronizeDisplayNameAnimation = synchronizeDisplayNameAnimation;

  // Directory/presence refreshes should not recompute unchanged scalar styles.
  private readonly displayNameStyle = computed(() => this.user()?.displayNameStyle, {
    equal: (previous, current) => previous === current || (!!previous && !!current
      && Object.keys(previous).length === Object.keys(current).length
      && Object.entries(previous).every(([key, value]) => Reflect.get(current, key) === value)),
  });

  readonly styledDisplayNameLayers = computed(() =>
    this.showDisplayNameStyles()
      ? displayNameStyleLayers(this.displayNameStyle(), this.animateDisplayName())
      : null
  );

  readonly initials = computed(() => {
    const user = this.user();
    if (user && 'unknownAccount' in user && user.unknownAccount) return '';
    const name = user?.displayName?.trim() || user?.username?.trim() || '';
    return name.split(/\s+/).filter(Boolean).slice(0, 2)
      .map(word => word[0]?.toUpperCase()).join('');
  });

  private readonly accountPresence=inject(AccountPresenceService);
  private readonly observePresence=effect(onCleanup=>{
    const id=this.userIDSignal()??this.userSnapshotSignal()?.userID;
    const ownID=this.userService.myUser()?.userID;
    if(id&&id!==ownID&&this.showActivityStatus)onCleanup(untracked(()=>this.accountPresence.retain(id)));
  });
  readonly activityStatus = computed(() => {
    const supplied = this.presenceStatus();
    const id=this.userIDSignal()??this.userSnapshotSignal()?.userID;
    if (!id?.startsWith('pid_') && supplied && supplied !== 'unknown') return supplied;
    const status = this.presenceService.statusForUser(this.userIDSignal() ?? this.userSnapshotSignal()?.userID);
    return status === 'unknown' ? 'offline' : status;
  });

  readonly profileRoute = computed(() => {
    const userID = this.userIDSignal();

    const username = this.user()?.username;
    return userID && username && !this.isBot() && !this.interactionBlocked() ? ['/a/u', username] : null;
  });

  readonly profilePictureClipPath = computed(() => {
    return this.createProfilePictureClipPath(
      this.profilePictureSizeSignal(),
      this.statusIndicatorDiameterPercent
    );
  });

  handleProfileLinkClick(event: MouseEvent): void {
    if (this.clickable && this.profileRoute()) {
      event.stopPropagation();
    }
  }

  private createProfilePictureClipPath(
    size: number,
    statusIndicatorDiameterPercent: number
  ): string {
    const scale = size / 100;

    const pathNumber = (value: number): string => {
      return this.formatPathNumber(value * scale);
    };

    const avatarCenter = 50;
    const avatarRadius = 50;

    const statusRadius = statusIndicatorDiameterPercent / 2;
    const statusCenter = 100 - statusRadius;

    const dx = statusCenter - avatarCenter;
    const dy = statusCenter - avatarCenter;
    const distance = Math.hypot(dx, dy);

    const distanceToIntersection =
      (avatarRadius ** 2 - statusRadius ** 2 + distance ** 2) / (2 * distance);

    const intersectionHeight = Math.sqrt(
      Math.max(0, avatarRadius ** 2 - distanceToIntersection ** 2)
    );

    const unitX = dx / distance;
    const unitY = dy / distance;

    const baseX = avatarCenter + distanceToIntersection * unitX;
    const baseY = avatarCenter + distanceToIntersection * unitY;

    const offsetX = -unitY * intersectionHeight;
    const offsetY = unitX * intersectionHeight;

    const biteStartX = baseX + offsetX;
    const biteStartY = baseY + offsetY;

    const biteEndX = baseX - offsetX;
    const biteEndY = baseY - offsetY;

    const biteLeftX = statusCenter - statusRadius;
    const biteLeftY = statusCenter;

    const biteTopX = statusCenter;
    const biteTopY = statusCenter - statusRadius;

    return `path("` +
      `M ${pathNumber(50)} ${pathNumber(0)} ` +

      `A ${pathNumber(avatarRadius)} ${pathNumber(avatarRadius)} 0 0 0 ${pathNumber(0)} ${pathNumber(50)} ` +
      `A ${pathNumber(avatarRadius)} ${pathNumber(avatarRadius)} 0 0 0 ${pathNumber(50)} ${pathNumber(100)} ` +
      `A ${pathNumber(avatarRadius)} ${pathNumber(avatarRadius)} 0 0 0 ${pathNumber(biteStartX)} ${pathNumber(biteStartY)} ` +

      `A ${pathNumber(statusRadius)} ${pathNumber(statusRadius)} 0 0 1 ${pathNumber(biteLeftX)} ${pathNumber(biteLeftY)} ` +
      `A ${pathNumber(statusRadius)} ${pathNumber(statusRadius)} 0 0 1 ${pathNumber(biteTopX)} ${pathNumber(biteTopY)} ` +
      `A ${pathNumber(statusRadius)} ${pathNumber(statusRadius)} 0 0 1 ${pathNumber(biteEndX)} ${pathNumber(biteEndY)} ` +

      `A ${pathNumber(avatarRadius)} ${pathNumber(avatarRadius)} 0 0 0 ${pathNumber(100)} ${pathNumber(50)} ` +
      `A ${pathNumber(avatarRadius)} ${pathNumber(avatarRadius)} 0 0 0 ${pathNumber(50)} ${pathNumber(0)} ` +
      `Z")`;
  }

  private normalizeProfilePictureSize(value: number): number {
    return Number.isFinite(value) && value > 0
      ? value
      : 100;
  }

  private formatPathNumber(value: number): string {
    const rounded = Number(value.toFixed(3));

    return Object.is(rounded, -0)
      ? '0'
      : rounded.toString();
  }

}
