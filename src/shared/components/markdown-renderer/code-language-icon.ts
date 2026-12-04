import {ChangeDetectionStrategy, Component, input} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideDatabase, lucideTerminal} from '@ng-icons/lucide';

@Component({
  selector: 'code-language-icon',
  imports: [NgIcon],
  providers: [provideIcons({lucideDatabase, lucideTerminal})],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {class: 'inline-flex size-4 shrink-0 items-center justify-center align-middle', 'aria-hidden': 'true'},
  template: `
    @if (icon().startsWith('/code-language-icons/')) {
      <img [src]="icon()" alt="" width="16" height="16" draggable="false" class="size-4 object-contain"
        [class.dark:brightness-200]="icon().endsWith('/bash.svg')"
        [class.dark:invert]="icon().endsWith('/rust.svg') || icon().endsWith('/markdown.svg')" />
    } @else { <ng-icon [name]="icon()" /> }
  `,
})
export class CodeLanguageIcon {
  readonly icon = input('lucideTerminal');
}
