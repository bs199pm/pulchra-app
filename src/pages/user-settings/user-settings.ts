import {NameFill} from '@shared/components/user-display/name-fill';
import {DesktopUpdates} from '@core/services/desktop-updates';
import {NotificationPreviewSetting} from './notification-preview-setting';
import {IMAGE_INPUT_ACCEPT, needsImagePreparation, prepareImageInput} from '@core/utils/image-input';
import {HeaderContent} from '@shared/layout/header/header-content.service';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {SETTINGS_SEARCH, type SettingResult, type SettingsTab} from './settings-search';
import {NAME_FONTS, type NameFont} from '@core/utils/name-fonts';
import {EFFECT_FIELDS, NAME_STYLE_FEATURES, type DisplayNameFillChoice, type NameStyleFeature, randomNameStyle} from './random-name-style';
import {encodeNameStyleCode, decodeNameStyleCode} from '@core/utils/name-style-code';
import {reportError} from '@core/services/report-error';
import {Clipboard} from '@angular/cdk/clipboard';
import { NgStyle, NgTemplateOutlet } from '@angular/common';
import { afterRenderEffect, ElementRef, TemplateRef, viewChild, ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  FormControl,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideSearch,
  lucideArrowLeft,
  lucideChevronRight,
  lucideBan,
  lucideCamera,
  lucideImage,
  lucideLockKeyhole,
  lucidePaintbrush,
  lucidePalette,
  lucideRotateCcw,
  lucideSave,
  lucideHardDrive,
  lucideDices, lucideLock, lucideLockOpen,
  lucideCopy,
  lucideClipboardPaste,
  lucideCheck,
  lucideShieldCheck,
  lucideTrash2,
  lucideUserRound,
} from '@ng-icons/lucide';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmItemImports } from '@spartan-ng/helm/item';
import { HlmSeparatorImports } from '@spartan-ng/helm/separator';
import { HlmSliderImports } from '@spartan-ng/helm/slider';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { HlmCollapsibleImports } from '@spartan-ng/helm/collapsible';
import { HlmSidebarImports, HlmSidebarService } from '@spartan-ng/helm/sidebar';
import { SidebarSwipe } from '@core/directives/sidebar-swipe.directive';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import { HlmToggleGroupImports } from '@spartan-ng/helm/toggle-group';
import {AppNotificationService} from '@core/services/app-notification.service';
import {CommunityImageCropService} from '@core/services/community-image-crop';

import {
  ACCEPTED_IMAGE_MIME_TYPES,
  MAX_MEDIA_FILE_SIZE_BYTES,
  MediaService,
  type UploadMediaFileOptions,
} from '@core/services/media.service';
import {
  UpdateUserSettingsRequest,
  UserSettings,
  UserSettingsService,
} from '@core/services/user-settings.service';
import {
  DisplayNameStyle,
  DISPLAY_NAME_STYLE_LIMITS,
  UpdateUserProfileRequest,
  PROFILE_BACKDROP_BLUR,
  User,
  UserProfileTheme,
  UserService,
} from '@core/services/user.service';
import type { UUIDv4 } from '@core/types/id.types';
import { displayNameStyleLayers } from '@shared/components/user-display/display-name-style';
import { Skeleton } from '@shared/components/skeleton/skeleton';
import { UserDisplayComponent } from '@shared/components/user-display/user-display';
import { BlockService, type BlockedUserListItem } from '@core/services/block.service';
import type { BrnDialogState } from '@spartan-ng/brain/dialog';
import {ApiService} from '@core/services/api.service';
import {ManageDevicesComponent} from './manage-devices.component';
import {DeviceAuthorizationService} from '@core/services/device-authorization.service';
import {lucideMonitorSmartphone} from '@ng-icons/lucide';
import {SecuritySettingsComponent} from './security-settings.component';
import {ContentWarningSettingsComponent} from './content-warning-settings.component';
import {NativeFileDialogDirective} from '@shared/directives/native-file-dialog.directive';
import {parseProfileColor, PROFILE_COLOR_ERROR} from '@core/utils/profile-color';
import {DEFAULT_STORY_RING, storyRingGradient} from '@core/utils/story-ring';
import {AngleInputComponent} from './angle-input.component';
import {ColorInputComponent} from '@shared/components/color-input/color-input.component';
import {SurfaceEditorComponent} from './surface-editor.component';
import {GradientEditorComponent, gradientLayerForm, gradientLayersForm, type GradientLayerForm} from './gradient-editor.component';
import {defaultNameGradient, type NameGradientLayer} from '@core/utils/name-gradient';


const SETTINGS_TAB_QUERY_PARAM = 'tab';


const DEFAULT_PROFILE_THEME: UserProfileTheme = {
  accentColor: 'var(--foreground)',
  secondaryAccentColor: 'var(--muted-foreground)',
  pageBackgroundColor: 'var(--background)',
  pageBackgroundPosition: 'center center',
  pageBackgroundSize: 'auto',
  pageBackgroundOverlay: 'none',
  contentBackground: 'none',
};

const DEFAULT_USER_SETTINGS: UserSettings = {
  dmPermission: 'anyone',
  profileChatPermission: 'followers',
  postsPermission: 'anyone',
  storiesPermission: 'anyone',
  postSharingEnabled: true,
  postViewCountsPublic: true,
  followApprovalRequired: false,
};

function optionalMaxLength(maxLength: number): ValidatorFn {
  return (control: AbstractControl<string>): ValidationErrors | null =>
    control.value.length <= maxLength ? null : { maxlength: true };
}

function themeColorValidator(optional = false): ValidatorFn {
  return (control: AbstractControl<string>): ValidationErrors | null =>
    (optional && !control.value.trim()) || parseProfileColor(control.value) !== null ? null : { themeColor: true };
}

@Component({
  selector: 'user-settings',
  templateUrl: './user-settings.html',
  styleUrls: ['../../shared/styles/sidebar-category.scss', './user-settings.css', './user-settings.desktop.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NameFill,
    NotificationPreviewSetting,
    HlmInputGroupImports,
    GradientEditorComponent,
    AngleInputComponent,
    SurfaceEditorComponent,
    ColorInputComponent,
    NativeFileDialogDirective,
    SecuritySettingsComponent, ManageDevicesComponent,
    ContentWarningSettingsComponent,
    ReactiveFormsModule,
    RouterLink,
    NgIcon,
    NgStyle, NgTemplateOutlet,
    HlmAlertImports,
    HlmAlertDialogImports,
    HlmButtonImports,
    HlmDialogImports,
    HlmTooltipImports,
    HlmEmptyImports,
    HlmFieldImports,
    HlmInputImports,
    HlmItemImports,
    HlmSeparatorImports,
    HlmSliderImports,
    HlmSpinnerImports,
    HlmSwitchImports,
    HlmCollapsibleImports,
    HlmSidebarImports,
    SidebarSwipe,
    HlmTextareaImports,
    HlmToggleGroupImports,
    Skeleton,
    UserDisplayComponent,
  ],
  providers: [
    provideIcons({
      lucideSearch,
      lucideArrowLeft,
      lucideChevronRight,
      lucideBan,
      lucideCamera,
      lucideImage,
      lucideLockKeyhole,
      lucidePaintbrush,
      lucidePalette,
      lucideRotateCcw,
      lucideSave,
      lucideHardDrive,
      lucideDices, lucideLock, lucideLockOpen,
      lucideCopy,
      lucideClipboardPaste,
      lucideCheck,
      lucideShieldCheck, lucideMonitorSmartphone,
      lucideTrash2,
      lucideUserRound,
    }),
  ],
})
export class UserSettingsComponent implements OnInit, OnDestroy {
  private readonly appNotifications = inject(AppNotificationService);
  readonly blockedUserLoadingPlaceholders = [0, 1, 2, 3];
  readonly blockedUserLoadMorePlaceholders = [0, 1];

