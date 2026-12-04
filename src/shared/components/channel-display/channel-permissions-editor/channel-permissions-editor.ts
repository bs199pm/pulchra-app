import {reportError} from '@core/services/report-error';
import {
  Component,
  Input,
  OnChanges,
  SimpleChanges,
  computed,
  inject,
  signal
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight, lucideTrash2 } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCollapsibleImports } from '@spartan-ng/helm/collapsible';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmItemImports } from '@spartan-ng/helm/item';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmToggleGroupImports } from '@spartan-ng/helm/toggle-group';

import {
  ChannelService,
  type ChannelPermissionOverwrite,
  type ChannelPermissionSubjectType
} from '@core/services/channel.service';
import {
  RoleCatalogService,
  type RoleCatalogEntry
} from '@core/services/role-catalog.service';
import {
  UserService,
  type PublicUserProfile
} from '@core/services/user.service';
import { toUUID } from '@core/utils/uuid.utils';
import { MentionRoleSearchComponent } from '../../mention-role-search/mention-role-search';
import { MentionUserSearchComponent } from '../../mention-user-search/mention-user-search';
import { Skeleton } from '../../skeleton/skeleton';
import { UserDisplayComponent } from '../../user-display/user-display';

type PermissionSetting = 'inherit' | 'allow' | 'deny';

interface PermissionGroup {
  readonly label: string;
  readonly permissions: readonly string[];
}

interface OverwriteSection {
  readonly subjectType: ChannelPermissionSubjectType;
  readonly title: string;
  readonly description: string;
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly overwrites: readonly ChannelPermissionOverwrite[];
}

const VIEW_CHANNEL_PERMISSION = 'channel.view';
const NON_OVERRIDABLE_ROLE_REASONS: Readonly<Record<string, string>> = {
  site_administrator: 'Always has access'
};

const PERMISSION_GROUP_LABELS: Readonly<Record<string, string>> = {
  call: 'Calls',
  call_participant: 'Calls',
  channel_audience: 'Channel visibility',
  channel: 'Channel management',
  channel_media: 'Messages and media',
  channel_read_state: 'Messages and media',
  media: 'Messages and media',
  message: 'Messages and media'
};

const PERMISSION_LABELS: Readonly<Record<string, string>> = {
  'call.active.view': 'See the active call',
  'call.audio_state.update': 'Change own microphone state',
  'call.create': 'Start calls',
  'call.end': 'End calls',
  'call.join': 'Join calls',
  'call.leave': 'Leave calls',
  'call.screen_share_state.update': 'Share own screen',
  'call.video_state.update': 'Change own camera state',
  'call.view': 'View call room',
  'call_participant.list': 'View call roster',
  'channel_audience.list': 'View channel members tab',
  'channel.anonymous_mode.update': 'Change anonymous posting',
  'channel.calling.update': 'Change calling availability',
  'channel.delete': 'Delete channel',
  'channel.description.update': 'Edit channel description',
  'channel.group.update': 'Move between groups',
  'channel.icon.update': 'Edit channel icon',
  'channel.name.update': 'Edit channel name',
  'channel.permissions.manage': 'Manage channel access',
  'channel.position.update': 'Reorder channel',
  'channel.typing.update': 'Send typing status',
  'channel.unwatch': 'Stop watching channel',
  'channel.view': 'View channel',
  'channel.watch': 'Watch channel',
  'channel_media.list': 'Browse channel media',
  'channel_read_state.list': 'View message read state',
  'channel_read_state.update': 'Update message read state',
  'media.attach': 'Attach uploaded media',
  'media.detach': 'Remove attached media',
  'media.download': 'Download media',
  'media.spoiler.set': 'Mark media as a spoiler',
  'media.view': 'View media',
  'message.attachment.add': 'Add message attachments',
  'message.attachment.delete': 'Delete own message attachments',
  'message.batch_view': 'Load multiple messages',
  'message.channel_mention.create': 'Mention channels',
  'message.create': 'Send messages',
  'message.delete': 'Delete own messages',
  'message.delete.any': 'Delete any message',
  'message.forward': 'Forward messages',
  'message.history.view': 'View message history',
  'message.list': 'List messages',
  'message.pin': 'Pin messages',
  'message.pinned_list': 'View pinned messages',
  'message.reaction.create': 'Add reactions',
  'message.reaction.delete': 'Remove own reactions',
  'message.reaction_identity.view': 'See who reacted',
  'message.reply.create': 'Reply to messages',
  'message.role_mention.create': 'Mention roles',
  'message.text.update': 'Edit own messages',
  'message.text.update.any': 'Edit any message',
  'message.unpin': 'Unpin messages',
  'message.user_mention.create': 'Mention people',
  'message.view': 'View individual messages'
};

