import {inject, Injectable} from '@angular/core';
import {Router} from '@angular/router';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';

@Injectable({providedIn: 'root'})
export class CommunityNavigation {
  private readonly router = inject(Router);
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly ui = inject(UiCoordinator);

  async previewCommunity(listingId: string): Promise<void> {
    await this.prototype.previewPublicCommunity(listingId);
    if (['invite_preview', 'waiting_for_approval'].includes(this.prototype.automatic()?.phase ?? '')) await this.router.navigateByUrl('/community-invite');
  }

  async openCommunity(communityId: string): Promise<void> {
    if (this.prototype.communities().find(community => community.community_id === communityId)?.admission_state !== 'active') return;
    const alreadyOpen =
      this.ui.unlocked() && this.prototype.profile()?.state === 'ready' &&
      this.prototype.activeCommunity()?.community_id === communityId;
    if (!alreadyOpen && !(await this.prototype.selectCommunity(communityId))) return;
    if (!this.ui.unlocked() || this.prototype.profile()?.state !== 'ready' ||
        this.prototype.activeCommunity()?.community_id !== communityId) return;
    this.prototype.startAutomaticConnection();
    await this.router.navigate(['/a/c', communityId]);
  }
}
