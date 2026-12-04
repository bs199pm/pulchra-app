import {highlightedCodeLines} from '../../utils/code-syntax';
import {CodeLanguageIcon} from './code-language-icon';
import {codeBlockHeading} from '../../utils/code-block-heading';
import {ChangeDetectionStrategy, Component, computed, input, signal} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideWrapText} from '@ng-icons/lucide';
import {HlmButton} from '@spartan-ng/helm/button';
import {HlmCodeBlockImports} from '@spartan-ng/helm/code-block';

@Component({
  selector: 'message-code-block',
  imports: [HlmCodeBlockImports, HlmButton, NgIcon, CodeLanguageIcon],
  providers: [provideIcons({lucideWrapText})],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {class: 'block min-w-0 max-w-full my-2'},
  template: `
    <hlm-code-block>
      <hlm-code-block-header>
        <hlm-code-block-title><code-language-icon class="me-1.5" [icon]="heading().icon" />{{ heading().label }}</hlm-code-block-title>
        @if (interactive()) {
          <hlm-code-block-actions>
            <button hlmBtn type="button" variant="ghost" size="icon-xs" aria-label="Wrap lines"
              [attr.aria-pressed]="wrap()" (click)="wrap.set(!wrap())"><ng-icon name="lucideWrapText" /></button>
            <button hlmCodeBlockCopyButton [value]="code()" copyText="Copy code" copiedText="Code copied"></button>
          </hlm-code-block-actions>
        }
      </hlm-code-block-header>
      <pre hlmCodeBlockContent lineNumbers [wrap]="wrap()" class="max-h-96">@for (line of lines(); track $index) {<span hlmCodeBlockLine>@for (token of line; track $index) {<span [class]="token.className">{{ token.text }}</span>} @empty {<span [textContent]="'\\n'"></span>}</span>}</pre>
    </hlm-code-block>
  `,
})
export class MessageCodeBlock {
  readonly code = input('');
  readonly language = input('');
  readonly lines = computed(() => highlightedCodeLines(this.code(), this.language()));
  readonly heading = computed(() => codeBlockHeading(this.language()));
  readonly interactive = input(true);
  readonly wrap = signal(false);
}
