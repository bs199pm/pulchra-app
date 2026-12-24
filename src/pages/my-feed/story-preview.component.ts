import {afterNextRender, effect, computed, untracked, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, signal, viewChild} from '@angular/core';
import {StoryPickerDialog} from '@shared/components/story-picker/story-picker.component';
import {UserService, type User} from '@core/services/user.service';
import {ActiveStories} from '@core/services/posts/active-stories';
import {UserDisplayComponent} from '@shared/components/user-display/user-display';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucidePlus} from '@ng-icons/lucide';

@Component({
  selector: 'app-story-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, UserDisplayComponent, StoryPickerDialog],
  providers: [provideIcons({lucidePlus})],
  template: `
    <ul #strip aria-label="Stories" tabindex="0" (wheel)="scrollStories($event, strip)"
      (pointerdown)="startDrag($event, strip)" (pointermove)="moveDrag($event, strip)"
      (pointerup)="releaseDrag($event, strip)" (lostpointercapture)="endDrag($event)"
      (keydown)="stopMomentum()" (dragstart)="$event.preventDefault()">
      @let mine = ownStory();
      <li class="account-story">
        <button type="button" class="your-story" aria-label="Your story" aria-haspopup="dialog"
          (click)="mine ? stories.openViewer(mine.identityId, account() ?? undefined) : storyPicker.open()">
          <span class="avatar own" [class.has-story]="!!mine">
            <user-display [userSnapshot]="account()" [profilePictureSize]="64"
              [showStoryRingWithoutPresence]="true" [storyHandledByParent]="true" [reserveStatusSpace]="true"
              [profilePictureLoadImmediately]="true" [showActivityStatus]="false"
              [showDisplayName]="false" [showUsername]="false" [clickable]="false" />
            @if (!mine) {
              <span class="add" aria-hidden="true"><ng-icon name="lucidePlus" size="1em" strokeWidth="2.5" /></span>
            }
          </span>
          Your story
        </button>
        @if (mine) {
          <button type="button" class="add" aria-label="Add to your story" aria-haspopup="dialog" (click)="storyPicker.open()">
            <ng-icon name="lucidePlus" size="1em" strokeWidth="2.5" />
          </button>
        }
      </li>
      @if (settled() && !mine && !visibleAuthors().length) {
        <li class="empty-stories">No stories available</li>
      }
      @for (user of visibleAuthors(); track user.userID) {
        <li>
          <button type="button" class="story" aria-haspopup="dialog" (click)="stories.openViewer(user.userID, user)">
            <span class="avatar">
              <user-display [userSnapshot]="user" [showStoryRingWithoutPresence]="true" [storyHandledByParent]="true" [profilePictureSize]="64"
                [showDisplayName]="false" [showUsername]="false" [clickable]="false" />
            </span>
            <user-display class="story-name" [userSnapshot]="user" [showProfilePicture]="false"
              [showUsername]="false" [showActivityStatus]="false" [clickable]="false"
              displayNameSize="text-xs" [animateDisplayName]="true" />
          </button>
        </li>
      }
    </ul>
    <app-story-picker-dialog #storyPicker />
  `,
  styles: `
    :host { display:block; min-width:0; border-bottom:1px solid var(--border); }
    ul {
      display:flex; margin:0; padding:.875rem .25rem .75rem; list-style:none;
      overflow-x:auto; scrollbar-width:none; overscroll-behavior-x:contain;
      user-select:none;
      mask-image:linear-gradient(to right, transparent, currentColor var(--fade-left, 0px),
        currentColor calc(100% - var(--fade-right, 0px)), transparent);
      --diameter:clamp(3.25rem, 6.5vw, 4rem);
    }
    ul::-webkit-scrollbar { display:none; }
    .your-story, .story { min-width:0; display:grid; justify-items:center; gap:inherit; width:100%; font:inherit; color:inherit; border-radius:var(--radius); }
    li {
      flex:0 0 calc(var(--diameter) + 1rem); min-width:0; display:grid; grid-template-columns:minmax(0, 1fr); justify-items:center;
      gap:.375rem; font-size:.75rem; line-height:1rem;
    }
    .empty-stories {
      flex:1; margin-inline-end:calc(var(--diameter) + 1rem);
      place-items:center; text-align:center; color:var(--muted-foreground);
    }
    .story-name { width:calc(100% - .5rem); min-width:0; --user-display-text-align:center; }
    .avatar { position:relative; width:var(--diameter); aspect-ratio:1; border-radius:50%; }
    .avatar user-display {
      display:block;
      zoom:calc(var(--diameter) / 64px);
      --avatar-preview-background:var(--accent);
    }
    .account-story { position:relative; }
    .account-story > .add {
      width:calc(var(--diameter) * .28); height:calc(var(--diameter) * .28);
      top:calc(var(--diameter) * .66); right:calc(50% - var(--diameter) * .44);
    }
    .add {
      position:absolute; z-index:1; bottom:6%; right:6%; display:grid; place-items:center;
      width:28%; height:28%; border-radius:50%; font-size:calc(var(--diameter) * .22); line-height:1;
      background:var(--primary); color:var(--primary-foreground);
    }
    @media (max-height:600px) {
      ul { --diameter:2.75rem; padding-block:.375rem; }
    }
  `,
})
export class StoryPreviewComponent {
  private readonly users = inject(UserService);
  protected readonly account = this.users.myUser;
  protected readonly stories = inject(ActiveStories);
  protected readonly settled = this.stories.settled;
  private readonly items = this.stories.items;
  private readonly authors = signal<User[]>([]);
  protected readonly ownStory = computed(() => this.items().find(item => item.identityId === this.account()?.userID));
  protected readonly visibleAuthors = computed(() => this.authors().filter(user =>
    user.userID !== this.account()?.userID && this.stories.authorIDs().has(user.userID)));

