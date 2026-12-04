import {inject, signal} from '@angular/core';
import {PROTOTYPE_CLIENT, type CommunityInviteApprovalMode, type CommunityInviteSummary} from '@core/interfaces/prototype-api';
import {PrototypeWorkflow} from './prototype-workflow';

export class CommunityInvitations {
  private readonly client = inject(PROTOTYPE_CLIENT);
  private readonly workflow = new PrototypeWorkflow();
  readonly rows = signal<readonly CommunityInviteSummary[]>([]);
  readonly busy = this.workflow.busy.asReadonly();
  readonly error = this.workflow.error;
  readonly creating = signal(false);
  private revision = 0;
  private communityId: string | null = null;

  clear(): void {
    this.revision++;
    this.communityId = null;
    this.rows.set([]);
    this.error.set(null);
  }

  async load(communityId: string): Promise<void> {
    const revision = this.selectScope(communityId);
    this.rows.set([]);
    await this.workflow.run(async () => {
      if (revision !== this.revision) return;
      const rows = await this.client.listCommunityInvites(communityId);
      if (revision === this.revision) this.rows.set(rows);
    }, 'That community action could not be completed. Please try again.', () => revision === this.revision);
  }

  async create(communityId: string, useLimit: number | null, expiresAtUnixMs: number | null,
    approvalMode: CommunityInviteApprovalMode, onCreated: (current: () => boolean) => Promise<void>,slug?:string): Promise<void> {
    const revision = this.selectScope(communityId);
    await this.workflow.run(async () => {
      if (revision !== this.revision) return;
      this.creating.set(true);
      try {
        const rows = await this.client.createCommunityInvite(communityId, useLimit, expiresAtUnixMs, approvalMode,...(slug?[slug] as const:[] as const));
        if (revision !== this.revision) return;
        this.rows.set(rows);
        await onCreated(() => revision === this.revision);
      } finally {this.creating.set(false);}
    }, 'That community action could not be completed. Please try again.', () => revision === this.revision);
  }

  async revoke(communityId: string, inviteId: string): Promise<void> {
    const revision = this.selectScope(communityId);
    await this.workflow.run(async () => {
      if (revision !== this.revision) return;
      const rows = await this.client.revokeCommunityInvite(communityId, inviteId);
      if (revision === this.revision) this.rows.set(rows);
    }, 'That community action could not be completed. Please try again.', () => revision === this.revision);
  }

  private selectScope(communityId: string): number {
    if (this.communityId !== communityId) {
      this.clear();
      this.communityId = communityId;
    }
    return this.revision;
  }
}
