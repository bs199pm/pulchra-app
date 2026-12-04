import {ChangeDetectionStrategy, Component, computed, input, output} from '@angular/core';
import {GoogleIcon} from '@shared/components/google-icon/google-icon.component';
import type {CommunityPresence} from '@core/interfaces/prototype-api';
import {CommunityAvatar} from '../community-avatar/community-avatar.component';

@Component({
  selector: 'community-card',
  imports: [GoogleIcon, CommunityAvatar],
  templateUrl: './community-card.component.html',
  styleUrl: './community-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityCard {
  readonly communityName = input.required<string>();
  readonly compact = input(false);
  readonly headingLevel = input<2 | 3>(3);
  readonly description = input('');
  readonly avatarUrl = input<string | null>(null);
  readonly bannerUrl = input<string | null>(null);
  readonly memberCount = input<number | null>(null);
  readonly presenceCounts = input<readonly {status: CommunityPresence; count: number}[]>([]);
  readonly presenceInteractive = input(false);
  readonly membersVisible = input(false);
  readonly channelCount = input(0);
  readonly presenceSelected = output<void>();
  readonly createdAtUnixMs = input<number | null>(null);
  readonly imageLoadError = output<'avatar' | 'banner'>();

  protected readonly accessibleName = computed(() =>
    `${this.compact() ? 'Current community:' : 'Preview of'} ${this.communityName().trim() || 'new community'}`,
  );
  protected readonly createdMonth = computed(() => {
    const timestamp = this.createdAtUnixMs();
    if (timestamp === null || !Number.isSafeInteger(timestamp) || timestamp < 0) return null;
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(timestamp));
  });
}
