import {afterNextRender, effect, computed, untracked, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, signal, viewChild} from '@angular/core';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {StoryPickerComponent} from './story-picker.component';
import {UserService, type User} from '@core/services/user.service';
import {storyRingGradient} from '@core/utils/story-ring';
import {ActiveStories, type Story} from '@core/services/posts/active-stories';
import {PostService} from '@core/services/posts/post.service';
import {MediaDisplayComponent} from '@shared/components/media-display/media-display';
import {UserDisplayComponent} from '@shared/components/user-display/user-display';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucidePlus} from '@ng-icons/lucide';

@Component({
  selector: 'app-story-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MediaDisplayComponent, NgIcon, UserDisplayComponent, HlmDialogImports, StoryPickerComponent],
  providers: [provideIcons({lucidePlus})],
  template: `
    <ul #strip aria-label="Stories" tabindex="0" (wheel)="scrollStories($event, strip)"
      (pointerdown)="startDrag($event, strip)" (pointermove)="moveDrag($event, strip)"
      (pointerup)="releaseDrag($event, strip)" (lostpointercapture)="endDrag($event)"
      (keydown)="stopMomentum()" (dragstart)="$event.preventDefault()">
      <li>
        <button type="button" class="your-story" aria-label="Your story" aria-haspopup="dialog" (click)="pickerOpen.set(true)">
          <span class="avatar own">
            <user-display [userSnapshot]="account()" [profilePictureSize]="64"
              [profilePictureLoadImmediately]="true" [showActivityStatus]="false"
              [showDisplayName]="false" [showUsername]="false" [clickable]="false" />
            <span class="add" aria-hidden="true"><ng-icon name="lucidePlus" size="1em" strokeWidth="2.5" /></span>
          </span>
          Your story
        </button>
      </li>
      @if (settled() && !groups().length) {
        <li class="empty-stories">No stories available</li>
      }
      @for (group of groups(); track group.user.userID) {
        <li>
          <button type="button" class="story" aria-haspopup="dialog" (click)="open(group.items[0])">
            <span class="avatar" [style.--story-ring]="ringGradient(group.user.profileTheme?.storyRing)">
              <user-display [userSnapshot]="group.user" [showStoryRing]="false" [profilePictureSize]="64"
                [showDisplayName]="false" [showUsername]="false" [clickable]="false" />
            </span>
            <user-display class="story-name" [userSnapshot]="group.user" [showProfilePicture]="false"
              [showUsername]="false" [showActivityStatus]="false" [clickable]="false"
              displayNameSize="text-xs" [animateDisplayName]="true" />
          </button>
        </li>
      }
    </ul>
    <hlm-dialog [state]="active() ? 'open' : 'closed'" (stateChanged)="onViewerChange($event)">
      <hlm-dialog-content *hlmDialogPortal class="story-dialog">
        <h2 hlmDialogTitle class="sr-only">Story</h2>
        @if (media(); as id) {
          <media-display class="min-h-0 h-full w-full" [mediaID]="id" alt="Story" />
        } @else if (failed()) {
          <p class="place-self-center">Story unavailable.</p>
        } @else {
          <div class="animate-pulse bg-muted rounded-lg" aria-label="Loading story"></div>
        }
        @if (siblings().length > 1) {
          <div class="absolute top-3 left-3 flex gap-3 bg-background/80 rounded-lg px-3 py-1">
            <button type="button" [disabled]="index() <= 0" (click)="open(siblings()[index()-1])">Previous</button>
            <button type="button" [disabled]="index() >= siblings().length-1" (click)="open(siblings()[index()+1])">Next</button>
          </div>
        }
      </hlm-dialog-content>
    </hlm-dialog>
    <hlm-dialog [state]="pickerOpen() ? 'open' : 'closed'" (stateChanged)="pickerOpen.set($event === 'open')">
      <hlm-dialog-content *hlmDialogPortal class="story-dialog">
        <app-story-picker (posted)="posted()" />
      </hlm-dialog-content>
    </hlm-dialog>
  `,
  styles: `
    :host { display:block; min-width:0; border-bottom:1px solid var(--border); }
    .story-dialog {
      width:min(48rem, 100dvw);
      max-width:100dvw;
      height:calc(100dvh - var(--desktop-titlebar-height, 0px));
      grid-template: minmax(0, 1fr) / minmax(0, 1fr);
      border-radius:0;
    }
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
    .avatar {
      --gap:calc(var(--diameter) * .06 - 1px);
      --ring:3px;
      --picture:calc(var(--diameter) - 2 * (var(--ring) + var(--gap)));
      position:relative; width:var(--diameter); aspect-ratio:1; border-radius:50%;
      padding:calc(var(--ring) + var(--gap));
    }
    .avatar:not(.own)::before {
      content:''; position:absolute; inset:0; padding:var(--ring); border-radius:inherit;
      background:var(--story-ring);
      /* The presence cutout is centered at 80% of the inset picture on both axes. */
      --center:calc(50% + var(--picture) * .3);
      --radius:calc(var(--picture) * .2);
      mask:radial-gradient(circle at var(--center) var(--center),
          transparent calc(var(--radius) - .5px), currentColor var(--radius)),
        linear-gradient(currentColor 0 0) content-box, linear-gradient(currentColor 0 0);
      mask-composite:intersect, exclude;
    }
    .avatar:not(.own) user-display {
      display:block;
      zoom:calc(var(--picture) / 64px);
      --avatar-preview-background:var(--accent);
    }
    .own { isolation:isolate; padding:0; }
    /* Match the presence cutout (40% diameter) and its 6% inset. */
    .own user-display {
      display:block; zoom:calc(var(--diameter) / 64px);
      mask-image:radial-gradient(circle closest-side at 80% 80%, transparent calc(100% - .5px), var(--foreground) 100%);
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
  protected readonly pickerOpen = signal(false);
  private readonly users = inject(UserService);
  protected readonly account = this.users.myUser;
  private readonly stories = inject(ActiveStories);
  private readonly posts = inject(PostService);
  protected readonly settled = this.stories.settled;
  private readonly items = this.stories.items;
  private readonly authors = signal<User[]>([]);
  protected readonly active = signal<Story | null>(null);
  protected readonly media = signal<string | null>(null);
  protected readonly failed = signal(false);
  protected readonly siblings = computed(() => this.items().filter(item => item.identityId === this.active()?.identityId));
  protected readonly index = computed(() => this.siblings().findIndex(item => item.operationId === this.active()?.operationId));
  protected readonly groups = computed(() => {
    const byUser = new Map<string,Story[]>();
    for (const item of this.items()) {
      const list = byUser.get(item.identityId) ?? [];
      list.push(item);
      byUser.set(item.identityId, list);
    }
    return this.authors().flatMap(user => {
      const items = byUser.get(user.userID);
      return items ? [{user,items}] : [];
    });
  });

  protected posted(): void {
    this.pickerOpen.set(false);
    this.stories.refresh();
  }

  protected onViewerChange(state: string): void {
    if (state === 'closed') {
      this.active.set(null);
      this.media.set(null);
    }
  }

  protected async open(item: Story): Promise<void> {
    if (!item || item.expires <= Date.now()) return;
    this.active.set(item);
    this.media.set(null);
    this.failed.set(false);
    try {
      const id = await this.posts.readStory(item.operationId, item.identityId);
      if (this.active() === item && item.expires > Date.now()) this.media.set(id);
    } catch {
      if (this.active() === item) this.failed.set(true);
    }
  }
  private readonly strip = viewChild.required<ElementRef<HTMLElement>>('strip');
  private drag?: {id:number; x:number; left:number; time:number; lastX:number; velocity:number};
  private frame?: number;

  constructor() {
    const destroy = inject(DestroyRef);
    // Keep existing rings visible while refreshing on a return to My Feed.
    if (untracked(this.stories.settled)) this.stories.refresh();
    effect(() => {
      const active = this.active();
      if (active && !this.items().some(item => item.operationId === active.operationId)) this.onViewerChange('closed');
    });
    effect(cleanup => {
      const ids = [...this.stories.authorIDs()];
      if (!this.stories.settled()) this.pickerOpen.set(false);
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

  protected readonly ringGradient = storyRingGradient;
}
