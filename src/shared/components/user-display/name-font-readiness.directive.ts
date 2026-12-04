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
    afterEveryRender(() => {
      const text = this.readyNameFonts();
      const key = JSON.stringify([text, this.nameFont()]);
      if (key === previous) return;
      previous = key;
      const current = ++revision;
      const pending = loadNameFonts(this.element, text);
      this.element.style.visibility = pending ? 'hidden' : '';
      if (pending) void pending.then(() => {
        if (current === revision) this.element.style.visibility = '';
      });
    });
  }
}
