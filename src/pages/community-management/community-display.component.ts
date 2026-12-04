import {reportError} from '@core/services/report-error';
import {AppNotificationService} from '@core/services/app-notification.service';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import {HlmTextareaImports} from '@spartan-ng/helm/textarea';
import {CommunityDiscoveryComponent} from './community-discovery.component';
import {ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal, viewChild} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {CommunityThemePreview} from '@core/services/community-theme-preview';
import {DEFAULT_COMMUNITY_THEME} from '@core/utils/community-theme';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {CommunityCard} from '@shared/components/community-card/community-card.component';
import {ColorInputComponent} from '@shared/components/color-input/color-input.component';
import {GoogleIcon} from '@shared/components/google-icon/google-icon.component';
import {CommunityManagementContext} from './community-management-context';
import type {CommunityImagePickResult} from '@core/interfaces/prototype-api';
type SelectedImage = Extract<CommunityImagePickResult, {kind: 'selected'}>;
@Component({
  selector: 'app-community-display',
  imports: [HlmSpinnerImports, ColorInputComponent, HlmTextareaImports, CommunityDiscoveryComponent, CommunityCard, GoogleIcon, ReactiveFormsModule, HlmButtonImports, HlmInputImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./management-section.css', './community-display.component.css'],
  template: `<form [formGroup]="form" (ngSubmit)="save()" class="display-form">
    <div class="display-scroll"><div class="display-content">
      @if (!context.community()?.can_edit_branding) { <p role="status">You can view this profile. Editing requires community management permission.</p> }
      <fieldset [disabled]="busy() || !context.community()?.can_edit_branding">
        <legend class="sr-only">Community appearance</legend>
        <div class="community-media-layout">
          <section class="community-images" aria-labelledby="management-images-title">
            <div><h3 id="management-images-title">Community images <span>Optional</span></h3>
            </div>
            <div class="image-options">
              @for (kind of kinds; track kind) {
                <div class="image-option">
                  <div class="image-placeholder" [class.image-placeholder--avatar]="kind === 'avatar'"
                    [class.image-placeholder--banner]="kind === 'banner'" [class.image-placeholder--selected]="!!preview(kind)" aria-hidden="true">
                    @if (preview(kind); as image) { <img [src]="image" alt="" /> }
                    @else { {{ kind === 'avatar' ? communityName().slice(0, 1).toUpperCase() : 'Banner' }} }
                  </div>
                  <div class="image-option__copy"><strong>{{ kind === 'avatar' ? 'Profile picture' : 'Banner' }}</strong>
                    <span>{{ preview(kind) ? 'Image selected' : kind === 'avatar' ? 'Square images work best' : 'A wide image for your community' }}</span></div>
                  <button hlmBtn variant="outline" type="button" [attr.aria-label]="(preview(kind) ? 'Change ' : 'Choose ') + (kind === 'avatar' ? 'profile picture' : 'banner')" (click)="pick(kind)">
                    {{ preview(kind) ? 'Change' : 'Choose' }}</button>
                  @if (preview(kind)) {
                    <button hlmBtn variant="destructive" size="icon-sm" type="button" class="remove-image-button"
                      [attr.aria-label]="kind === 'avatar' ? 'Remove profile picture' : 'Remove banner'" (click)="remove(kind)">
                      <google-icon aria-hidden="true" [size]="18">delete</google-icon></button>
                  }
                </div>
              }
            </div>
          </section>
          <section class="community-preview" aria-labelledby="management-preview-title">
            <div><h3 id="management-preview-title">Community Card preview</h3>
            </div>
            <community-card [communityName]="communityName()" [description]="form.controls.description.value"
              [avatarUrl]="preview('avatar')" [bannerUrl]="preview('banner')"
              [createdAtUnixMs]="context.community()?.created_at_unix_ms ?? null" />
          </section>
        </div>
        <div class="field"><label for="management-name">Community name</label><input hlmInput id="management-name" formControlName="name" maxlength="128" aria-describedby="management-name-help" />
          <span id="management-name-help" class="hint character-count">{{ form.controls.name.value.length }} of 128 characters</span></div>
        <div class="field"><label for="management-description">Description</label><textarea hlmTextarea id="management-description" formControlName="description" maxlength="2048" rows="4" aria-describedby="management-description-help"></textarea>
          <span id="management-description-help" class="hint character-count">{{ form.controls.description.value.length }} of 2,048 characters</span></div>
        <div class="field theme-field"><label for="management-theme">Theme</label>
          <div class="theme-controls">
            <app-color-input inputId="management-theme" pickerLabel="Choose theme color" placeholder="#9333ea" [control]="themeColor" />
            <button hlmBtn type="button" variant="outline" aria-label="Reset theme to default" (click)="resetTheme()">Reset</button>
          </div></div>
        @if (themeColor.invalid && themeColor.dirty) { <p class="error" role="alert">Choose a color or enter a six-digit hex color, such as #9333ea.</p> }
      </fieldset>
      <app-community-discovery [disabled]="busy()" />
      @if (error(); as message) { <p class="error" role="alert">{{ message }}</p> }
      </div></div>
      @if (context.community()?.can_edit_branding || discovery()?.canManage()) { <footer class="actions display-actions" aria-label="Community appearance actions">
        <button hlmBtn type="submit" [disabled]="!canSave()" [attr.aria-busy]="saving()">
          @if (saving()) { <hlm-spinner aria-hidden="true" /> Saving… } @else { Save changes }
        </button>
        <button hlmBtn type="button" variant="outline" [disabled]="busy() || discovery()?.busy() || !!discovery()?.pending() || !hasUnsavedChanges()" (click)="discard()">Discard changes</button>
      </footer> }
    </form>`,
})
export class CommunityDisplayComponent {
  protected readonly context = inject(CommunityManagementContext);
  private readonly destroyRef = inject(DestroyRef);
  private readonly notifications = inject(AppNotificationService);
  protected readonly kinds = ['avatar', 'banner'] as const;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly saving = signal(false);
  private baseline = this.context.community();
  private readonly images = signal<{avatar: SelectedImage | null | undefined; banner: SelectedImage | null | undefined}>({avatar: undefined, banner: undefined});
  protected readonly form = new FormGroup({
    name: new FormControl(this.baseline?.community_name ?? '', {nonNullable: true, validators: [Validators.required, Validators.maxLength(128)]}),
    description: new FormControl(this.baseline?.description ?? '', {nonNullable: true, validators: [Validators.maxLength(2048)]}),
    theme_color: new FormControl(this.baseline?.theme_color ?? '#9333ea', {nonNullable: true, validators: [Validators.required, Validators.pattern(/^#[0-9a-fA-F]{6}$/)]}),
  });
  protected readonly themeColor = this.form.controls.theme_color;
  private readonly themePreview = inject(CommunityThemePreview);
  private readonly themeValue = toSignal(this.themeColor.valueChanges, {initialValue: this.themeColor.value});
  private readonly previewTheme = effect(onCleanup => {
    const color = this.themeValue();
    const communityId = this.context.scope()?.id;
    if (communityId && this.context.community()?.can_edit_branding && /^#[0-9a-f]{6}$/i.test(color)) {
      const preview = {communityId, color: color.toLowerCase()};
      this.themePreview.current.set(preview);
      onCleanup(() => {
        if (this.themePreview.current() === preview) this.themePreview.current.set(null);
      });
    }
  });
  protected resetTheme(): void {
    this.themeColor.setValue(DEFAULT_COMMUNITY_THEME);
    this.themeColor.markAsDirty();
  }
  protected readonly discovery=viewChild(CommunityDiscoveryComponent);
  hasUnsavedChanges(): boolean { return !!this.discovery()?.hasUnsavedChanges() || this.hasBrandingChanges(); }
  protected canSave(): boolean {
    if(this.busy() || this.discovery()?.busy() || !this.hasUnsavedChanges()) return false;
    if(this.hasBrandingChanges() && (!this.context.community()?.can_edit_branding || this.form.invalid || !this.form.controls.name.value.trim())) return false;
    return !this.discovery()?.hasUnsavedChanges() || !!this.discovery()?.canSave();
  }
  protected hasBrandingChanges(): boolean { return !!this.context.scope() && (this.form.dirty || this.images().avatar !== undefined || this.images().banner !== undefined); }
  protected communityName(): string { return this.form.controls.name.value.trim() || 'New community'; }
  protected preview(kind: 'avatar' | 'banner'): string | null {
    const image = this.images()[kind];
    return image === undefined ? this.baseline?.[kind === 'avatar' ? 'avatar_url' : 'banner_url'] ?? null : image?.preview_data_url ?? null;
  }
  protected remove(kind: 'avatar' | 'banner'): void { this.images.update(value => ({...value, [kind]: null})); }
  protected discard(): void {
    if(this.busy() || this.discovery()?.busy() || this.discovery()?.pending()) return;
    this.resetBranding();
    this.discovery()?.discard();
  }
  private resetBranding(): void {
    this.baseline = this.context.community();
    this.images.set({avatar: undefined, banner: undefined});
    this.form.reset({name: this.baseline?.community_name ?? '', description: this.baseline?.description ?? '', theme_color: this.baseline?.theme_color ?? '#9333ea'});
    this.error.set(null);
  }
  protected async pick(kind: 'avatar' | 'banner'): Promise<void> {
    const scope = this.context.scope();
    if (!scope || this.busy() || !this.context.community()?.can_edit_branding) return;
    this.busy.set(true); this.error.set(null);
    try {
      const image = await this.context.prototype.pickCommunityImage(kind);
      if (this.destroyRef.destroyed || this.context.scope() !== scope) return;
      if (image.kind === 'selected') this.images.update(value => ({...value, [kind]: image}));
      if (image.kind === 'unavailable') this.error.set('The image could not be selected. Try a different image.');
    } catch (caughtError) {reportError(caughtError,'community-display.component.ts:116'); if (this.context.scope() === scope) this.error.set('The image could not be selected.'); }
    finally { if (!this.destroyRef.destroyed) this.busy.set(false); }
  }
  protected async save(): Promise<void> {
    const scope = this.context.scope();
    if (!scope || !this.canSave()) return;
    const brandingChanged=this.hasBrandingChanges();
    const visibilityChanged=!!this.discovery()?.hasUnsavedChanges();
    if (brandingChanged && this.context.community()?.branding_revision !== this.baseline?.branding_revision) {
      this.error.set('The community profile changed while you were editing. Discard your changes to load the latest profile.'); return;
    }
    this.busy.set(true); this.saving.set(true); this.error.set(null);
    const images = this.images();
    const reference = (image: SelectedImage | null | undefined) => image ? {content_base64: image.content_base64} : null;
    try {
      if(visibilityChanged && !await this.discovery()!.save()) return;
      if(this.destroyRef.destroyed || this.context.scope() !== scope) return;
      if(!brandingChanged) {this.notifications.sendAppNotification({level: 'success', message: 'Changes saved.'});return;}
      const saved = await this.context.prototype.saveCommunityBranding({community_id: scope.id, expected_revision: this.baseline?.branding_revision ?? '0', ...this.form.getRawValue(),
        theme_color: this.themeColor.value.toLowerCase(),
        avatar: reference(images.avatar), banner: reference(images.banner), keep_avatar: images.avatar === undefined, keep_banner: images.banner === undefined});
      if (this.destroyRef.destroyed || this.context.scope() !== scope) return;
      if (saved) { this.resetBranding(); this.notifications.sendAppNotification({level: 'success', message: visibilityChanged ? 'Changes saved.' : 'Community profile saved.'}); }
      else this.error.set(visibilityChanged ? 'Discoverability was saved, but appearance could not be saved. Your appearance changes are still here; save again to retry.' : this.context.prototype.branding.errorState() ?? 'The profile could not be saved. Your changes are still here; check your access and try again.');
    } catch (caughtError) {reportError(caughtError,'community-display.component.ts:139');
      if (!this.destroyRef.destroyed && this.context.scope() === scope) this.error.set('Changes could not be fully saved. Your remaining changes are still here; save again to retry.');
    } finally { if (!this.destroyRef.destroyed) {this.busy.set(false); this.saving.set(false);} }
  }
}
