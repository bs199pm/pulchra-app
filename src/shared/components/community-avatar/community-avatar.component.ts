import {ChangeDetectionStrategy, Component, computed, input, output} from '@angular/core';

@Component({
  selector: 'community-avatar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {'aria-hidden': 'true', '[style.background-color]': "avatarUrl() ? 'transparent' : null"},
  template: `
    @if (avatarUrl(); as source) {
      <img [src]="source" alt="" (error)="imageLoadError.emit()" />
    } @else {
      {{initial()}}
    }
  `,
  styles: `
    :host {display:grid; width:var(--community-avatar-size, 2.5rem); height:var(--community-avatar-size, 2.5rem); flex:0 0 auto; overflow:hidden; place-items:center; border:1px solid var(--pm-color-6ba14a1b7c); border-radius:.625rem; background:var(--muted); color:var(--foreground); font-size:var(--community-avatar-font-size, 1rem); font-weight:850;}
    img {width:100%; height:100%; object-fit:cover;}
  `,
})
export class CommunityAvatar {
  readonly communityName = input.required<string>();
  readonly avatarUrl = input<string | null>(null);
  readonly imageLoadError = output<void>();
  protected readonly initial = computed(() => this.communityName().trim().slice(0, 1).toLocaleUpperCase() || 'P');
}
