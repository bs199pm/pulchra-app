import {afterEveryRender, DestroyRef, Directive, ElementRef, inject, input} from '@angular/core';
import {loadNameFonts} from './name-font-readiness';

@Directive({selector: '[readyNameFonts]'})
export class NameFontReadinessDirective {
  readonly readyNameFonts = input.required<string>();
  readonly nameFont = input<string>();
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    let previous = '';
    let revision = 0;
    inject(DestroyRef).onDestroy(() => revision++);
    afterEveryRender({earlyRead: () => {
      const text = this.readyNameFonts();
      const key = JSON.stringify([text, this.nameFont()]);
      if (key === previous) return;
      previous = key;
      return {current: ++revision, pending: loadNameFonts(this.element, text, !this.nameFont())};
    }, write: result => {
      if (!result) return;
      const {current, pending} = result;
      const visibility = pending ? 'hidden' : '';
      if (this.element.style.visibility !== visibility) this.element.style.visibility = visibility;
      if (pending) void pending.then(() => {
        if (current === revision) this.element.style.visibility = '';
      });
    }});
  }
}
