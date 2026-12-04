import {NgTemplateOutlet} from '@angular/common';
import {ChangeDetectionStrategy, Component, computed, input, output, TemplateRef} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideCheck, lucideImages, lucideMenu, lucideMessagesSquare, lucidePhone, lucidePin, lucideSettings, lucideUsersRound} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDropdownMenuImports} from '@spartan-ng/helm/dropdown-menu';
import {HlmTabsImports} from '@spartan-ng/helm/tabs';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {CHANNEL_PAGES, type ChannelPage, type ChannelPageOption} from './channel-pages';

/** Shared navigation inside the conversation's hlmTabs container. */
@Component({
  selector: 'channel-header',
  imports: [NgTemplateOutlet, NgIcon, HlmButtonImports, HlmDropdownMenuImports, HlmTabsImports, HlmTooltipImports],
  providers: [provideIcons({lucideCheck, lucideImages, lucideMenu, lucideMessagesSquare, lucidePhone, lucidePin, lucideSettings, lucideUsersRound})],
  templateUrl: './channel-header.component.html',
  styleUrl: './channel-header.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelHeader {
  readonly loading = input(false);
  readonly center = input<TemplateRef<unknown> | null>(null);
  readonly activePage = input.required<ChannelPage>();
  readonly pages = input<readonly ChannelPageOption[]>(CHANNEL_PAGES);
  readonly enabledPages = computed(() => this.pages().filter(page => page.isEnabled?.() ?? true));
  readonly pageChange = output<ChannelPage>();

  protected onViewKeydown(event: KeyboardEvent): void {
    // Preserve the tab list's arrow navigation, but don't let modifier keys or
    // native button activation reset focus to the selected tab.
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) return;
    event.stopPropagation();
    if (event.key !== 'Tab') return;

    // Tabs use roving tabindex; walk the visible buttons without selecting a view.
    const button = event.currentTarget as HTMLButtonElement;
    const next = event.shiftKey ? button.previousElementSibling : button.nextElementSibling;
    if (next instanceof HTMLButtonElement) {
      event.preventDefault();
      next.focus();
    }
  }
}
