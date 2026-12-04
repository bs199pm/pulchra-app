import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideSmilePlus} from '@ng-icons/lucide';
import {
  Component,
  EventEmitter,
  Input,
  Output,
  numberAttribute,
} from '@angular/core';
import emojiData from 'unicode-emoji-json/data-by-emoji.json';
import {
  ClickPopoverDirective,
  OverlayParentRef,
  TooltipDirective,
} from '../../overlay';
import { EmojiDisplayComponent } from '../emoji-display/emoji-display';
import { EmojiItem, EmojiPanelComponent } from '../emoji-panel/emoji-panel';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDrawerImports } from '@spartan-ng/helm/drawer';

@Component({
  selector: 'emoji-selector',
  templateUrl: './emoji-selector.html',
  styleUrl: './emoji-selector.css',
  providers: [provideIcons({lucideSmilePlus})],
  imports: [
    NgIcon,
    ClickPopoverDirective,
    EmojiDisplayComponent,
    EmojiPanelComponent,
    HlmButtonImports,
    HlmDrawerImports,
    TooltipDirective,
  ],
})
export class EmojiSelectorComponent {
  private readonly smileyEmojis = Object.entries(emojiData)
    .filter(([, details]) => details.group === 'Smileys & Emotion')
    .map(([emoji]) => emoji);
  currentSmiley = this.smileyEmojis[0] ?? '\u{1f600}';

  @Input({ transform: numberAttribute }) emojiSize = 24;
  @Input() reaction = false;
  @Input() overlayParentRef: OverlayParentRef | null = null;
  @Output() readonly emojiSelected = new EventEmitter<EmojiItem>();

  selectorHovered = false;

  onPointerEnter(): void {
    this.selectorHovered = true;
    if (!this.reaction) this.pickRandomSmiley();
  }

  onPointerLeave(): void {
    this.selectorHovered = false;
  }

  onEmojiSelected(emoji: EmojiItem, close: () => void): void {
    this.emojiSelected.emit(emoji);
    close();
  }

  overlayParentID(): string | null {
    if (!this.overlayParentRef) {
      return null;
    }

    return typeof this.overlayParentRef === 'string'
      ? this.overlayParentRef
      : this.overlayParentRef.id;
  }

  private pickRandomSmiley(): void {
    const candidates = this.smileyEmojis.filter(
      (emoji) => emoji !== this.currentSmiley
    );

    if (candidates.length === 0) {
      return;
    }

    this.currentSmiley = candidates[Math.floor(Math.random() * candidates.length)];
  }
}
