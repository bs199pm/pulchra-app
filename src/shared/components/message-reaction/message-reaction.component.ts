import {afterRenderEffect, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, input} from '@angular/core';
import {EmojiDisplayComponent} from '../emoji-display/emoji-display';

/** Native button events stay with the owner, including visibility and permission checks. */
@Component({
  selector: 'button[messageReaction]',
  imports: [EmojiDisplayComponent],
  template: `
    <span class="reaction-emoji"><emoji-display [emojiIdentifier]="emoji()" [size]="18" aria-hidden="true" /></span>
    <span class="reaction-count-window"><span class="reaction-count">{{ count() }}</span></span>
`,
  styleUrl: './message-reaction.component.scss',
  host: {
    class: 'message-reaction', type: 'button',
    '[class.selected]': 'selected()',
    '[attr.aria-pressed]': 'selected()',
    '[attr.aria-label]': 'label()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MessageReaction {
  readonly emoji = input.required<string>();
  readonly count = input.required<number>();
  readonly selected = input(false);
  readonly label = input.required<string>();
  /** Changes only after a successful action from this message's own controls. */
  readonly feedback = input(0);
  private readonly element = inject<ElementRef<HTMLButtonElement>>(ElementRef);
  private animations: Animation[] = [];

  constructor() {
    let previous: {count: number; feedback: number} | undefined;
    afterRenderEffect(() => {
      const count = this.count(), feedback = this.feedback(), selected = this.selected();
      const ownAction = feedback > 0 && feedback !== previous?.feedback;
      const countChanged = previous !== undefined && count !== previous.count;
      const increasing = previous === undefined || count > previous.count;
      previous = {count, feedback};
      if (!ownAction && !countChanged) return;
      const host = this.element.nativeElement;
      if (host.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      this.animations.forEach(animation => animation.cancel());
      this.animations = [];
      const animate = (element: Element, frames: Keyframe[], duration: number) => {
        this.animations.push(element.animate(frames, {duration, easing: 'cubic-bezier(.2,.8,.3,1)'}));
      };
      const emoji = host.querySelector('.reaction-emoji')!;
      const newEmoji = ownAction && selected && count === 1;
      animate(emoji, newEmoji ? [
        {transform:'translateY(-28px)',opacity:0},
        {opacity:1,offset:.25},
        {transform:'translateY(3px) scale(1.08,.92)',offset:.7},
        {transform:'translateY(-2px)',offset:.86},
        {transform:'translateY(0) scale(1)',opacity:1},
      ] : [
        {transform:'scale(1)'},
        {transform:ownAction && !selected ? 'scale(.8)' : 'scale(1.16)',offset:.45},
        {transform:'scale(1)'},
      ], newEmoji ? 360 : 220);
      if (countChanged || ownAction && selected) animate(host.querySelector('.reaction-count')!, [
        {transform:`translateY(${increasing || ownAction && selected ? '70%' : '-70%'})`,opacity:0},
        {transform:'translateY(0)',opacity:1},
      ], 220);

    });
    inject(DestroyRef).onDestroy(() => this.animations.forEach(animation => animation.cancel()));
  }
}
