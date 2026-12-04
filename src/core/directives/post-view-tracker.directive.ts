import {
  Directive,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  output,
} from '@angular/core';

const VISIBILITY_THRESHOLD = 0.5;

@Directive({ selector: '[postViewTracker]' })
export class PostViewTrackerDirective {
  readonly postViewed = output<void>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    afterNextRender(() => {
      if (typeof IntersectionObserver === 'undefined') {
        return;
      }

      let intersects = false;
      const emitIfVisible = () => {
        if (intersects && document.visibilityState === 'visible') {
          this.postViewed.emit();
        }
      };
      const observer = new IntersectionObserver(([entry]) => {
        intersects = !!entry
          && entry.isIntersecting
          && entry.intersectionRatio >= VISIBILITY_THRESHOLD;
        emitIfVisible();
      }, { threshold: VISIBILITY_THRESHOLD });

      observer.observe(this.host.nativeElement);
      document.addEventListener('visibilitychange', emitIfVisible);
      this.destroyRef.onDestroy(() => {
        observer.disconnect();
        document.removeEventListener('visibilitychange', emitIfVisible);
      });
    });
  }
}
