import {afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject} from '@angular/core';
import {DOCUMENT} from '@angular/common';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideMinus, lucideSquare, lucideCopy, lucideX} from '@ng-icons/lucide';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {DesktopWindowService} from '@core/services/desktop-window.service';

const titlebarHeightOwners = new WeakMap<Document, HTMLElement>();

@Component({
  selector: 'window-controls',
  imports: [NgIcon, HlmTooltipImports],
  providers: [provideIcons({lucideMinus, lucideSquare, lucideCopy, lucideX})],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="window-controls" role="group" aria-label="Window controls">
      <button type="button" class="window-control" aria-label="Minimize window" hlmTooltip="Minimize" position="bottom"
        [disabled]="window.pending()" data-window-action="minimize"><ng-icon name="lucideMinus" aria-hidden="true" /></button>
      <button type="button" class="window-control" [attr.aria-label]="window.maximized() ? 'Restore window' : 'Maximize window'"
        [hlmTooltip]="window.maximized() ? 'Restore' : 'Maximize'" position="bottom"
        [disabled]="window.pending()" data-window-action="toggleMaximize"><ng-icon [name]="window.maximized() ? 'lucideCopy' : 'lucideSquare'" aria-hidden="true" /></button>
      <button type="button" class="window-control window-close" aria-label="Close window" hlmTooltip="Close" position="bottom"
        [disabled]="window.pending()" data-window-action="close"><ng-icon name="lucideX" aria-hidden="true" /></button>
    </div>
  `,
  styles: `
    :host { display: flex; align-self: stretch; flex: 0 0 auto; }
    .window-controls { display: flex; align-items: stretch; }
    .window-control { display: inline-flex; justify-content: center; align-items: center;
      width: 42px; min-height: 32px; padding: 0; border: 0; border-radius: 0;
      background: transparent; color: var(--muted-foreground); cursor: default; }
    .window-control ng-icon { font-size: 14px; pointer-events: none; }
    .window-control:hover { background: var(--accent); color: var(--foreground); }
    .window-control:focus-visible { outline: 1px solid var(--ring); outline-offset: -1px; box-shadow: 0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent); }
    .window-close:hover { background: #c42b1c; color: white; }
    .window-control:disabled { opacity: .5; }
  `,
})
export class WindowControls {
  readonly window = inject(DesktopWindowService);
  private readonly element = inject(ElementRef<HTMLElement>);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    // Both signed-in and account title bars reserve their actual rendered height.
    // The root property also reaches CDK overlays mounted outside app-root.
    afterNextRender(() => {
      const titlebar = this.element.nativeElement.closest('header');
      if (!titlebar) return;
      const root = this.document.documentElement;
      const update = () => {
        titlebarHeightOwners.set(this.document, titlebar);
        root.style.setProperty('--desktop-titlebar-height', `${titlebar.getBoundingClientRect().height}px`);
      };
      const observer = new ResizeObserver(update);
      observer.observe(titlebar);
      update();
      // Handle native chrome before body-level overlay dismissal listeners.
      // A window action must neither move dialog focus nor count as an outside click.
      const handleChrome = (event: Event) => {
        if (!(event.target instanceof Element)) return;
        const button = event.target.closest<HTMLButtonElement>('button[data-window-action]');
        if (!button || !this.element.nativeElement.contains(button)) return;
        event.preventDefault();
        event.stopPropagation();
        const action = button.dataset['windowAction'];
        // Focus restoration can replace the locked titlebar before mouseup.
        // Commit close on primary press; keyboard activation still uses click.
        const closePress = action === 'close' && event instanceof PointerEvent && event.button === 0;
        const activationClick = event.type === 'click' &&
          !(action === 'close' && event instanceof MouseEvent && event.detail > 0);
        if ((closePress || activationClick) && !button.disabled &&
          (action === 'minimize' || action === 'toggleMaximize' || action === 'close')) {
          void this.window.act(action);
        }
      };
      this.document.addEventListener('pointerdown', handleChrome, true);
      this.document.addEventListener('click', handleChrome, true);
      this.destroyRef.onDestroy(() => {
        observer.disconnect();
        this.document.removeEventListener('pointerdown', handleChrome, true);
        this.document.removeEventListener('click', handleChrome, true);
        if (titlebarHeightOwners.get(this.document) === titlebar) {
          titlebarHeightOwners.delete(this.document);
          root.style.removeProperty('--desktop-titlebar-height');
        }
      });
    });
  }
}
