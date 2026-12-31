import {ChannelUsageComponent} from '../channel-usage/channel-usage.component';
import {ChannelRetentionComponent} from '../channel-retention/channel-retention.component';
import {reportError} from '@core/services/report-error';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, linkedSignal, signal, untracked, viewChild} from '@angular/core';
import {DatePipe, NgTemplateOutlet} from '@angular/common';
import {FormControl} from '@angular/forms';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ColorInputComponent} from '@shared/components/color-input/color-input.component';
import {parseProfileColor} from '@core/utils/profile-color';
import {HlmDropdownMenuImports} from '@spartan-ng/helm/dropdown-menu';
import {ChannelNotificationPreferencesService, NOTIFICATION_MUTE_DURATIONS} from '@core/services/channel-notification-preferences.service';
import type {BrnDialogState} from '@spartan-ng/brain/dialog';
import {AppNotificationService} from '@core/services/app-notification.service';
import {HlmAlertImports} from '@spartan-ng/helm/alert';
import {HlmAlertDialogImports} from '@spartan-ng/helm/alert-dialog';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmEmptyImports} from '@spartan-ng/helm/empty';
import {HlmFieldImports} from '@spartan-ng/helm/field';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {HlmSwitchImports} from '@spartan-ng/helm/switch';
import {HlmTextareaImports} from '@spartan-ng/helm/textarea';
import {MessageBoardService} from '@core/services/message-board.service';
import type {BoardChannel} from '@core/interfaces/message-board';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';
import {GoogleIcon} from '@shared/components/google-icon/google-icon.component';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideHash, lucideChevronRight, lucideUpload, lucideTrash2} from '@ng-icons/lucide';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {AnonymousBoardService} from '@core/services/anonymous-board.service';
import {DEFAULT_CHANNEL_MENTION_COLOR, channelMentionColor, channelMentionPalette} from '@shared/utils/message-mentions';

interface SettingsDraft {
  original?: SettingsDraft;
  channelID: string;
  revision: string;
  name: string;
  description: string;
  captureProtection: boolean;
  nsfw: boolean;
  nsfwMessage: string;
  mentionColor: string | null;
  icon: string | null;
  iconStill: string | null;
  callingEnabled: boolean;
  slowmodeSeconds: number;
  historyDays: number | null;
  customHistory: boolean;
  dirty: boolean;
  extended: boolean;
}

function draftFor(channel: BoardChannel | null): SettingsDraft {
  const historyDays = channel?.historyDays ?? null;
  return {historyDays, customHistory: historyDays !== null && ![0, 7, 30, 90].includes(historyDays), channelID: channel?.channelID ?? '', revision: channel?.revision ?? '',
    name: channel?.name ?? '', description: channel?.description ?? '', nsfw: channel?.nsfw === true,
    captureProtection: channel?.captureProtection === true,
    nsfwMessage: channel?.nsfwMessage ?? '',
    mentionColor: channelMentionColor(channel?.mentionColor) ?? null,
    icon: channel?.mediaID ?? null, iconStill: channel?.stillMediaID ?? null, callingEnabled: channel?.callingEnabled ?? true, slowmodeSeconds: channel?.slowmodeSeconds ?? 0, dirty: false,
    extended: channel?.settingsAvailable === true};
}

// Keep paired fields together when merging a draft with a refreshed channel.
function mergeDraft(draft: SettingsDraft, latest: SettingsDraft): SettingsDraft | null {
  const original = draft.original;
  if (!original || !latest.revision || latest.revision === original.revision) return draft;
  if (latest.channelID !== original.channelID || latest.extended !== original.extended) return null;
  const result = {...latest, dirty: true};
  for (const keys of [['name'], ['description'], ['nsfw','nsfwMessage'], ['icon','iconStill'],
    ['captureProtection'], ['mentionColor'], ['callingEnabled'], ['slowmodeSeconds'], ['historyDays']] as const) {
    if (!keys.some(key => draft[key] !== original[key])) continue;
    if (keys.some(key => latest[key] !== original[key]) && keys.some(key => latest[key] !== draft[key])) return null;
    for (const key of keys) Object.assign(result, {[key]: draft[key]});
  }
  return result;
}