@Component({
  selector: 'channel-permissions-editor',
  templateUrl: './channel-permissions-editor.html',
  styleUrl: './channel-permissions-editor.css',
  imports: [
    MentionRoleSearchComponent,
    MentionUserSearchComponent,
    UserDisplayComponent,
    NgIcon,
    HlmAlertImports,
    HlmBadgeImports,
    HlmButtonImports,
    HlmCollapsibleImports,
    HlmEmptyImports,
    HlmFieldImports,
    HlmInputImports,
    HlmItemImports,
    HlmSpinnerImports,
    HlmToggleGroupImports,
    Skeleton
  ],
  providers: [provideIcons({ lucideChevronRight, lucideTrash2 })]
})
export class ChannelPermissionsEditorComponent implements OnChanges {
  readonly loadingPlaceholders = [0, 1, 2, 3, 4];

  private readonly channelService = inject(ChannelService);
  private readonly roleCatalog = inject(RoleCatalogService);
  private readonly userService = inject(UserService);
  private loadVersion = 0;

  @Input({ required: true }) channelID?: string;
  @Input() editable = false;

  readonly overwrites = signal<ChannelPermissionOverwrite[]>([]);
  readonly availablePermissions = signal<string[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly deletingSubjectKey = signal<string | undefined>(undefined);
  readonly error = signal<string | undefined>(undefined);
  readonly notice = signal<string | undefined>(undefined);
  readonly selectedSubjectType = signal<ChannelPermissionSubjectType | undefined>(undefined);
  readonly selectedSubjectID = signal<string | undefined>(undefined);
  readonly selectedSubjectLabel = signal('');
  readonly allow = signal<ReadonlySet<string>>(new Set());
  readonly deny = signal<ReadonlySet<string>>(new Set());
  readonly roleQuery = signal('');
  readonly userQuery = signal('');
  readonly addingSubjectType = signal<ChannelPermissionSubjectType | undefined>(undefined);
  readonly addSubjectNotice = signal<string | undefined>(undefined);
  readonly userLabels = signal<Readonly<Record<string, string>>>({});
  readonly nonOverridableRoleReasons = NON_OVERRIDABLE_ROLE_REASONS;
  readonly memberRole = computed(() => this.roleCatalog.getRole('member'));

  readonly overwriteSections = computed<readonly OverwriteSection[]>(() => [
    {
      subjectType: 'role',
      title: 'Role overrides',
      description: 'Channel-specific access for everyone with a role.',
      emptyTitle: 'No role overrides',
      emptyDescription: 'No roles have custom access to this channel.',
      overwrites: this.overwrites().filter(overwrite =>
        overwrite.subjectType === 'role' && overwrite.subjectID !== 'member'
      )
    },
    {
      subjectType: 'user',
      title: 'Member overrides',
      description: 'Channel-specific access for individual members.',
      emptyTitle: 'No member overrides',
      emptyDescription: 'No individual members have custom access to this channel.',
      overwrites: this.overwrites().filter(overwrite => overwrite.subjectType === 'user')
    }
  ]);

  readonly permissionGroups = computed<readonly PermissionGroup[]>(() => {
    const grouped = new Map<string, string[]>();
    for (const permission of this.availablePermissions()) {
      if (permission === VIEW_CHANNEL_PERMISSION) {
        continue;
      }
      const namespace = permission.split('.')[0];
      const label = PERMISSION_GROUP_LABELS[namespace] ?? 'Other';
      grouped.set(label, [...(grouped.get(label) ?? []), permission]);
    }
    return [...grouped.entries()].map(([label, permissions]) => ({
      label,
      permissions
    }));
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['channelID']) {
      this.clearSelection();
      void this.load();
    }
  }

  async load(): Promise<void> {
    const channelID = this.channelID;
    if (!channelID || !this.editable) {
      this.overwrites.set([]);
      this.availablePermissions.set([]);
      return;
    }
    const version = ++this.loadVersion;
    this.loading.set(true);
    this.error.set(undefined);
    void this.roleCatalog.load().catch((caughtError) => {reportError(caughtError,'channel-permissions-editor.ts:239');return undefined;});
    try {
      const response = await this.channelService
        .listChannelPermissionOverwritesFromApi(channelID);
      if (version !== this.loadVersion) {
        return;
      }
      this.overwrites.set(response.items);
      this.availablePermissions.set(response.availablePermissions);
      this.loadUserLabels(response.items);
      const selectedType = this.selectedSubjectType();
      const selectedID = this.selectedSubjectID();
      if (selectedType && selectedID) {
        const refreshed = response.items.find(item =>
          item.subjectType === selectedType && item.subjectID === selectedID
        );
        if (refreshed) {
          this.selectOverwrite(refreshed);
        }
      }
    } catch (error) {reportError(error,'channel-permissions-editor.ts:259');
      if (version === this.loadVersion) {
        this.error.set(this.errorMessage(error, 'Failed to load channel access rules.'));
      }
    } finally {
      if (version === this.loadVersion) {
        this.loading.set(false);
      }
    }
  }

  selectOverwrite(overwrite: ChannelPermissionOverwrite): void {
    this.selectedSubjectType.set(overwrite.subjectType);
    this.selectedSubjectID.set(overwrite.subjectID);
    this.selectedSubjectLabel.set(this.subjectLabel(overwrite));
    this.allow.set(new Set(overwrite.allow));
    this.deny.set(new Set(overwrite.deny));
    this.addingSubjectType.set(undefined);
    this.error.set(undefined);
    this.notice.set(undefined);
  }

  selectMember(): void {
    this.selectSubject('role', 'member', '@member');
  }

  selectRole(role: RoleCatalogEntry): void {
    if (role.role === 'site_administrator') {
      this.addSubjectNotice.set(
        'Site administrators always have access to every channel and cannot be changed here.'
      );
      return;
    }
    this.selectSubject('role', role.role, `@${role.displayName}`);
  }

  selectUser(user: Partial<PublicUserProfile>): void {
    if (!user.userID) {
      return;
    }
    const label = user.displayName || user.username || this.shortUserLabel(user.userID);
    this.userLabels.update(labels => ({ ...labels, [user.userID!]: label }));
    this.selectSubject('user', user.userID, label);
  }

  beginAdd(subjectType: ChannelPermissionSubjectType): void {
    this.addingSubjectType.set(subjectType);
    this.roleQuery.set('');
    this.userQuery.set('');
    this.addSubjectNotice.set(undefined);
    this.clearSelectedRule();
  }

  cancelAdd(): void {
    this.addingSubjectType.set(undefined);
    this.roleQuery.set('');
    this.userQuery.set('');
    this.addSubjectNotice.set(undefined);
  }

  setRoleQuery(query: string): void {
    this.roleQuery.set(query);
    this.addSubjectNotice.set(undefined);
  }

  cancelEdit(): void {
    this.clearSelection();
  }

  permissionSetting(permission: string): PermissionSetting {
    if (this.allow().has(permission)) {
      return 'allow';
    }
    if (this.deny().has(permission)) {
      return 'deny';
    }
    return 'inherit';
  }

  setPermission(permission: string, setting: PermissionSetting): void {
    if (!this.editable || this.saving()) {
      return;
    }
    const allow = new Set(this.allow());
    const deny = new Set(this.deny());
    allow.delete(permission);
    deny.delete(permission);
    if (setting === 'allow') {
      allow.add(permission);
    } else if (setting === 'deny') {
      deny.add(permission);
    }
    this.allow.set(allow);
    this.deny.set(deny);
    this.notice.set(undefined);
  }

  async save(): Promise<void> {
    const channelID = this.channelID;
    const subjectType = this.selectedSubjectType();
    const subjectID = this.selectedSubjectID();
    if (!channelID || !subjectType || !subjectID || this.saving()) {
      return;
    }
    if (this.allow().size === 0 && this.deny().size === 0) {
      this.error.set('Choose at least one Allow or Block setting, or remove this access rule.');
      return;
    }
    this.saving.set(true);
    this.error.set(undefined);
    this.notice.set(undefined);
    try {
      const saved = await this.channelService.putChannelPermissionOverwriteInApi(
        channelID,
        subjectType,
        subjectID,
        { allow: [...this.allow()], deny: [...this.deny()] }
      );
      this.upsertOverwrite(saved);
      this.selectOverwrite(saved);
      this.notice.set('Channel access saved.');
    } catch (error) {reportError(error,'channel-permissions-editor.ts:380');
      this.error.set(this.errorMessage(error, 'Failed to save channel access.'));
    } finally {
      this.saving.set(false);
    }
  }

  async remove(): Promise<void> {
    const subjectType = this.selectedSubjectType();
    const subjectID = this.selectedSubjectID();
    if (!subjectType || !subjectID) {
      return;
    }
    await this.deleteOverwrite(subjectType, subjectID);
  }

  async removeOverwrite(overwrite: ChannelPermissionOverwrite): Promise<void> {
    await this.deleteOverwrite(overwrite.subjectType, overwrite.subjectID);
  }

  isDeletingOverwrite(overwrite: ChannelPermissionOverwrite): boolean {
    return this.deletingSubjectKey() === this.overwriteKey(
      overwrite.subjectType,
      overwrite.subjectID
    );
  }

  private async deleteOverwrite(
    subjectType: ChannelPermissionSubjectType,
    subjectID: string
  ): Promise<void> {
    const channelID = this.channelID;
    if (!channelID || this.saving()) {
      return;
    }
    const subjectLabel = this.subjectLabel({ subjectType, subjectID });
    const subjectKey = this.overwriteKey(subjectType, subjectID);
    this.saving.set(true);
    this.deletingSubjectKey.set(subjectKey);
    this.error.set(undefined);
    this.notice.set(undefined);
    try {
      await this.channelService.deleteChannelPermissionOverwriteFromApi(
        channelID,
        subjectType,
        subjectID
      );
      this.overwrites.update(items => items.filter(item =>
        item.subjectType !== subjectType || item.subjectID !== subjectID
      ));
      if (
        this.selectedSubjectType() === subjectType
        && this.selectedSubjectID() === subjectID
      ) {
        this.clearSelection();
      }
      this.notice.set(subjectType === 'role' && subjectID === 'member'
        ? 'Default access reset. This channel is hidden until access is granted.'
        : `${subjectLabel} access removed.`);
    } catch (error) {reportError(error,'channel-permissions-editor.ts:439');
      this.error.set(this.errorMessage(error, 'Failed to remove channel access.'));
    } finally {
      if (this.deletingSubjectKey() === subjectKey) {
        this.deletingSubjectKey.set(undefined);
      }
      this.saving.set(false);
    }
  }

  permissionLabel(permission: string): string {
    return PERMISSION_LABELS[permission] ?? permission
      .split('.')
      .map(part => part.replaceAll('_', ' '))
      .join(' / ');
  }

  subjectLabel(overwrite: Pick<ChannelPermissionOverwrite, 'subjectType' | 'subjectID'>): string {
    if (overwrite.subjectType === 'role') {
      if (overwrite.subjectID === 'member') {
        return '@member';
      }
      const role = this.roleCatalog.getRole(overwrite.subjectID);
      return `@${role?.displayName ?? overwrite.subjectID.replaceAll('_', ' ')}`;
    }
    return this.userLabels()[overwrite.subjectID] ?? this.shortUserLabel(overwrite.subjectID);
  }

  selectedLabel(): string {
    const subjectType = this.selectedSubjectType();
    const subjectID = this.selectedSubjectID();
    if (!subjectType || !subjectID) {
      return '';
    }
    return this.subjectLabel({ subjectType, subjectID }) || this.selectedSubjectLabel();
  }

  advancedSettingCount(): number {
    return new Set([
      ...[...this.allow()].filter(permission => permission !== VIEW_CHANNEL_PERMISSION),
      ...[...this.deny()].filter(permission => permission !== VIEW_CHANNEL_PERMISSION)
    ]).size;
  }

  isEditingMember(): boolean {
    return this.selectedSubjectType() === 'role' && this.selectedSubjectID() === 'member';
  }

  private selectSubject(
    subjectType: ChannelPermissionSubjectType,
    subjectID: string,
    label: string
  ): void {
    const existing = this.overwrites().find(item =>
      item.subjectType === subjectType && item.subjectID === subjectID
    );
    if (existing) {
      this.selectOverwrite(existing);
      return;
    }
    this.selectedSubjectType.set(subjectType);
    this.selectedSubjectID.set(subjectID);
    this.selectedSubjectLabel.set(label);
    this.allow.set(new Set([VIEW_CHANNEL_PERMISSION]));
    this.deny.set(new Set());
    this.addingSubjectType.set(undefined);
    this.error.set(undefined);
    this.notice.set(undefined);
    this.addSubjectNotice.set(undefined);
  }

  private upsertOverwrite(saved: ChannelPermissionOverwrite): void {
    this.overwrites.update(items => [
      ...items.filter(item =>
        item.subjectType !== saved.subjectType || item.subjectID !== saved.subjectID
      ),
      saved
    ].sort((left, right) => this.subjectLabel(left).localeCompare(this.subjectLabel(right))));
  }

  private loadUserLabels(overwrites: readonly ChannelPermissionOverwrite[]): void {
    const userIDs = [...new Set(overwrites
      .filter(overwrite => overwrite.subjectType === 'user')
      .map(overwrite => overwrite.subjectID)
      .filter(userID => !this.userLabels()[userID]))];
    void this.userService.loadUserSummaries(userIDs)
      .then(() => {
        this.userLabels.update(labels => ({
          ...labels,
          ...Object.fromEntries(userIDs.map(userID => {
            const user = this.userService.getUserByID(toUUID(userID));
            return [
              userID,
              user?.displayName || user?.username || this.shortUserLabel(userID)
            ];
          }))
        }));
      })
      .catch((caughtError) => {reportError(caughtError,'channel-permissions-editor.ts:524');return undefined;});
  }

  private shortUserLabel(userID: string): string {
    return `User ${userID.slice(0, 8)}`;
  }

  private overwriteKey(
    subjectType: ChannelPermissionSubjectType,
    subjectID: string
  ): string {
    return `${subjectType}:${subjectID}`;
  }

  private clearSelectedRule(): void {
    this.selectedSubjectType.set(undefined);
    this.selectedSubjectID.set(undefined);
    this.selectedSubjectLabel.set('');
    this.allow.set(new Set());
    this.deny.set(new Set());
  }

  private clearSelection(): void {
    this.clearSelectedRule();
    this.addingSubjectType.set(undefined);
  }

  private errorMessage(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
  }
}
