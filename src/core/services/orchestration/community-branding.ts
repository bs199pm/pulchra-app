import {inject, signal, type WritableSignal} from '@angular/core';
import {PROTOTYPE_CLIENT, type CommunityImagePickResult, type CommunitySummary, type CommunityBrandingUpdate, type PrototypeProfileState} from '@core/interfaces/prototype-api';
import {NativeDialogTracker} from '../native-dialog-tracker';
import {PrototypeBoundaryError} from '../sdk-prototype-client';
import {reportError} from '../report-error';
import {UiCoordinator} from './ui-coordinator';
import {PrototypeWorkflow} from './prototype-workflow';

type SelectedCommunityImage = Extract<CommunityImagePickResult, {kind: 'selected'}>;
export interface CommunityImageProgress {
  phase: 'idle' | 'processing' | 'ready' | 'cancelled' | 'failed';
  message: string;
}

const INITIAL_COMMUNITY_IMAGE_PROGRESS: CommunityImageProgress = {
  phase: 'idle',
  message: '',
};

/** Community appearance and image preparation, independent of account transitions. */
export class CommunityBranding {
  readonly communityAvatar = signal<SelectedCommunityImage | null>(null);
  readonly communityBanner = signal<SelectedCommunityImage | null>(null);
  private readonly communityImageProgressState = signal<
    Record<'avatar' | 'banner', CommunityImageProgress>
  >({
    avatar: INITIAL_COMMUNITY_IMAGE_PROGRESS,
    banner: INITIAL_COMMUNITY_IMAGE_PROGRESS,
  });
  private readonly workflow = new PrototypeWorkflow();
  private readonly picker = new PrototypeWorkflow();
  private imageRevision = 0;
  private readonly client = inject(PROTOTYPE_CLIENT);
  private readonly ui = inject(UiCoordinator);
  private readonly nativeDialogs = inject(NativeDialogTracker);
  readonly busy = this.workflow.busy.asReadonly();
  readonly picking = this.picker.busy.asReadonly();
  readonly errorState = this.workflow.error;
  readonly messageState = this.workflow.message;
  readonly communityImageProgress = this.communityImageProgressState.asReadonly();

  constructor(private readonly profileState: WritableSignal<PrototypeProfileState | null>,
    private readonly communitiesState: WritableSignal<readonly CommunitySummary[]>) {}

  clearImages(): void {
    this.imageRevision++;
    this.clearCommunityImage('avatar');
    this.clearCommunityImage('banner');
  }

  async saveCommunityBranding(update: CommunityBrandingUpdate): Promise<boolean> {
    const profile = this.profileState();
    const session = this.ui.unlockReceipt();
    const current = () => this.ui.unlocked() && this.profileState() === profile && this.ui.unlockReceipt() === session;
    if (!current()) return false;
    let saved = false;
    let conflict = false;
    await this.workflow.run(async () => {
      if (!this.client.updateCommunityBranding) throw new Error('Community editing requires an updated desktop.');
      try { await this.client.updateCommunityBranding(update); }
      catch (error) {reportError(error,'community-branding:save');
        if (!current()) return;
        conflict = error instanceof PrototypeBoundaryError && error.kind === 'conflict';
        if (conflict) {
          try {
            const latest = await this.loadCommunityImages(await this.client.listCommunities());
            if (current()) this.communitiesState.set(latest);
          } catch (caughtError) {reportError(caughtError,'community-branding:conflict'); /* Preserve the conflict result if refreshing is unavailable. */ }
        }
        throw error;
      }
      if (!current()) return;
      const communities = await this.loadCommunityImages(await this.client.listCommunities());
      if (!current()) return;
      this.communitiesState.set(communities);
      saved = true;
    }, 'The profile save could not be confirmed. Refresh before trying again.', current);
    if (conflict && current()) this.errorState.set('The community profile changed while you were editing. Discard your changes to load the latest profile.');
    return saved;
  }
  clearCommunityImage(kind: 'avatar' | 'banner'): void {
    if (kind === 'avatar') this.communityAvatar.set(null);
    else this.communityBanner.set(null);
    this.setCommunityImageProgress(kind, INITIAL_COMMUNITY_IMAGE_PROGRESS);
  }

  reportCommunityImagePreviewFailure(kind: 'avatar' | 'banner'): void {
    if (kind === 'avatar') this.communityAvatar.set(null);
    else this.communityBanner.set(null);
    this.messageState.set(null);
    this.setCommunityImageProgress(kind, {
      phase: 'failed',
      message: 'The prepared preview could not be displayed. Try another image.',
    });
  }

