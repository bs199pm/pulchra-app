import {ChangeDetectionStrategy, Component, effect, inject, input, signal} from '@angular/core';
import {PROTOTYPE_CLIENT, type CommunityJoinPreview} from '@core/interfaces/prototype-api';
import {DeepLinkInbox} from '@core/services/deep-link-inbox';
import {CommunityCard} from '../community-card/community-card.component';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideUnlink} from '@ng-icons/lucide';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';

export function standaloneCommunityInvite(text: string): string | null {
  const uri = text.trim();
  return uri.length <= 12 * 1024 && /^https:\/\/pulchra\.mors\/join\/(?:central-v1\.[A-Za-z0-9_-]+|#[A-Za-z0-9_-]{21}[AQgw]|[a-z0-9-]{3,32})$/u.test(uri) ? uri : null;
}

@Component({
  selector: 'community-invite-card',
  imports: [CommunityCard, NgIcon, HlmSpinnerImports],
  providers: [provideIcons({lucideUnlink})],
  templateUrl: './community-invite-card.html',
  styleUrl: './community-invite-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityInviteCard {
  readonly inviteUri = input.required<string>();
  protected readonly preview = signal<CommunityJoinPreview | null>(null);
  protected readonly loading = signal(true);
  private readonly client = inject(PROTOTYPE_CLIENT);
  private readonly links = inject(DeepLinkInbox);

  constructor() {
    effect(onCleanup => {
      const uri = this.inviteUri();
      let disposed = false;
      this.preview.set(null);
      this.loading.set(true);
      void this.client.previewCommunityInvite(uri).then(preview => {
        if (!disposed) this.preview.set(preview);
      }).catch(() => {
        // Unavailable/expired links remain usable through the normal join flow.
      }).finally(() => { if (!disposed) this.loading.set(false); });
      onCleanup(() => { disposed = true; });
    });
  }

  protected open(event: MouseEvent): void {
    event.preventDefault();
    this.links.open(this.inviteUri());
  }
}