  private readonly strip = viewChild.required<ElementRef<HTMLElement>>('strip');
  private drag?: {id:number; x:number; left:number; time:number; lastX:number; velocity:number};
  private frame?: number;

  constructor() {
    const destroy = inject(DestroyRef);
    // Keep existing rings visible while refreshing on a return to My Feed.
    if (untracked(this.stories.settled)) this.stories.refresh();
    effect(cleanup => {
      const ids = [...this.stories.authorIDs()].filter(id => id !== this.account()?.userID);
      if (!ids.length) {
        this.authors.set([]);
        return;
      }
      let cancelled = false;
      cleanup(() => { cancelled = true; });
      untracked(() => this.users.loadUserSummaries(ids).then(
        users => { if (!cancelled) this.authors.set(users); },
        () => { if (!cancelled) this.authors.set([]); }
      ));
    });
    afterNextRender(() => {
      const strip = this.strip().nativeElement;
      const updateFades = () => {
        const left = strip.scrollLeft;
        const right = strip.scrollWidth - strip.clientWidth - left;
        const width = (distance: number) => Math.min(32, Math.max(0, Math.round(distance))) + 'px';
        strip.style.setProperty('--fade-left', width(left));
        strip.style.setProperty('--fade-right', width(right));
      };
      const resize = new ResizeObserver(updateFades);
      resize.observe(strip);
      const children = new MutationObserver(updateFades);
      children.observe(strip, {childList:true});
      strip.addEventListener('scroll', updateFades, {passive:true});
      updateFades();
      destroy.onDestroy(() => {
        this.stopMomentum();
        children.disconnect();
        resize.disconnect();
        strip.removeEventListener('scroll', updateFades);
      });
    });
  }

  protected startDrag(event: PointerEvent, strip: HTMLElement): void {
    this.stopMomentum();
    if (event.pointerType !== 'mouse' || event.button !== 0 || strip.scrollWidth <= strip.clientWidth) return;
    if (!(event.target as Element).closest('button')) strip.setPointerCapture(event.pointerId);
    this.drag = {id:event.pointerId, x:event.clientX, left:strip.scrollLeft,
      time:event.timeStamp, lastX:event.clientX, velocity:0};
  }

  protected moveDrag(event: PointerEvent, strip: HTMLElement): void {
    const drag = this.drag;
    if (!drag || drag.id !== event.pointerId || event.clientX === drag.lastX) return;
    if (!strip.hasPointerCapture(event.pointerId)) {
      if (!(event.buttons & 1)) { this.drag = undefined; return; }
      if (Math.abs(event.clientX - drag.x) < 5) return;
      strip.setPointerCapture(event.pointerId);
    }
    strip.scrollLeft = drag.left + drag.x - event.clientX;
    const dt = Math.max(1, event.timeStamp - drag.time);
    // Smooth mouse samples over roughly 30ms, regardless of the polling rate.
    const speed = (drag.lastX - event.clientX) / dt;
    drag.velocity += (speed - drag.velocity) * (1 - Math.exp(-dt / 30));
    drag.lastX = event.clientX;
    drag.time = event.timeStamp;
  }

  protected releaseDrag(event: PointerEvent, strip: HTMLElement): void {
    const drag = this.drag;
    if (!drag || drag.id !== event.pointerId) return;
    this.drag = undefined;
    const pause = event.timeStamp - drag.time;
    const speed = Math.max(-4, Math.min(4, drag.velocity)) * Math.max(0, 1 - pause / 100);
    if (Math.abs(speed) < .2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const start = performance.now();
    const left = strip.scrollLeft;
    // Integrate exponential deceleration from release to avoid frame-rate and rounding drift.
    const coast = (now: number) => {
      const decay = Math.exp(-Math.max(0, now - start) / 260);
      const position = left + speed * 260 * (1 - decay);
      strip.scrollLeft = position;
      if (Math.abs(speed) * decay > .02 && position > 0 && position < strip.scrollWidth - strip.clientWidth) {
        this.frame = requestAnimationFrame(coast);
      } else {
        this.frame = undefined;
      }
    };
    this.frame = requestAnimationFrame(coast);
  }

  protected stopMomentum(): void {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }

  protected endDrag(event: PointerEvent): void {
    if (this.drag?.id === event.pointerId) this.drag = undefined;
  }

  protected scrollStories(event: WheelEvent, strip: HTMLElement): void {
    this.stopMomentum();
    if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY) return;
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :
      event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? strip.clientWidth : 1;
    const before = strip.scrollLeft;
    strip.scrollLeft += event.deltaY * unit;
    if (strip.scrollLeft !== before) event.preventDefault();
  }
}
