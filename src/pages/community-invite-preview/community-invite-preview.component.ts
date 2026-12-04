import {ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ActivatedRoute, Router} from '@angular/router';
import {combineLatest, distinctUntilChanged, map} from 'rxjs';
import {Location} from '@angular/common';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {CommunityCard} from '@shared/components/community-card/community-card.component';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideUnlink} from '@ng-icons/lucide';

@Component({
  selector: 'app-community-invite-preview',
  imports: [CommunityCard, HlmButtonImports, HlmSpinnerImports, NgIcon],
  providers: [provideIcons({lucideUnlink})],
  templateUrl: './community-invite-preview.component.html',
  styleUrl: './community-invite-preview.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityInvitePreview implements OnInit {
  protected readonly prototype = inject(PrototypeCoordinator);
  private readonly router = inject(Router);
  private readonly ui = inject(UiCoordinator);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly returnTo = this.readReturnTo();
  protected readonly loading = signal(false);
  protected readonly unavailable = signal(false);
  private loadGeneration = 0;
  protected readonly preview = computed(() =>
    !this.loading() && !this.unavailable() && ['invite_preview', 'waiting_for_approval', 'complete'].includes(this.prototype.automatic()?.phase ?? '')
      ? this.prototype.automatic()?.preview ?? null
      : null,
  );
  protected readonly joinedCommunity = computed(() => {
    const network = this.preview()?.community_id;
    return network ? this.prototype.communities().find(community =>
      community.admission_state === 'active' && community.network_id === network) ?? null : null;
  });
  protected readonly pendingRequest = computed(() => {
    const network = this.preview()?.community_id;
    return network ? this.prototype.pendingCommunities().find(request => request.community_id === network) ?? null : null;
  });
  protected readonly requestPending = computed(() => !this.joinedCommunity() &&
    (this.pendingRequest() !== null || ['waiting_for_approval', 'complete'].includes(this.prototype.automatic()?.phase ?? '')));

  ngOnInit(): void {
    combineLatest([this.route.paramMap, this.route.fragment]).pipe(
      map(([params, fragment]) => params.get('code') || (fragment ? '#' + fragment : null)),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(code => {
      if (code !== null) void this.loadInvite(code);
      else if (this.preview() === null) void this.router.navigateByUrl('/community-hub', {replaceUrl: true});
    });
  }

  private async loadInvite(code: string): Promise<void> {
    const generation = ++this.loadGeneration;
    this.loading.set(true);
    this.unavailable.set(false);
    await this.prototype.initialize();
    if (this.destroyRef.destroyed || generation !== this.loadGeneration) return;
    // Refresh can recover an unsubmitted native preview. Discard that draft
    // before inspecting the URL again; submitted requests keep their own state.
    if (this.prototype.automatic()?.phase === 'invite_preview') {
      await this.prototype.cancelAutomaticJoin();
      if (this.prototype.automatic()?.phase === 'invite_preview') {
        this.loading.set(false);
        this.unavailable.set(true);
        return;
      }
    }
    await this.prototype.previewAutomaticInvite(`https://pulchra.mors/join/${code}`);
    if (this.destroyRef.destroyed || generation !== this.loadGeneration) return;
    this.loading.set(false);
    if (!this.preview()) this.unavailable.set(true);
  }

  protected async back(): Promise<void> {
    if (this.prototype.busy()) return;
    const cleanup = this.prototype.profile()?.state === 'missing'
      ? this.prototype.cancelAutomaticJoin() : undefined;
    await this.returnFromInvite(cleanup);
  }

  protected async requestToJoin(): Promise<void> {
    if (this.joinedCommunity()) { await this.openCommunity(); return; }
    if (this.requestPending()) { await this.router.navigateByUrl('/community-hub'); return; }
    if (this.prototype.busy() || this.prototype.joinRequestSubmission() === 'sending') return;
    await this.prototype.confirmAutomaticJoin();
    if (this.prototype.automatic()?.phase === 'waiting_for_approval') {
      await this.router.navigateByUrl('/community-hub', {replaceUrl: true});
    }
  }

  protected async openCommunity(): Promise<void> {
    const community = this.joinedCommunity();
    if (!community || this.prototype.busy()) return;
    const id = community.community_id;
    if (this.prototype.automatic()?.phase === 'invite_preview') {
      // Submitted requests have a separate, explicitly scoped cancel action.
      await this.prototype.cancelAutomaticJoin();
      if (this.prototype.automatic()?.phase === 'invite_preview') return;
    }
    const alreadyOpen = this.ui.unlocked() && this.prototype.profile()?.state === 'ready'
      && this.prototype.activeCommunity()?.community_id === id;
    const opened = alreadyOpen || await this.prototype.selectCommunity(id);
    if (!opened || !this.ui.unlocked() || this.prototype.profile()?.state !== 'ready'
      || this.prototype.activeCommunity()?.community_id !== id) {
      await this.router.navigateByUrl('/community-hub');
      return;
    }
    this.prototype.startAutomaticConnection();
    await this.router.navigateByUrl('/message-boards');
  }

  protected async cancel(): Promise<void> {
    if (this.prototype.busy()) return;
    if (this.requestPending()) {
      const pending = this.pendingRequest();
      if (!pending) return;
      const discardPreview = this.prototype.automatic()?.phase === 'invite_preview';
      await this.prototype.cancelJoinRequest(pending.request_id);
      if (this.prototype.pendingCommunities().some(request => request.request_id === pending.request_id)) return;
      if (discardPreview) await this.prototype.cancelAutomaticJoin();
      await this.returnFromInvite();
      return;
    }
    if (this.prototype.automatic()?.phase !== 'invite_preview') {
      await this.returnFromInvite();
      return;
    }
    const cleanup = this.prototype.cancelAutomaticJoin();
    await this.returnFromInvite(cleanup);
  }

  private readReturnTo(): {url: string; communityId: string} | null {
    const state = (this.router.currentNavigation()?.extras.state ?? inject(Location).getState()) as
      {inviteReturn?: {url?: unknown; communityId?: unknown}} | null;
    const source = state?.inviteReturn;
    return typeof source?.url === 'string' && /^\/(?:a\/c\/[^/?#]+|message-boards)(?:[?#]|$)/u.test(source.url)
      && typeof source.communityId === 'string' ? {url: source.url, communityId: source.communityId} : null;
  }

  private async returnFromInvite(cleanup: Promise<void> = Promise.resolve()): Promise<void> {
    if (!this.returnTo) {
      // Hub navigation can happen while the coordinator finishes cleanup.
      await this.router.navigateByUrl('/community-hub', {replaceUrl: true});
      await cleanup;
      return;
    }
    await cleanup;
    if (this.prototype.automatic()?.phase === 'invite_preview') return;
    const id = this.returnTo.communityId;
    const available = this.prototype.communities().some(community => community.community_id === id && community.admission_state === 'active');
    const alreadyOpen = this.ui.unlocked() && this.prototype.profile()?.state === 'ready'
      && this.prototype.activeCommunity()?.community_id === id;
    if (!available || (!alreadyOpen && !await this.prototype.selectCommunity(id)) || !this.ui.unlocked()
      || this.prototype.profile()?.state !== 'ready' || this.prototype.activeCommunity()?.community_id !== id) {
      await this.router.navigateByUrl('/community-hub', {replaceUrl: true});
      return;
    }
    this.prototype.startAutomaticConnection();
    await this.router.navigateByUrl(this.returnTo.url, {replaceUrl: true});
  }
}