  async pickCommunityImage(kind: 'avatar' | 'banner'): Promise<CommunityImagePickResult> {
    const revision = this.imageRevision;
    let result: CommunityImagePickResult = {kind: 'unavailable'};
    await this.picker.run(async () => {
      this.setCommunityImageProgress(kind, INITIAL_COMMUNITY_IMAGE_PROGRESS);
      try {
        result = await this.nativeDialogs.run(() => this.client.pickCommunityImage(kind, () => {
          if (revision !== this.imageRevision) return;
          this.setCommunityImageProgress(kind, {
            phase: 'processing',
            message: 'Preparing image… This can take a moment.',
          });
        }));
        if (revision !== this.imageRevision) return;
        if (result.kind === 'selected') {
          if (kind === 'avatar') this.communityAvatar.set(result);
          else this.communityBanner.set(result);
          this.setCommunityImageProgress(kind, {
            phase: 'ready',
            message: 'Image selected. It will be optimized when saved.',
          });
        } else if (result.kind === 'cancelled') {
          this.setCommunityImageProgress(kind, {
            phase: 'cancelled',
            message:
              (kind === 'avatar' ? this.communityAvatar() : this.communityBanner()) === null
                ? 'No image was selected.'
                : 'No replacement selected. Your current image was kept.',
          });
        } else {
          this.setCommunityImageProgress(kind, {
            phase: 'failed',
            message: 'Choose a supported image within the size limit (2 MB profile picture, 8 MB banner).',
          });
        }
      } catch (caughtError) {reportError(caughtError,'community-branding:pick');
        if (revision !== this.imageRevision) return;
        this.setCommunityImageProgress(kind, {
          phase: 'failed',
          message: 'Image could not be prepared. Try another image.',
        });
      }
    }, undefined, () => revision === this.imageRevision);
    return result;
  }

  private setCommunityImageProgress(
    kind: 'avatar' | 'banner',
    progress: CommunityImageProgress,
  ): void {
    this.communityImageProgressState.update((current) => ({
      ...current,
      [kind]: progress,
    }));
  }

  async loadCommunityImages(
    communities: readonly CommunitySummary[],
  ): Promise<readonly CommunitySummary[]> {
    const currentById = new Map(
      this.communitiesState().map((community) => [community.community_id, community] as const),
    );
    const hydrated: CommunitySummary[] = [];
    // Large image payloads are deliberately read in sequence so WebView IPC is
    // never asked to decode several multi-megabyte data URLs at once.
    for (const community of communities) {
      const previous = currentById.get(community.community_id);
      // Partial catalog reads omit the branding revision. Even an explicit
      // removal has a revision, so only reuse presentation on incomplete reads.
      if (community.admission_state === 'active' && previous?.admission_state === 'active' &&
          community.branding_revision === undefined && previous.branding_revision !== undefined) {
        hydrated.push({
          ...community,
          branding_revision: previous.branding_revision,
          theme_color: previous.theme_color,
          has_avatar: previous.has_avatar,
          has_banner: previous.has_banner,
          avatar_url: previous.avatar_url,
          banner_url: previous.banner_url,
          visibility: community.visibility ?? 'private',
        });
        continue;
      }
      const unchanged = previous !== undefined && community.branding_revision === previous.branding_revision;
      const avatar = !community.has_avatar ? null : unchanged && previous?.avatar_url ? previous.avatar_url : await this.loadCommunityImage(community.community_id, 'avatar');
      const banner = !community.has_banner ? null : unchanged && previous?.banner_url ? previous.banner_url : await this.loadCommunityImage(community.community_id, 'banner');
      hydrated.push({
        ...community,
        avatar_url: avatar ?? (community.has_avatar && unchanged ? previous?.avatar_url : null) ?? null,
        banner_url: banner ?? (community.has_banner && unchanged ? previous?.banner_url : null) ?? null,
        visibility: community.visibility ?? 'private',
      });
    }
    return hydrated;
  }

  private async loadCommunityImage(
    communityId: string,
    kind: 'avatar' | 'banner',
  ): Promise<string | null> {
    try {
      const image = await this.client.communityImage(communityId, kind);
      return image.kind === 'available' ? image.data_url : null;
    } catch (caughtError) {reportError(caughtError,'community-branding:image');
      return null;
    }
  }

}
