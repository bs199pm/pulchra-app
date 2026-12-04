import {ChangeDetectionStrategy, Component, input, ViewEncapsulation} from '@angular/core';
import {MarkdownRenderer} from '@shared/components/markdown-renderer/markdown-renderer.component';

/** Own shadow root keeps authored embed CSS out of the trusted message renderer. */
@Component({
  selector: 'embed-formatted-message',
  imports: [MarkdownRenderer],
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<markdown-renderer [markdown]="text()" [enlargeEmojiOnly]="true" />',
  styleUrl: './formatted-message.component.scss',
  styles: ':host {display:block; min-width:0; max-width:100%; overflow:auto; contain:layout paint; overflow-wrap:anywhere;} markdown-renderer {white-space:pre-wrap;}',
})
export class EmbedFormattedMessage {
  readonly text = input('');
}