  private readonly formBuilder = inject(FormBuilder);
  private readonly mediaService = inject(MediaService);
  private readonly imageCrop = inject(CommunityImageCropService);
  private readonly userService = inject(UserService);
  private readonly userSettingsService = inject(UserSettingsService);
  private readonly blockService = inject(BlockService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(ApiService);
  private destroyed = false;
  private loadedProfileRequest?: UpdateUserProfileRequest;
  private loadedSettings?: UpdateUserSettingsRequest;

  private readonly headerContent = inject(HeaderContent);
  private readonly searchTemplate = viewChild<TemplateRef<unknown>>('settingsSearch');
  private readonly settingsRoot = viewChild<ElementRef<HTMLElement>>('settingsRoot');
  readonly settingsQuery = signal('');
  readonly searchOpen = signal(false);
  readonly searchIndex = signal(0);
  readonly searchTarget = signal<SettingResult | null>(null);
  readonly searchResults = computed(() => {
    const words = this.settingsQuery().trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? SETTINGS_SEARCH.filter(setting => {
      if (!this.sections.some(section => section.id === setting.tab)) return false;
      const text = `${setting.label} ${setting.keywords} ${this.sections.find(s => s.id === setting.tab)?.label}`.toLowerCase();
      return words.every(word => text.includes(word));
    }) : [];
  });

  settingPageLabel(tab: SettingsTab): string { return this.sections.find(section => section.id === tab)!.label; }
  settingPageIcon(tab: SettingsTab): string { return this.sections.find(section => section.id === tab)!.icon; }

  changeSettingsQuery(value: string): void {
    this.settingsQuery.set(value);
    this.searchIndex.set(0);
    this.searchOpen.set(!!value.trim());
  }

  settingsSearchKey(event: KeyboardEvent): void {
    const results = this.searchResults();
    if (event.key === 'Escape' || event.key === 'Tab') { this.searchOpen.set(false); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.searchOpen.set(true);
      if (results.length) {
        this.searchIndex.update(i => (i + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
        (event.target as HTMLElement).closest('.settings-search')
          ?.querySelector<HTMLElement>('#settings-result-' + this.searchIndex())?.scrollIntoView?.({block: 'nearest'});
      }
      return;
    }
    if (event.key === 'Enter' && this.searchOpen() && results[this.searchIndex()]) {
      event.preventDefault();
      void this.openSetting(results[this.searchIndex()]);
    }
  }

  async openSetting(setting: SettingResult): Promise<void> {
    this.searchOpen.set(false);
    this.searchTarget.set(null);
    const navigated = await this.router.navigate([], {relativeTo: this.route, queryParams: {tab: setting.tab}, queryParamsHandling: 'merge'});
    if (navigated && !this.destroyed) {
      this.searchTarget.set(setting);
      this.sidebar.setOpenMobile(false);
    }
  }

  private readonly revealSearchTarget = afterRenderEffect(onCleanup => {
    const target = this.searchTarget();
    const root = this.settingsRoot()?.nativeElement;
    if (!target || !root || this.activeTab() !== target.tab || this.loading()) return;
    let highlighted: HTMLElement | null = null;
    let originalTabIndex: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reveal = () => {
      const match = root.querySelector<HTMLElement>(target.selector);
      if (!match || match.closest('[hidden]')) return;
      // Highlight the complete setting, including its label and control.
      highlighted = match.closest<HTMLElement>('.permission-group, .security-row, .theme-surface, .name-style-section, [hlmField]') ?? match;
      originalTabIndex = highlighted.getAttribute('tabindex');
      highlighted.setAttribute('data-settings-search-highlight', '');
      highlighted.setAttribute('tabindex', '-1');
      highlighted.scrollIntoView?.({block: 'center', behavior: 'instant'});
      highlighted.focus({preventScroll: true});
      observer.disconnect();
      timer = setTimeout(() => this.searchTarget.set(null), 4000);
    };
    // Security controls arrive after their asynchronous read.
    const observer = new MutationObserver(reveal);
    observer.observe(root, {childList: true, subtree: true});
    reveal();
    onCleanup(() => {
      observer.disconnect();
      clearTimeout(timer);
      highlighted?.removeAttribute('data-settings-search-highlight');
      if (originalTabIndex === null) highlighted?.removeAttribute('tabindex');
      else highlighted?.setAttribute('tabindex', originalTabIndex);
    });
  });

  readonly updates = inject(DesktopUpdates);
  private readonly reporting = globalThis.window?.pulchraDesktop?.errorReporting;
  readonly reportErrors = signal(false);
  readonly reportingAvailable = signal(false);
  readonly reportingBusy = signal(false);
  readonly reportingError = signal('');

  async setErrorReporting(enabled: boolean): Promise<void> {
    if (!this.reporting || !this.reportingAvailable() || this.reportingBusy()) return;
    this.reportingBusy.set(true);
    this.reportingError.set('');
    try { this.reportErrors.set(await this.reporting.set(enabled)); }
    catch { this.reportingError.set('Couldn’t save your error reporting preference. Please try again.'); }
    finally { this.reportingBusy.set(false); }
  }
  readonly installationAvailable = !!globalThis.window?.pulchraDesktop?.manageInstallation;
  readonly installationFolderAvailable = !!globalThis.window?.pulchraDesktop?.openInstallationFolder;
  readonly installationError = signal('');
  async openInstallationFolder(): Promise<void> {
    this.installationError.set('');
    try { await window.pulchraDesktop?.openInstallationFolder?.(); }
    catch { this.installationError.set('Could not open the installation folder.'); }
  }
  async openInstallation(): Promise<void> {
    this.installationError.set('');
    try { await window.pulchraDesktop?.manageInstallation?.(); }
    catch (error) { this.installationError.set(error instanceof Error ? error.message : 'Could not open desktop setup.'); }
  }

  readonly deviceRequests = inject(DeviceAuthorizationService).requests;
  readonly activeTab = signal<SettingsTab>('profile');
  readonly sidebar = inject(HlmSidebarService);
  readonly categories: readonly {label: string; sections: {id: SettingsTab; label: string; icon: string}[]}[] = [
    {label: 'Appearance', sections: [
      {id:'profile', label:'Profile', icon:'lucideUserRound'},
      {id:'name-style', label:'Name style', icon:'lucidePaintbrush'},
      {id:'theme', label:'Profile theme', icon:'lucidePalette'},
    ]},
    {label: 'Account', sections: [
      {id:'privacy', label:'Privacy', icon:'lucideLockKeyhole'},
      {id:'security', label:'Security', icon:'lucideShieldCheck'},
      {id:'devices', label:'Manage devices', icon:'lucideMonitorSmartphone'},
      {id:'content-warnings', label:'Content warnings', icon:'lucideShieldCheck'},
      ...(this.installationAvailable ? [{id:'installation' as const, label:'Manage installation', icon:'lucideHardDrive'}] : []),
    ]},
  ];
  readonly sections = this.categories.flatMap(category => category.sections);
  readonly sectionTitle = computed(() => this.sections.find(section => section.id === this.activeTab())!.label);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly saveError = signal<string | null>(null);
  readonly saveSuccess = signal(false);
  readonly blockedUsers = this.blockService.blockedUsers;
  readonly blockedUsersLoading = signal(false);
  readonly blockedUsersError = signal<string | null>(null);
  readonly blockedUsersCursor = signal<string | null>(null);
  readonly unblockDialogState = signal<BrnDialogState>('closed');
  readonly selectedBlockedUser = signal<BlockedUserListItem | null>(null);
  readonly unblockPending = signal(false);
  readonly avatarFile = signal<File | null>(null);
  readonly backgroundFile = signal<File | null>(null);
  readonly avatarPreviewUrl = signal<string | null>(null);
  readonly backgroundPreviewUrl = signal<string | null>(null);
  readonly removeAvatarImage = signal(false);
  readonly removeBackgroundImage = signal(false);
  readonly nameFonts = NAME_FONTS;
  readonly displayNameStyleLimits = DISPLAY_NAME_STYLE_LIMITS;
  readonly colorError = PROFILE_COLOR_ERROR;
  private readonly styleClipboard = inject(Clipboard);
  readonly styleImportOpen = signal(false);
  readonly styleCode = signal('');
  readonly importedStyle = signal<{valid: boolean; style: DisplayNameStyle | null; error: string}>({valid: false, style: null, error: ''});
  readonly importedStyleLayers = computed(() => displayNameStyleLayers(this.importedStyle().style, true));
  readonly styleCopied = signal(false);
  private styleCopyTimer?: ReturnType<typeof setTimeout>;

  readonly lockedNameGradientLayers = signal<ReadonlySet<GradientLayerForm>>(new Set());
  readonly lockedFeatures = signal<ReadonlySet<NameStyleFeature>>(new Set());
  private readonly randomizationLocks = computed(() => {
    const locked = new Set(this.lockedFeatures());
    const form = this.formValue();
    const pinned = this.lockedNameGradientLayers();
    if (form.displayNameFill === 'gradient' && pinned.size) {
      locked.add('fill type');
      if (this.form.controls.gradientLayers.controls.every(layer => pinned.has(layer))) locked.add('fill');
    }
    if (locked.has('fill type') && form.displayNameFill === 'default') locked.add('fill');
    for (const effect of ['glow', 'outline'] as const) {
      const fields = EFFECT_FIELDS[effect];
      // A locked detail keeps its effect visible unless the user switched it off.
      const enabled = effect === 'glow' ? form.glowEnabled : form.outlineEnabled;
      if (fields.every(field => locked.has(field)) || (!enabled && fields.some(field => locked.has(field)))) {
        locked.add(effect);
      }
    }
    return locked;
  });
  readonly allFeaturesLocked = computed(() => NAME_STYLE_FEATURES.every(feature => this.randomizationLocks().has(feature)));

  hasLockedDetails(feature: NameStyleFeature): boolean {
    if (feature === 'fill') return this.randomizationLocks().has('fill type');
    return (feature === 'glow' || feature === 'outline')
      && EFFECT_FIELDS[feature].some(field => this.lockedFeatures().has(field));
  }

  toggleStyleLock(feature: NameStyleFeature): void {
    const next = new Set(this.lockedFeatures());
    if (!next.delete(feature)) next.add(feature);
    this.lockedFeatures.set(next);
  }

  randomizeNameStyle(): void {
    if (this.saving() || this.allFeaturesLocked()) return;
    const locked = this.randomizationLocks();
    const pinned = this.lockedNameGradientLayers();
    const current = this.form.controls.gradientLayers;
    const {layers, values} = randomNameStyle(Math.random, locked, this.form.controls.displayNameFill.value,
      pinned.size ? current.length : undefined);
    if (!locked.has('fill')) {
      this.hiddenNameGradientLayers.update(hidden => new Set([...hidden].filter(layer => pinned.has(layer))));
    }
    if (layers && pinned.size) {
      layers.forEach((layer, index) => {
        if (!pinned.has(current.at(index))) current.setControl(index, gradientLayerForm(layer));
      });
    } else if (layers) {
      this.form.setControl('gradientLayers', gradientLayersForm(layers));
    }
    this.form.patchValue(values);
    this.form.markAsDirty();
    this.saveSuccess.set(false);
  }

  async copyNameStyle(): Promise<void> {
    clearTimeout(this.styleCopyTimer);
    this.styleCopied.set(false);
    try {
      const draft = this.buildDisplayNameStyle();
      const style = draft === null ? null : this.userService.toDisplayNameStyle(draft);
      const code = await encodeNameStyleCode(style);
      if (this.destroyed) return;
      if (!this.styleClipboard.copy(code)) throw new Error('clipboard');
      this.styleCopied.set(true);
      this.styleCopyTimer = setTimeout(() => this.styleCopied.set(false), 1500);
    } catch {
      this.appNotifications.sendAppNotification({level: 'error', message: 'Could not copy this style. Check its values and try again.'});
    }
  }

  importNameStyle(): void {
    const imported = this.importedStyle();
    if (!imported.valid || this.saving()) return;
    this.form.patchValue(this.nameStyleValues(imported.style));
    this.form.markAsDirty();
    this.saveSuccess.set(false);
    this.styleImportOpen.set(false);
    this.styleCode.set('');
  }

  readonly form = this.formBuilder.nonNullable.group({
    displayName: ['', [Validators.required, Validators.maxLength(80)]],
    typingIndicator: ['typing', [Validators.required, Validators.pattern(/^[a-z]{1,20}$/)]],
    description: ['', [optionalMaxLength(500)]],
    avatarBackgroundColor: ['#64748b', [themeColorValidator()]],
    storyRingStart: [DEFAULT_STORY_RING.start, [themeColorValidator()]],
    storyRingEnd: [DEFAULT_STORY_RING.end, [themeColorValidator()]],
    storyRingAngle: [DEFAULT_STORY_RING.angle, [Validators.required, Validators.min(0), Validators.max(360)]],
    nameFont: ['default' as NameFont],
    displayNameFill: ['default' as DisplayNameFillChoice],
    gradientLayers: gradientLayersForm(),
    colorStop1: ['#f8fafc', [themeColorValidator()]],
    glowColor: ['#a78bfa', [themeColorValidator()]],
    outlineColor: ['#111827', [themeColorValidator()]],
    glowEnabled: [false],
    outlineEnabled: [false],
    glowOffsetX: [0, [Validators.min(DISPLAY_NAME_STYLE_LIMITS.effectOffset.min), Validators.max(DISPLAY_NAME_STYLE_LIMITS.effectOffset.max)]],
    glowOffsetY: [0, [Validators.min(DISPLAY_NAME_STYLE_LIMITS.effectOffset.min), Validators.max(DISPLAY_NAME_STYLE_LIMITS.effectOffset.max)]],
    outlineOffsetX: [0, [Validators.min(DISPLAY_NAME_STYLE_LIMITS.effectOffset.min), Validators.max(DISPLAY_NAME_STYLE_LIMITS.effectOffset.max)]],
    outlineOffsetY: [0, [Validators.min(DISPLAY_NAME_STYLE_LIMITS.effectOffset.min), Validators.max(DISPLAY_NAME_STYLE_LIMITS.effectOffset.max)]],

    outlineWidth: [
      DISPLAY_NAME_STYLE_LIMITS.outlineWidth.default as number,
      [
        Validators.min(DISPLAY_NAME_STYLE_LIMITS.outlineWidth.min),
        Validators.max(DISPLAY_NAME_STYLE_LIMITS.outlineWidth.max),
      ],
    ],
    glowRadius: [
      DISPLAY_NAME_STYLE_LIMITS.glowRadius.default as number,
      [
        Validators.min(DISPLAY_NAME_STYLE_LIMITS.glowRadius.min),
        Validators.max(DISPLAY_NAME_STYLE_LIMITS.glowRadius.max),
      ],
    ],
    glowIntensity: [
      DISPLAY_NAME_STYLE_LIMITS.glowIntensity.default as number,
      [
        Validators.min(DISPLAY_NAME_STYLE_LIMITS.glowIntensity.min),
        Validators.max(DISPLAY_NAME_STYLE_LIMITS.glowIntensity.max),
      ],
    ],
    letterSpacing: [
      DISPLAY_NAME_STYLE_LIMITS.letterSpacing.default as number,
      [
        Validators.min(DISPLAY_NAME_STYLE_LIMITS.letterSpacing.min),
        Validators.max(DISPLAY_NAME_STYLE_LIMITS.letterSpacing.max),
      ],
    ],
    accentColor: [DEFAULT_PROFILE_THEME.accentColor, [themeColorValidator()]],
    controlTextColor: ['', [themeColorValidator(true)]],
    secondaryAccentColor: [
      DEFAULT_PROFILE_THEME.secondaryAccentColor,
      [themeColorValidator()],
    ],
    pageBackgroundColor: [DEFAULT_PROFILE_THEME.pageBackgroundColor, [themeColorValidator()]],
    pageBackgroundPosition: [
      DEFAULT_PROFILE_THEME.pageBackgroundPosition,
      [Validators.required, Validators.maxLength(4096)],
    ],
    pageBackgroundSize: [DEFAULT_PROFILE_THEME.pageBackgroundSize],
    pageBackgroundOverlay: [
      DEFAULT_PROFILE_THEME.pageBackgroundOverlay,
      [Validators.required, Validators.maxLength(4096)],
    ],
    contentBlurPx: [Number(PROFILE_BACKDROP_BLUR.default), [Validators.min(0), Validators.max(PROFILE_BACKDROP_BLUR.max)]],
    contentBackground: [
      DEFAULT_PROFILE_THEME.contentBackground,
      [Validators.required, Validators.maxLength(4096)],
    ],
    dmPermission: [DEFAULT_USER_SETTINGS.dmPermission],
    presenceVisible: [true],
    profileChatPermission: [DEFAULT_USER_SETTINGS.profileChatPermission],
    postsPermission: [DEFAULT_USER_SETTINGS.postsPermission],
    storiesPermission: [DEFAULT_USER_SETTINGS.storiesPermission],
    postSharingEnabled: [DEFAULT_USER_SETTINGS.postSharingEnabled],
    postViewCountsPublic: [DEFAULT_USER_SETTINGS.postViewCountsPublic],
    followApprovalRequired: [false],
  });
  private readonly formValue = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });

  readonly currentUser = this.userService.myUser;
  readonly storyRing = computed(() => {
    this.formValue();
    return {
      start: parseProfileColor(this.form.controls.storyRingStart.value) ?? DEFAULT_STORY_RING.start,
      end: parseProfileColor(this.form.controls.storyRingEnd.value) ?? DEFAULT_STORY_RING.end,
      angle: this.form.controls.storyRingAngle.value ?? DEFAULT_STORY_RING.angle,
    };
  });
  readonly ringPreview = computed(() => storyRingGradient(this.storyRing()));

  resetStoryRing(): void {
    this.form.patchValue({
      storyRingStart: DEFAULT_STORY_RING.start, storyRingEnd: DEFAULT_STORY_RING.end, storyRingAngle: DEFAULT_STORY_RING.angle,
    });
    this.form.markAsDirty();
  }
  readonly profileRoute = computed(() => {
    const username = this.currentUser()?.username;
    return username ? ['/a/u', username] : ['/a/home'];
  });
  readonly previewInitials = computed(() => {
    this.formValue();
    const words = this.form.controls.displayName.value.trim().split(/\s+/).filter(Boolean);
    return words.slice(0, 2).map((word) => word[0]?.toUpperCase()).join('') || '?';
  });
  readonly previewDisplayName = computed(() => {
    this.formValue();
    return this.form.controls.displayName.value.trim() || 'Your display name';
  });
  readonly hiddenNameGradientLayers = signal<ReadonlySet<GradientLayerForm>>(new Set());
  readonly previewDisplayNameStyleLayers = computed(() => {
    this.formValue();
    const style = this.buildDisplayNameStyle();
    if (style?.effect !== 'gradient' || !style.layers) return displayNameStyleLayers(style, true);
    const layers = style.layers.filter((_, index) => !this.hiddenNameGradientLayers().has(this.form.controls.gradientLayers.at(index)));
    const preview = displayNameStyleLayers({...style, layers}, true)!;
    if (!layers.length) preview.fill['background-image'] = 'none';
    return preview;
  });
  readonly currentAvatarUrl = computed(() =>
    this.mediaUrlFor(this.currentUser()?.profilePicture.imageMediaID),
  );
  readonly currentBackgroundUrl = computed(() =>
    this.mediaUrlFor(this.currentUser()?.profileTheme?.pageBackgroundMediaID),
  );
  readonly displayedAvatarUrl = computed(() => {
    if (this.removeAvatarImage()) {
      return null;
    }
    return this.avatarPreviewUrl() ?? this.currentAvatarUrl() ?? null;
  });
  readonly displayedBackgroundUrl = computed(() => {
    if (this.removeBackgroundImage()) {
      return null;
    }
    return this.backgroundPreviewUrl() ?? this.currentBackgroundUrl() ?? null;
  });
  readonly backgroundPreviewImage = computed(() => {
    const url = this.displayedBackgroundUrl();
    return url ? `url("${url.replaceAll('"', '\\"')}")` : 'none';
  });
  readonly previewProfileTheme = computed<UserProfileTheme & {contentBlurPx: number}>(() => {
    // Preserve the profile backdrop until the form has its saved settings.
    const saved = this.loading() && this.currentUser()?.profileTheme;
    if (saved) return {...saved, contentBlurPx: saved.contentBlurPx ?? PROFILE_BACKDROP_BLUR.default};
    this.formValue();
    const controls = this.form.controls;

    return {
      accentColor: this.colorValue(controls.accentColor.value),
      controlTextColor: parseProfileColor(controls.controlTextColor.value) ?? undefined,
      secondaryAccentColor: this.colorValue(controls.secondaryAccentColor.value),
      pageBackgroundColor: this.colorValue(controls.pageBackgroundColor.value),
      pageBackgroundPosition: controls.pageBackgroundPosition.value.trim(),
      pageBackgroundSize: controls.pageBackgroundSize.value,
      pageBackgroundOverlay: controls.pageBackgroundOverlay.value.trim(),
      contentBackground: controls.contentBackground.value.trim() || 'none',
      contentBlurPx: controls.contentBlurPx.value,
    };
  });
  readonly profileColorStyles = computed(() => {
    const theme = this.previewProfileTheme();
    return {
      '--profile-accent': theme.accentColor,
      '--profile-secondary-accent': theme.secondaryAccentColor,
      '--profile-control-text': theme.controlTextColor ?? null,
    };
  });
  readonly blurContentBackdrop = computed(() =>
    this.previewProfileTheme().contentBackground !== 'none' && this.previewProfileTheme().contentBlurPx > 0
  );
  readonly acceptedImageTypes = IMAGE_INPUT_ACCEPT;

  constructor() {
    effect(onCleanup => {
      if (this.activeTab() !== 'installation' || !this.reporting) return;
      let current = true;
      onCleanup(() => { current = false; });
      this.reportingAvailable.set(false);
      this.reportingError.set('');
      void this.reporting.state().then(state => {
        if (!current) return;
        this.reportErrors.set(state.enabled);
        this.reportingAvailable.set(state.available);
        if (!state.available) this.reportingError.set('Select a server to share error reports.');
      }).catch(() => {
        if (current) this.reportingError.set('Couldn’t load your error reporting preference.');
      });
    });
    effect(onCleanup => {
      const template = this.searchTemplate();
      if (!template) return;
      this.headerContent.search.set(template);
      onCleanup(() => {
        if (this.headerContent.search() === template) this.headerContent.search.set(null);
      });
    });
    effect(onCleanup => {
      const code = this.styleCode().trim();
      let current = true;
      onCleanup(() => { current = false; });
      this.importedStyle.set({valid: false, style: null, error: ''});
      if (!code) return;
      void decodeNameStyleCode(code).then(value => {
        if (!current) return;
        const style = value === null ? null : this.userService.toDisplayNameStyle(value as DisplayNameStyle);
        this.importedStyle.set({valid: true, style, error: ''});
      }).catch(() => {
        if (current) this.importedStyle.set({valid: false, style: null,
          error: 'That style code is invalid or unsupported. Your current style has not changed.'});
      });
    });
    this.form.controls.gradientLayers.disable({emitEvent: false});
    this.form.controls.displayNameFill.valueChanges.pipe(takeUntilDestroyed()).subscribe(fill => {
      const layers = this.form.controls.gradientLayers;
      if (fill === 'gradient') layers.enable({emitEvent: false});
      else layers.disable({emitEvent: false});
    });
    this.route.queryParamMap
      .pipe(takeUntilDestroyed())
      .subscribe((queryParams) => {
        const rawTab = queryParams.get(SETTINGS_TAB_QUERY_PARAM);
        const tab = this.toSettingsTab(rawTab);
        this.activeTab.set(tab);

        // A missing tab already means profile. Keep entry to the editor a single navigation.
        if (rawTab !== null && rawTab !== tab) {
          void this.updateSettingsQueryParams(tab, true);
        }
      });
  }

  private readonly loadCurrentMedia = effect(() => {
    const mediaIDs = [
      this.currentUser()?.profilePicture.imageMediaID,
      this.currentUser()?.profileTheme?.pageBackgroundMediaID,
    ].filter((mediaID): mediaID is NonNullable<typeof mediaID> => !!mediaID);

    for (const mediaID of mediaIDs) {
      if (!this.mediaService.getMediaAssetByID(mediaID)) {
        void this.mediaService.APILoadMediaAssetByID(mediaID).catch((caughtError) => {reportError(caughtError,'user-settings.ts:376');return undefined;});
      }
    }
  });

  // Session restoration can invalidate the first read without destroying this
  // route. Reload for the new session rather than exposing an unpopulated form.
  private readonly loadCurrentSettings = effect(() => {
    const session = this.api.sessionToken();
    untracked(() => void this.loadSettings(session));
  });

  async ngOnInit(): Promise<void> {
    await this.loadBlockedUsers(false);
  }

  openUnblockDialog(user: BlockedUserListItem): void {
    this.selectedBlockedUser.set(user);
    this.unblockDialogState.set('open');
  }

  onUnblockDialogStateChanged(state: BrnDialogState): void {
    this.unblockDialogState.set(state);
    if (state === 'closed' && !this.unblockPending()) {
      this.selectedBlockedUser.set(null);
    }
  }

  async confirmUnblock(): Promise<void> {
    const user = this.selectedBlockedUser();
    if (!user || this.unblockPending()) return;
    this.unblockPending.set(true);
    try {
      await this.blockService.unblockUser(user.userID);
      this.unblockDialogState.set('closed');
      this.selectedBlockedUser.set(null);
    } catch (error) {reportError(error,'user-settings.ts:412');
      this.blockedUsersError.set(this.errorMessage(error, 'This user could not be unblocked.'));
    } finally {
      this.unblockPending.set(false);
    }
  }

  async loadMoreBlockedUsers(): Promise<void> {
    if (this.blockedUsersCursor()) {
      await this.loadBlockedUsers(true);
    }
  }

  private async loadBlockedUsers(append: boolean): Promise<void> {
    if (this.blockedUsersLoading()) return;
    this.blockedUsersLoading.set(true);
    this.blockedUsersError.set(null);
    try {
      const response = await this.blockService.listBlockedUsers({
        limit: 50,
        ...(append && this.blockedUsersCursor()
          ? { cursor: this.blockedUsersCursor() as string }
          : {})
      });
      this.blockedUsersCursor.set(response.cursor);
    } catch (error) {reportError(error,'user-settings.ts:437');
      this.blockedUsersError.set(this.errorMessage(error, 'Blocked users could not be loaded.'));
    } finally {
      this.blockedUsersLoading.set(false);
    }
  }

  ngOnDestroy(): void {
    clearTimeout(this.styleCopyTimer);
    this.destroyed = true;
    this.revokePreviewUrl(this.avatarPreviewUrl());
    this.revokePreviewUrl(this.backgroundPreviewUrl());
  }

  setChoice<T extends string>(control: FormControl<T>, value: unknown): void {
    if (typeof value === 'string') {
      control.setValue(value as T);
      control.markAsDirty();
      this.saveSuccess.set(false);
    }
  }

  setBooleanChoice(control: FormControl<boolean>, value: boolean): void {
    control.setValue(value);
    control.markAsDirty();
    this.saveSuccess.set(false);
  }

  private updateSettingsQueryParams(tab: SettingsTab, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [SETTINGS_TAB_QUERY_PARAM]: tab },
      queryParamsHandling: 'merge',
      replaceUrl,
    });
  }

  private toSettingsTab(value: string | null): SettingsTab {
    if (value === 'installation' && this.installationAvailable) return value;
    return value === 'name-style' || value === 'theme' || value === 'privacy' || value === 'security' || value === 'devices' || value === 'content-warnings'
      ? value
      : 'profile';
  }

  setSliderValue(control: FormControl<number>, value: unknown): void {
    const nextValue = Array.isArray(value) ? value[0] : value;
    if (typeof nextValue === 'number') {
      control.setValue(nextValue);
      control.markAsDirty();
      this.saveSuccess.set(false);
    }
  }

  colorInvalid(control: FormControl<string>): boolean {
    return control.invalid && (control.dirty || control.touched);
  }

  colorValue(value: string): string {
    return parseProfileColor(value) ?? 'var(--foreground)';
  }

  onAvatarFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      this.setImageFile('avatar', file);
    }
  }

  onBackgroundFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      this.setImageFile('background', file);
    }
  }

  clearAvatarImage(): void {
    this.imageSelection.avatar++;
    this.avatarFile.set(null);
    this.replacePreviewUrl(this.avatarPreviewUrl, null);
    this.removeAvatarImage.set(true);
    this.saveSuccess.set(false);
  }

  clearBackgroundImage(): void {
    this.imageSelection.background++;
    this.backgroundFile.set(null);
    this.replacePreviewUrl(this.backgroundPreviewUrl, null);
    this.removeBackgroundImage.set(true);
    this.saveSuccess.set(false);
  }

  resetTheme(): void {
    this.form.patchValue({
      accentColor: DEFAULT_PROFILE_THEME.accentColor,
      secondaryAccentColor: DEFAULT_PROFILE_THEME.secondaryAccentColor,
      controlTextColor: '',
      pageBackgroundColor: DEFAULT_PROFILE_THEME.pageBackgroundColor,
      pageBackgroundPosition: DEFAULT_PROFILE_THEME.pageBackgroundPosition,
      pageBackgroundSize: DEFAULT_PROFILE_THEME.pageBackgroundSize,
      pageBackgroundOverlay: DEFAULT_PROFILE_THEME.pageBackgroundOverlay,
      contentBackground: DEFAULT_PROFILE_THEME.contentBackground,
      contentBlurPx: PROFILE_BACKDROP_BLUR.default,
    });
    this.clearBackgroundImage();
    this.form.markAsDirty();
  }

  async save(): Promise<void> {
    if (this.activeTab() === 'content-warnings' || this.activeTab() === 'installation') return;
    if (this.loading() || this.loadError() || this.saving() || this.destroyed) return;
    const session = this.api.sessionToken();
    this.saveError.set(null);
    this.saveSuccess.set(false);
    this.form.markAllAsTouched();

    if (this.form.invalid) {
      this.saveError.set('Review the highlighted fields before saving.');
      return;
    }

    this.saving.set(true);

    try {
      // The local host bounds media sealing; keep this two-image save sequential.
      const avatarMediaID = await this.uploadSelectedImage(this.avatarFile(), {imageResizePreset:'compact'});
      if (this.destroyed || session !== this.api.sessionToken()) return;
      const backgroundMediaID = await this.uploadSelectedImage(this.backgroundFile());
      if (this.destroyed || session !== this.api.sessionToken()) return;
      const profile = this.buildProfileRequest(avatarMediaID, backgroundMediaID);
      const profileRequest = this.changedProfileRequest(profile);
      const settingsRequest = this.buildSettingsRequest();
      const changedSettings = Object.fromEntries(Object.entries(settingsRequest).filter(([key, value]) =>
        this.loadedSettings?.[key as keyof UpdateUserSettingsRequest] !== value));

      await Promise.all([
        ...(Object.keys(profileRequest).length ? [this.userService.updateOwnUserProfile(profileRequest)] : []),
        ...(Object.keys(changedSettings).length ? [this.userSettingsService.updateOwnUserSettings(changedSettings)] : []),
      ]);
      if (this.destroyed || session !== this.api.sessionToken()) return;

      this.loadedProfileRequest = profile;
      this.loadedSettings = settingsRequest;
      this.avatarFile.set(null);
      this.backgroundFile.set(null);
      this.replacePreviewUrl(this.avatarPreviewUrl, null);
      this.replacePreviewUrl(this.backgroundPreviewUrl, null);
      this.removeAvatarImage.set(false);
      this.removeBackgroundImage.set(false);
      this.form.markAsPristine();
      this.saveSuccess.set(true);
      this.appNotifications.sendAppNotification({level: 'success', message: 'Settings saved', description: 'Your public profile and preferences are up to date.'});
    } catch (error) {reportError(error,'user-settings.ts:595');
      if (this.destroyed || session !== this.api.sessionToken()) return;
      this.saveError.set(this.errorMessage(error, 'Your settings could not be saved.'));
    } finally {
      this.saving.set(false);
    }
  }

  private async loadSettings(session: string): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);

    try {
      const [user, settings] = await Promise.all([
        this.userService.loadMyUser(),
        this.userSettingsService.getOwnUserSettings(),
      ]);
      if (this.destroyed || session !== this.api.sessionToken()) return;

      if (!user) {
        throw new Error('Your profile is not available yet.');
      }

      const routeUsername = this.route.snapshot.paramMap.get('username');
      if (routeUsername && routeUsername !== user.username) {
        await this.router.navigate(['/a/u', user.username, 'settings'], {replaceUrl: true, queryParamsHandling: 'preserve'});
      }
      this.populateForm(user, settings);
    } catch (error) {reportError(error,'user-settings.ts:619');
      if (this.destroyed || session !== this.api.sessionToken()) return;
      this.loadError.set(this.errorMessage(error, 'Your settings could not be loaded.'));
    } finally {
      if (!this.destroyed && session === this.api.sessionToken()) {
        this.loading.set(false);
      }
    }
  }

  private populateForm(user: User, settings: UserSettings): void {
    const theme = user.profileTheme ?? DEFAULT_PROFILE_THEME;
    const style = user.displayNameStyle;

    this.form.reset({
      displayName: user.displayName,
      typingIndicator: user.typingIndicator ?? 'typing',
      description: user.description ?? '',
      avatarBackgroundColor: user.profilePicture.backgroundColor,
      storyRingStart: theme.storyRing?.start ?? DEFAULT_STORY_RING.start,
      storyRingEnd: theme.storyRing?.end ?? DEFAULT_STORY_RING.end,
      storyRingAngle: theme.storyRing?.angle ?? DEFAULT_STORY_RING.angle,
      ...this.nameStyleValues(style),
      accentColor: theme.accentColor,
      secondaryAccentColor: theme.secondaryAccentColor,
      controlTextColor: theme.controlTextColor ?? '',
      pageBackgroundColor: theme.pageBackgroundColor,
      pageBackgroundPosition: theme.pageBackgroundPosition,
      pageBackgroundSize: theme.pageBackgroundSize,
      pageBackgroundOverlay: theme.pageBackgroundOverlay,
      contentBackground: theme.contentBackground,
      contentBlurPx: theme.contentBlurPx ?? PROFILE_BACKDROP_BLUR.default,
      dmPermission: settings.dmPermission,
      presenceVisible: user.presenceVisible !== false,
      profileChatPermission: settings.profileChatPermission,
      postsPermission: settings.postsPermission,
      storiesPermission: settings.storiesPermission,
      postSharingEnabled: settings.postSharingEnabled ?? true,
      postViewCountsPublic: settings.postViewCountsPublic ?? true,
      followApprovalRequired: settings.followApprovalRequired ?? false,
    });
    this.loadedProfileRequest = this.buildProfileRequest();
    this.loadedSettings = this.buildSettingsRequest();
  }

  private nameStyleValues(style: DisplayNameStyle | null | undefined) {
    this.hiddenNameGradientLayers.set(new Set());
    this.lockedNameGradientLayers.set(new Set());
    let layers = [defaultNameGradient()];
    if (style?.effect === 'gradient') {
      const colors = [style.colorStop1, style.colorStop2, style.colorStop3].filter((color): color is string => !!color);
      layers = style.layers ?? [{...defaultNameGradient(),
        type: style.type === 'horizontal' || style.type === 'vertical' ? 'linear' : style.type,
        angle: style.type === 'vertical' ? 180 : 90, repeating: true,
        stops: [...colors, colors[0]].map((color, index) => ({color, position: index * 100 / colors.length}))}];
      const inheritedSpeed = (style.animated ?? !style.layers) ? style.animationSpeed : 0;
      layers = layers.map(layer => ({...layer, animationSpeed: layer.animationSpeed ?? inheritedSpeed}));
    }
    this.form.setControl('gradientLayers', gradientLayersForm(layers));

    return {
      displayNameFill: (style?.effect === 'gradient' ? 'gradient' : style && style.colorStop1 !== 'var(--foreground)' ? 'solid' : 'default') as DisplayNameFillChoice,
      nameFont: style?.font ?? 'default',
      colorStop1: style?.colorStop1 ?? '#f8fafc',
      glowColor: style && 'glowColor' in style ? (style.glowColor ?? '#a78bfa') : '#a78bfa',
      outlineColor:
        style && 'outlineColor' in style ? (style.outlineColor ?? '#111827') : '#111827',
      glowEnabled: !!(style && 'glowColor' in style && style.glowColor),
      outlineEnabled: !!(style && 'outlineColor' in style && style.outlineColor),
      glowOffsetX: style?.glowOffsetX ?? 0,
      glowOffsetY: style?.glowOffsetY ?? 0,
      outlineOffsetX: style?.outlineOffsetX ?? 0,
      outlineOffsetY: style?.outlineOffsetY ?? 0,
      outlineWidth: style?.outlineWidth ?? DISPLAY_NAME_STYLE_LIMITS.outlineWidth.default,
      glowRadius: style?.glowRadius ?? DISPLAY_NAME_STYLE_LIMITS.glowRadius.default,
      glowIntensity: style?.glowIntensity ?? DISPLAY_NAME_STYLE_LIMITS.glowIntensity.default,
      letterSpacing: style?.letterSpacing ?? DISPLAY_NAME_STYLE_LIMITS.letterSpacing.default,
    };
  }

  private changedProfileRequest(request: UpdateUserProfileRequest): UpdateUserProfileRequest {
    const loaded = this.loadedProfileRequest;
    if (!loaded) return request;
    const changed = Object.fromEntries(Object.entries(request).filter(([key, value]) =>
      key !== 'clearFields' && JSON.stringify(value) !== JSON.stringify(loaded[key as keyof UpdateUserProfileRequest])));
    const clearFields = request.clearFields?.filter(field => !loaded.clearFields?.includes(field));
    return {...changed, ...(clearFields?.length ? {clearFields} : {})};
  }

  private buildProfileRequest(
    uploadedAvatarMediaID?: UUIDv4,
    uploadedBackgroundMediaID?: UUIDv4,
  ): UpdateUserProfileRequest {
    const controls = this.form.controls;
    const currentUser = this.currentUser();
    const clearFields: Array<
      NonNullable<UpdateUserProfileRequest['clearFields']>[number]
    > = [];
    const avatarMediaID = uploadedAvatarMediaID ?? currentUser?.profilePicture.imageMediaID;
    const backgroundMediaID =
      uploadedBackgroundMediaID ?? currentUser?.profileTheme?.pageBackgroundMediaID;
    const description = controls.description.value.trim();
    const displayNameStyle = this.buildDisplayNameStyle();

    if (this.removeAvatarImage()) {
      clearFields.push('profilePicture.imageMediaID');
    }
    if (!description) {
      clearFields.push('description');
    }
    if (!displayNameStyle) {
      clearFields.push('displayNameStyle');
    }

    return {
      displayName: controls.displayName.value.trim(),
      presenceVisible: controls.presenceVisible.value,
      profilePicture: {
        backgroundColor: this.colorValue(controls.avatarBackgroundColor.value),
        ...(this.removeAvatarImage()
          ? { imageMediaID: null }
          : avatarMediaID
            ? { imageMediaID: avatarMediaID }
            : {}),
      },
      displayNameStyle,
      typingIndicator: controls.typingIndicator.value,
      description: description || null,
      profileTheme: {
        ...(this.storyRing().start !== DEFAULT_STORY_RING.start || this.storyRing().end !== DEFAULT_STORY_RING.end ||
          this.storyRing().angle !== DEFAULT_STORY_RING.angle
          ? {storyRing: this.storyRing()} : {}),
        accentColor: this.colorValue(controls.accentColor.value),
        secondaryAccentColor: this.colorValue(controls.secondaryAccentColor.value),
        ...(controls.controlTextColor.value.trim() ? {controlTextColor: this.colorValue(controls.controlTextColor.value)} : {}),
        ...(!this.removeBackgroundImage() && backgroundMediaID
          ? { pageBackgroundMediaID: backgroundMediaID }
          : {}),
        pageBackgroundColor: this.colorValue(controls.pageBackgroundColor.value),
        pageBackgroundPosition: controls.pageBackgroundPosition.value.trim(),
        pageBackgroundSize: controls.pageBackgroundSize.value,
        pageBackgroundOverlay: controls.pageBackgroundOverlay.value.trim(),
        contentBackground: controls.contentBackground.value.trim(),
        contentBlurPx: controls.contentBlurPx.value,
      },
      ...(clearFields.length ? { clearFields } : {}),
    };
  }

  private buildDisplayNameStyle(): DisplayNameStyle | null {
    const controls = this.form.controls;

    const decorations = {
      ...(controls.nameFont.value !== 'default' ? {font: controls.nameFont.value} : {}),
      letterSpacing: controls.letterSpacing.value,
      ...(controls.glowEnabled.value
        ? {
          glowColor: this.colorValue(controls.glowColor.value),
          ...(controls.glowOffsetX.value ? {glowOffsetX: controls.glowOffsetX.value} : {}),
          ...(controls.glowOffsetY.value ? {glowOffsetY: controls.glowOffsetY.value} : {}),

          glowRadius: controls.glowRadius.value,
          glowIntensity: controls.glowIntensity.value,
        }
        : {}),
      ...(controls.outlineEnabled.value
        ? {
          outlineColor: this.colorValue(controls.outlineColor.value),
          ...(controls.outlineOffsetX.value ? {outlineOffsetX: controls.outlineOffsetX.value} : {}),
          ...(controls.outlineOffsetY.value ? {outlineOffsetY: controls.outlineOffsetY.value} : {}),

          outlineWidth: controls.outlineWidth.value,
        }
        : {}),
    };

    switch (controls.displayNameFill.value) {
      case 'solid':
        return {
          effect: 'solid',
          colorStop1: this.colorValue(controls.colorStop1.value),
          ...decorations,
        };
      case 'gradient': {
        const layers: NameGradientLayer[] = controls.gradientLayers.getRawValue().map(layer => ({...layer,
          stops: layer.stops.map(stop => ({...stop, color: this.colorValue(stop.color)}))}));
        return {
          effect: 'gradient',
          type: 'horizontal',
          layers,
          // Retain the legacy summary fields for readers of older profile data.
          animated: layers.some(layer => (layer.animationSpeed ?? 0) !== 0),
          animationSpeed: layers[0].animationSpeed ?? 0,
          colorStop1: layers[0].stops[0].color,
          colorStop2: layers[0].stops[1].color,
          ...decorations,
        };
      }
      default:
        return controls.nameFont.value !== 'default' || controls.glowEnabled.value || controls.outlineEnabled.value || controls.letterSpacing.value !== 0
          ? {effect: 'solid', colorStop1: 'var(--foreground)', ...decorations} : null;
    }
  }

  private buildSettingsRequest(): UpdateUserSettingsRequest {
    const controls = this.form.controls;
    return {
      dmPermission: controls.dmPermission.value,
      profileChatPermission: controls.profileChatPermission.value,
      postsPermission: controls.postsPermission.value,
      storiesPermission: controls.storiesPermission.value,
      postSharingEnabled: controls.postSharingEnabled.value,
      postViewCountsPublic: controls.postViewCountsPublic.value,
      followApprovalRequired: controls.followApprovalRequired.value,
    };
  }

  private readonly imageSelection = {avatar: 0, background: 0};

  private async setImageFile(target: 'avatar' | 'background', file: File): Promise<void> {
    const selection = ++this.imageSelection[target];
    const session = this.api.sessionToken();
    const current = () => !this.destroyed && selection === this.imageSelection[target] && session === this.api.sessionToken();
    if (needsImagePreparation(file)) {
      try { file = await prepareImageInput(file, target === 'background' ? 2560 : 2048); }
      catch { if (current()) this.saveError.set('Could not prepare this photo.'); return; }
      if (!current()) return;
    }
    if (!ACCEPTED_IMAGE_MIME_TYPES.includes(file.type as typeof ACCEPTED_IMAGE_MIME_TYPES[number])) {
      this.saveError.set('Choose a supported image file.');
      return;
    }
    if (file.size > MAX_MEDIA_FILE_SIZE_BYTES) {
      this.saveError.set('Images must be 100 MB or smaller.');
      return;
    }

    if (target === 'avatar') {
      try {
        const image = await this.imageCrop.prepare(file, 'profile');
        if (!image || !current()) return;
        file = new File([image], 'profile-picture.png', {type: image.type});
      } catch (error) {
        reportError(error, 'profile-picture-crop');
        if (current()) this.saveError.set('Could not prepare profile picture. Choose another image.');
        return;
      }
    }
    const previewUrl = URL.createObjectURL(file);
    if (target === 'avatar') {
      this.avatarFile.set(file);
      this.replacePreviewUrl(this.avatarPreviewUrl, previewUrl);
      this.removeAvatarImage.set(false);
    } else {
      this.backgroundFile.set(file);
      this.replacePreviewUrl(this.backgroundPreviewUrl, previewUrl);
      this.removeBackgroundImage.set(false);
    }
    this.form.markAsDirty();
    this.saveError.set(null);
    this.saveSuccess.set(false);
  }

  private async uploadSelectedImage(
    file: File | null,
    options: UploadMediaFileOptions = {},
  ): Promise<UUIDv4 | undefined> {
    if (!file) {
      return undefined;
    }
    const asset = await this.mediaService.uploadProfileImage(file);
    return asset.mediaID;
  }

  private mediaUrlFor(mediaID: User['profilePicture']['imageMediaID']): string | undefined {
    if (!mediaID) {
      return undefined;
    }
    const asset = this.mediaService.getMediaAssetByID(mediaID);
    return asset?.mimeType.startsWith('image/') ? asset.url : undefined;
  }

  private replacePreviewUrl(target: { set(value: string | null): void; (): string | null }, value: string | null): void {
    this.revokePreviewUrl(target());
    target.set(value);
  }

  private revokePreviewUrl(url: string | null): void {
    if (url?.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
  }

  private errorMessage(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
  }
}