function parseMentionColor(value: string): string | undefined {
  const color = parseProfileColor(value);
  return channelMentionColor(color?.length === 9 && color.endsWith('ff') ? color.slice(0, 7) : color);
}

@Component({
  selector: 'channel-settings-tab',
  providers: [provideIcons({lucideHash, lucideChevronRight, lucideUpload, lucideTrash2})],
  imports: [
    HlmTooltipImports,
    ChannelRetentionComponent,
    ChannelUsageComponent,
    NgIcon,
    ColorInputComponent,
    DatePipe,
    NgTemplateOutlet,
    HlmDropdownMenuImports,
    MediaDisplay,
    GoogleIcon,
    HlmAlertImports,
    HlmAlertDialogImports,
    HlmButtonImports,
    HlmEmptyImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSpinnerImports,
    HlmSwitchImports,
    HlmSelectImports,
    HlmTextareaImports,
  ],
  templateUrl: './channel-settings-tab.component.html',
  styleUrl: './channel-settings-tab.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelSettingsTab {
  readonly historyOptions = [
    {value: 'full', label: 'Full history'}, {value: '0', label: 'Since joining'},
    {value: '7', label: 'Last 7 days'}, {value: '30', label: 'Last 30 days'},
    {value: '90', label: 'Last 90 days'}, {value: 'custom', label: 'Custom'},
  ];
  readonly historyLabel = (value: unknown) => this.historyOptions.find(item => item.value === value)?.label ?? '';
  readonly historyChoice = computed(() => this.draft().customHistory ? 'custom' : String(this.draft().historyDays ?? 'full'));
  readonly historyValid = computed(() => {
    const days = this.draft().historyDays;
    return !this.draft().customHistory || (days !== null && Number.isInteger(days) && days >= 1 && days <= 36500);
  });
  setHistory(value: unknown): void {
    if (!this.historyOptions.some(option => option.value === value)) return;
    const customHistory = value === 'custom';
    this.change({customHistory, historyDays: customHistory ? this.draft().historyDays || 14 : value === 'full' ? null : Number(value)});
  }
  readonly slowmodeOptions = [
    {seconds: 60, label: '1 minute'}, {seconds: 300, label: '5 minutes'}, {seconds: 600, label: '10 minutes'},
    {seconds: 1800, label: '30 minutes'}, {seconds: 3600, label: '1 hour'}, {seconds: 10800, label: '3 hours'},
    {seconds: 28800, label: '8 hours'}, {seconds: 86400, label: '24 hours'},
  ];
  readonly slowmodeLabel = (value: unknown) => this.slowmodeOptions.find(option => option.seconds === value)?.label ?? '';
  setSlowmode(value: unknown): void {
    if (typeof value === 'number' && this.slowmodeOptions.some(option => option.seconds === value)) this.change({slowmodeSeconds: value});
  }
  private readonly appNotifications = inject(AppNotificationService);
  readonly mentionPalette = computed(() => channelMentionPalette(this.draft().mentionColor));
  readonly mentionColorControl = new FormControl(DEFAULT_CHANNEL_MENTION_COLOR, {nonNullable: true,
    validators: control => parseMentionColor(control.value) ? null : {color: true}});
  readonly mentionColorInvalid = signal(false);
  private syncingMentionColor = false;
  resetMentionColor(): void {
    this.syncingMentionColor = true;
    this.mentionColorControl.reset(DEFAULT_CHANNEL_MENTION_COLOR);
    this.syncingMentionColor = false;
    this.mentionColorInvalid.set(false);
    this.change({mentionColor: null});
  }
  readonly notifications = inject(ChannelNotificationPreferencesService);
  readonly muteOptions = NOTIFICATION_MUTE_DURATIONS;
  readonly mutedUntil = computed(() => this.notifications.mutedUntil(this.channelID()));
  constructor() {
    effect(() => { this.channelID(); untracked(() => void this.notifications.load()); });
    this.mentionColorControl.valueChanges.pipe(takeUntilDestroyed()).subscribe(value => {
      if (this.syncingMentionColor) return;
      const color = parseMentionColor(value);
      this.mentionColorInvalid.set(!color);
      this.change(color ? {mentionColor: color} : {});
    });
    effect(() => {
      const draft = this.draft();
      const disabled = this.busy() || !this.editable() || !this.presentationAvailable();
      untracked(() => {
        this.syncingMentionColor = true;
        if (!draft.dirty) {
          this.mentionColorControl.reset(draft.mentionColor ?? DEFAULT_CHANNEL_MENTION_COLOR);
          this.mentionColorInvalid.set(false);
        }
        if (disabled !== this.mentionColorControl.disabled) {
          if (disabled) this.mentionColorControl.disable();
          else this.mentionColorControl.enable();
        }
        this.syncingMentionColor = false;
      });
    });
  }
  readonly anonymous = inject(AnonymousBoardService);
  async enableAnonymous(): Promise<void> {
    if (this.busy() || !this.editable()) return;
    this.pending.set(true); this.error.set('');
    try { await this.anonymous.enable(); }
    catch (error) {reportError(error,'channel-settings-tab.component.ts:125'); this.error.set(error instanceof Error ? error.message : 'Anonymous channel setup could not be saved.'); }
    finally { this.pending.set(false); }
  }
  readonly boards = inject(MessageBoardService);
  private readonly picker = inject(TRUSTED_OPAQUE_HANDLE_PICKER);
  private readonly destroyRef = inject(DestroyRef);
  readonly channelID = input.required<string>();
  readonly active = input(true);
  readonly pending = signal(false);
  readonly uploading = signal(false);
  readonly retention = viewChild(ChannelRetentionComponent);
  readonly busy = computed(() => this.pending() || this.uploading() || !!this.retention()?.busy() || !!this.retention()?.pending());
  readonly dirty = computed(() => this.draft().dirty || !!this.retention()?.dirty());
  readonly canSave = computed(() => !this.busy() && this.dirty()
    && (!this.draft().dirty || this.editable() && !!this.draft().name.trim() && !this.nsfwMessageError() && !this.mentionColorInvalid() && this.historyValid())
    && (!this.retention()?.dirty() || !!this.retention()?.valid()));
  readonly nsfwMessageError = computed(() => this.draft().nsfwMessage.length > 1000 ? 'Use 1,000 characters or fewer.' : '');
  readonly error = linkedSignal(() => { this.channelID(); return ''; });
  readonly notice = linkedSignal(() => { this.channelID(); return ''; });
  readonly deleteDialogState = linkedSignal<BrnDialogState>(() => { this.channelID(); return 'closed'; });
  readonly channel = computed(() =>
    this.boards.boardChannels().find((channel) => channel.channelID === this.channelID()) ?? null,
  );
  readonly editable = computed(() => this.boards.canManageChannel(this.channelID()));
  readonly presentationAvailable = computed(() => this.channel()?.settingsAvailable === true
    || this.channel()?.nsfwMessage !== undefined && this.channel()?.mentionColor !== undefined);
  readonly canUploadIcon = computed(() => this.editable() && this.presentationAvailable()
    && this.boards.canShareMedia(this.channelID()));
  readonly draft = linkedSignal<BoardChannel | null, SettingsDraft>({
    source: this.channel,
    computation: (channel, previous) => previous !== undefined && previous.value.channelID === channel?.channelID && previous.value.dirty
      ? previous.value : draftFor(channel),
  });

  change(values: Partial<SettingsDraft>): void {
    this.draft.update(draft => ({...draft, ...values, original: draft.original ?? draft, dirty: true}));
    this.error.set('');
    this.notice.set('');
  }

  reset(): void {
    if (this.busy()) return;
    this.retention()?.reset();
    this.draft.set(draftFor(this.channel()));
    this.error.set('');
    this.notice.set('');
  }

  async uploadIcon(): Promise<void> {
    if (this.busy() || !this.canUploadIcon()) return;
    const channelID = this.channelID();
    this.uploading.set(true);
    this.error.set('');
    try {
      const picked = await this.picker.pickAttachment(undefined, 'channel-icon');
      if (this.destroyRef.destroyed || this.channelID() !== channelID || picked.kind === 'cancelled') return;
      if (picked.kind !== 'selected') throw new Error('The image picker is unavailable.');
      if (!picked.mediaType?.startsWith('image/')) throw new Error('Choose an image for the channel icon.');
      const uploaded = await this.boards.uploadChannelIcon(picked, channelID);
      if (this.destroyRef.destroyed || this.channelID() !== channelID) return;
      const icon = uploaded.icon;
      const iconStill = uploaded.still;
      this.change({icon, iconStill});
    } catch (error) {reportError(error,'channel-settings-tab.component.ts:187');
      if (!this.destroyRef.destroyed && this.channelID() === channelID) {
          this.appNotifications.sendAppNotification({level: 'error', message: error instanceof Error ? error.message : 'The channel image could not be uploaded.'});
      }
    } finally { this.uploading.set(false); }
  }

  async save(): Promise<void> {
    if (!this.canSave()) return;
    const draft = mergeDraft(this.draft(), draftFor(this.channel()));
    if (!draft) {
      this.error.set('A setting you edited has changed. Your edits are still here. Reset to load the latest settings.');
      return;
    }
    const settingsAvailable = this.channel()?.settingsAvailable === true;
    if (draft.dirty && draft.extended && !settingsAvailable) {
      this.error.set('Channel settings are currently unavailable. Your edits are still here; reconnect and try again.');
      return;
    }
    this.pending.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      if (draft.dirty) {
        const args = [draft.channelID, draft.name, draft.description, draft.nsfw] as const;
        const saved = settingsAvailable || this.presentationAvailable()
          ? await this.boards.updateChannel(...args, {icon: draft.icon,
              iconStill: draft.icon ? draft.iconStill : null,
              callingEnabled: draft.callingEnabled, ...(this.channel()?.historyDays !== undefined ? {historyDays: draft.historyDays} : {}), ...(this.channel()?.captureProtection !== undefined ? {captureProtection: draft.captureProtection} : {}), ...(this.channel()?.slowmodeSeconds !== undefined ? {slowmodeSeconds: draft.slowmodeSeconds} : {}), expectedRevision: draft.revision, nsfwMessage: draft.nsfwMessage.trim(), mentionColor: draft.mentionColor})
          : await this.boards.updateChannel(...args, undefined, draft.revision);
        if (this.destroyRef.destroyed || this.channelID() !== draft.channelID) return;
        if (!saved) {
          this.error.set('Changes could not be saved. The board may have changed or your permission may have expired. Your edits are still here.');
          return;
        } else {
          this.draft.set(draftFor(this.channel()));
        }
      }
      if (this.destroyRef.destroyed || this.channelID() !== draft.channelID) return;
      const retention = this.retention();
      if (retention?.dirty()) {
        if (draft.dirty) await retention.load();
        if (this.destroyRef.destroyed || this.channelID() !== draft.channelID) return;
        await retention.save();
      }
      if (!this.destroyRef.destroyed && this.channelID() === draft.channelID && !this.dirty() && !retention?.pending()) this.notice.set('Changes saved.');
    } catch (caughtError) {reportError(caughtError,'channel-settings-tab.component.ts:219');
      if (!this.destroyRef.destroyed && this.channelID() === draft.channelID) this.error.set('Changes could not be saved. Your edits are still here.');
    } finally {
      this.pending.set(false);
    }
  }

  async remove(): Promise<void> {
    if (this.busy() || !this.editable()) return;
    this.pending.set(true);
    try {
      if (!await this.boards.deleteChannel(this.channelID())) {
        this.appNotifications.sendAppNotification({level: 'error', message: 'The message board could not be deleted.', important: true});
      } else {
        this.deleteDialogState.set('closed');
      }
    } finally {
      this.pending.set(false);
    }
  }
}
