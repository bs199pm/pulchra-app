import {ChangeDetectionStrategy, Component, computed, inject, OnInit, signal} from '@angular/core';
import {FormField, form, maxLength, required, submit} from '@angular/forms/signals';
import {Router} from '@angular/router';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import {HlmTextareaImports} from '@spartan-ng/helm/textarea';
import {AppNotificationService} from '@core/services/app-notification.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {CommunityImagePickResult, CommunityImageReference} from '@core/interfaces/prototype-api';
import {CommunityCard} from '@shared/components/community-card/community-card.component';
import {CommunityAvatar} from '@shared/components/community-avatar/community-avatar.component';
import {GoogleIcon} from '@shared/components/google-icon/google-icon.component';

@Component({
  selector: 'app-create-community',
  imports: [FormField, HlmButtonImports, HlmInputImports, HlmSpinnerImports, HlmTextareaImports, CommunityCard, CommunityAvatar, GoogleIcon],
  templateUrl: './create-community.component.html',
  styleUrl: './create-community.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreateCommunity implements OnInit {
  protected readonly prototype = inject(PrototypeCoordinator);
  protected readonly ui = inject(UiCoordinator);
  private readonly router = inject(Router);
  private readonly appNotifications = inject(AppNotificationService);
  private openingCreatedCommunity = false;
  protected readonly initializing = signal(true);
  protected readonly model = this.prototype.setupModel;
  protected readonly avatar = this.prototype.communityAvatar;
  protected readonly banner = this.prototype.communityBanner;
  protected readonly avatarProgress = computed(() => this.prototype.communityImageProgress().avatar);
  protected readonly bannerProgress = computed(() => this.prototype.communityImageProgress().banner);
  protected readonly communityName = computed(() => this.model().displayName.trim() || 'New community');
  protected readonly draftCreatedAtUnixMs = Date.now();
  protected readonly prototypeForm = form(this.model, path => {
    required(path.displayName);
    maxLength(path.displayName, 80);
    maxLength(path.description, 2 * 1024);
  });

  async ngOnInit(): Promise<void> {
    try {
      await Promise.all([this.prototype.initialize(), this.ui.initialize()]);
      await this.prototype.beginAddCommunity();
    } finally {
      this.initializing.set(false);
    }
  }

  canLeave(): boolean {
    return this.openingCreatedCommunity || !this.ui.retainingCreationForm();
  }

  protected async backToHub(): Promise<void> {
    if (this.initializing() || this.prototype.busy() || this.ui.retainingCreationForm()) return;
    // Nothing is submitted until Create. Back only discards the local draft.
    this.prototype.resetCommunityCreationDraft();
    await this.router.navigateByUrl('/community-hub');
  }

  protected setCommunityVisibility(visibility: 'private' | 'public'): void {
    if (!this.prototype.busy()) this.model.update(value => ({...value, visibility}));
  }

  protected createProfile(): void {
    submit(this.prototypeForm.displayName, async () => {
      const input = {
        display_name: this.model().displayName.trim(),
        description: this.model().description.trim(),
        visibility: this.model().visibility,
        avatar: imageReference(this.avatar()),
        banner: imageReference(this.banner()),
      };
      let created = false;
      // Creation publishes the new profile before metadata and unlock finish.
      // Retain the disabled creation form throughout that entire interval.
      await this.ui.changeCommunity(async () => {
        created = await this.prototype.createLocalCommunity(input);
      }, async () => {
        if (!created) return;
        if (this.prototype.error()) this.appNotifications.sendAppNotification({level: 'error', message: this.prototype.error()!, important:true});
        if (!this.ui.unlocked() && !(await this.ui.unlock())) return;
        await this.prototype.refresh();
        this.prototype.startAutomaticConnection();
        this.openingCreatedCommunity = true;
        await this.router.navigateByUrl('/message-boards');
      }, true);
      if (created) this.prototype.resetCommunityCreationDraft();
    });
  }

  protected async chooseCommunityImage(kind: 'avatar' | 'banner'): Promise<void> {
    await this.prototype.pickCommunityImage(kind);
  }

  protected clearCommunityImage(kind: 'avatar' | 'banner'): void {
    this.prototype.clearCommunityImage(kind);
  }

  protected communityImagePreviewFailed(kind: 'avatar' | 'banner'): void {
    this.prototype.reportCommunityImagePreviewFailure(kind);
  }

}

function imageReference(
  selection: Extract<CommunityImagePickResult, {kind: 'selected'}> | null,
): CommunityImageReference | null {
  return selection === null
    ? null
    : {content_base64: selection.content_base64};
}
