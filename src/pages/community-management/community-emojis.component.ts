import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {TablePaginationComponent} from '@shared/components/table-pagination.component';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucidePlus, lucideChevronRight, lucideSearch} from '@ng-icons/lucide';
import {GoogleIcon} from '@shared/components/google-icon/google-icon.component';
import {SoundboardComponent} from '@shared/components/soundboard.component';
import {reportError} from '@core/services/report-error';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, viewChild, untracked} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmTableImports} from '@spartan-ng/helm/table';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmAlertDialogImports} from '@spartan-ng/helm/alert-dialog';
import {CommunityEmojiService, type CommunityEmoji} from '@core/services/community-emoji.service';
import {TRUSTED_OPAQUE_HANDLE_PICKER, type AttachmentPickResult} from '@core/services/file-access/opaque-handle-picker';
import {CommunityManagementContext} from './community-management-context';

type SelectedImage = Extract<AttachmentPickResult, {kind: 'selected'}>;
@Component({
  selector: 'app-community-emojis',
  host: {class: 'table-page'},
  providers: [provideIcons({lucideSearch, lucidePlus, lucideChevronRight})],
  imports: [HlmInputGroupImports, SkeletonLayout, TablePaginationComponent, NgIcon, GoogleIcon, SoundboardComponent, HlmButtonImports, HlmInputImports, HlmTableImports, HlmDialogImports, HlmAlertDialogImports],
  templateUrl: './community-emojis.component.html',
  styleUrls: ['./management-section.css', './community-emojis.component.css', '../../shared/styles/collapsible-tables.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityEmojisComponent {
  protected readonly collapsed = signal(false);
  private readonly soundboard = viewChild(SoundboardComponent);
  protected readonly catalog = inject(CommunityEmojiService);
  private readonly context = inject(CommunityManagementContext);
  private readonly picker = inject(TRUSTED_OPAQUE_HANDLE_PICKER);
  private readonly destroy = inject(DestroyRef);
  protected readonly canManage = computed(() => {
    const access = this.context.capabilities();
    return !!this.context.scope() && access?.kind === 'capabilities' && (BigInt(access.effective_permissions) & (1n << 10n)) !== 0n;
  });
  protected readonly search = signal('');
  protected readonly filtered = computed(() => this.catalog.entries().filter(entry => entry.name.toLowerCase().includes(this.search().trim().toLowerCase())));
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly uploadOpen = signal(false);
  protected readonly name = signal('');
  protected readonly selection = signal<SelectedImage | null>(null);
  protected readonly preview = signal<string | null>(null);
  protected readonly review = signal<CommunityEmoji | null>(null);
  protected readonly renaming = signal<CommunityEmoji | null>(null);
  protected readonly renameName = signal('');
  private renameScope = '';
  private selectionScope = '';
  protected readonly canAdd = computed(() => this.canManage() && this.catalog.available() && !this.busy() && !!this.selection() && /^[a-zA-Z0-9_]{1,32}$/u.test(this.name()));
  protected readonly canRename = computed(() => this.canManage() && this.catalog.available() && !this.busy() && !!this.renaming() && this.renameName() !== this.renaming()?.name && /^[a-zA-Z0-9_]{1,32}$/u.test(this.renameName()));

  constructor() {
    effect(() => {
      const scope = this.context.scope();
      const available = this.catalog.available();
      untracked(() => { if (scope && available) void this.load(); });
    });
  }
  hasUnsavedChanges(): boolean { return !!this.soundboard()?.hasUnsavedChanges() || !!this.context.scope() && (!!this.selection() || !!this.name() || (!!this.renaming() && this.renameName() !== this.renaming()?.name)); }
  isPending(): boolean { return this.busy() || !!this.soundboard()?.isPending(); }
  private current(scope: ReturnType<CommunityManagementContext['scope']>, token: string): boolean {
    return !this.destroy.destroyed && scope === this.context.scope() && token === this.catalog.scopeToken();
  }
  protected async load(): Promise<void> {
    if (this.loading() || !this.catalog.available()) return;
    const scope = this.context.scope(), token = this.catalog.scopeToken();
    this.loading.set(true); this.error.set('');
    try { await this.catalog.refreshAfterChange(); }
    catch (caughtError) {reportError(caughtError,'community-emojis.component.ts:62'); if (this.current(scope, token)) this.error.set('Could not load community emojis. Try again.'); }
    finally { if (this.current(scope, token)) this.loading.set(false); }
  }
  protected openUpload(): void {
    if (this.busy() || !this.canManage() || !this.catalog.available()) return;
    this.discard(); this.notice.set(''); this.uploadOpen.set(true);
  }
  protected closeUpload(): void {
    if (this.busy()) return;
    this.uploadOpen.set(false); this.discard();
  }
  protected discard(): void {
    this.selection.set(null); this.preview.set(null); this.name.set(''); this.error.set('');
  }
  protected async choose(): Promise<void> {
    if (this.busy() || !this.canManage() || !this.catalog.available()) return;
    const scope = this.context.scope(), token = this.catalog.scopeToken();
    this.busy.set(true); this.error.set(''); this.notice.set('');
    const previousPreview = this.preview();
    try {
      const selection = await this.picker.pickAttachment(progress => {
        if (this.current(scope, token)) this.preview.set(progress.previewDataUrl ?? null);
      }, 'community-emoji');
      if (!this.current(scope, token)) return;
      if (selection.kind === 'cancelled') { this.preview.set(previousPreview); return; }
      if (selection.kind !== 'selected' || !selection.previewDataUrl) throw new Error('Could not process this image. Choose another image or animation.');
      this.selection.set(selection); this.preview.set(selection.previewDataUrl); this.selectionScope = token;
      if (!this.name()) this.name.set((selection.displayName ?? 'emoji').replace(/\.[^.]+$/u, '').replace(/[^a-zA-Z0-9_]+/gu, '_').slice(0, 32) || 'emoji');
    } catch (error) {reportError(error,'community-emojis.component.ts:90');
      if (this.current(scope, token)) { this.preview.set(previousPreview); this.error.set(error instanceof Error ? error.message : 'Could not select this image.'); }
    } finally { if (this.current(scope, token)) this.busy.set(false); }
  }
  protected async add(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.canAdd()) return;
    const scope = this.context.scope(), token = this.selectionScope;
    this.busy.set(true); this.error.set(''); this.notice.set('');
    try {
      await this.catalog.upload(this.name(), this.selection()!, token);
      if (this.current(scope, token)) { this.discard(); this.uploadOpen.set(false); this.notice.set('Emoji added.'); }
    } catch (error) {reportError(error,'community-emojis.component.ts:102');
      if (this.current(scope, token)) this.error.set(error instanceof Error ? error.message : 'Could not add this emoji. Try again.');
    } finally { if (this.current(scope, token)) this.busy.set(false); }
  }
  protected async remove(): Promise<void> {
    const emoji = this.review();
    if (!emoji || this.busy() || !this.canManage()) return;
    const scope = this.context.scope(), token = this.catalog.scopeToken();
    this.busy.set(true); this.error.set(''); this.notice.set('');
    try {
      await this.catalog.remove(emoji.id, token);
      if (this.current(scope, token)) { this.review.set(null); this.notice.set('Emoji removed.'); }
    } catch (error) {reportError(error,'community-emojis.component.ts:114');
      if (this.current(scope, token)) this.error.set(error instanceof Error ? error.message : 'Could not remove this emoji. Try again.');
    } finally { if (this.current(scope, token)) this.busy.set(false); }
  }
  protected openRename(emoji: CommunityEmoji): void {
    if (this.busy() || !this.canManage() || !this.catalog.available()) return;
    this.renameScope = this.catalog.scopeToken();
    this.renameName.set(emoji.name); this.renaming.set(emoji); this.error.set(''); this.notice.set('');
  }
  protected closeRename(): void {
    if (this.busy()) return;
    this.renaming.set(null); this.renameName.set(''); this.error.set('');
  }
  protected async rename(event: Event): Promise<void> {
    event.preventDefault();
    const emoji = this.renaming();
    if (!emoji || !this.canRename()) return;
    const scope = this.context.scope(), token = this.renameScope;
    this.busy.set(true); this.error.set(''); this.notice.set('');
    try {
      await this.catalog.rename(emoji.id, this.renameName(), token);
      if (this.current(scope, token)) { this.renaming.set(null); this.renameName.set(''); this.notice.set('Emoji renamed.'); }
    } catch (error) {reportError(error,'community-emojis.component.ts:136');
      if (this.current(scope, token)) this.error.set(error instanceof Error ? error.message : 'Could not rename this emoji. Try again.');
    } finally { if (this.current(scope, token)) this.busy.set(false); }
  }
}
