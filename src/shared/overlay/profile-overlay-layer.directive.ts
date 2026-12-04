import {Overlay} from '@angular/cdk/overlay';
import {TemplatePortal} from '@angular/cdk/portal';
import {Directive, ElementRef, TemplateRef, ViewContainerRef, effect, inject, input, untracked} from '@angular/core';
import type {OverlayEntry} from './overlay.types';

/** Keep PM's template and positioning while participating in dialog dismissal. */
@Directive({selector: 'ng-template[pmOverlayLayer]'})
export class ProfileOverlayLayerDirective {
  readonly entry = input.required<OverlayEntry>({alias: 'pmOverlayLayer'});
  private readonly overlays = inject(Overlay);
  private readonly template = inject(TemplateRef<unknown>);
  private readonly container = inject(ViewContainerRef);

  constructor() {
    effect(onCleanup => {
      const entry = this.entry();
      untracked(() => {
        const anchorInput = 'anchor' in entry.config ? entry.config.anchor : undefined;
        const anchor = typeof anchorInput === 'function' ? anchorInput() : anchorInput;
        if (entry.kind !== 'dialog' && (entry.kind !== 'popover' || !anchor)) {
          const view = this.container.createEmbeddedView(this.template);
          onCleanup(() => view.destroy());
          return;
        }
        const origin = !anchor ? null : anchor instanceof ElementRef || anchor instanceof HTMLElement
          ? anchor : {x: anchor.x, y: anchor.y, width: anchor.width, height: anchor.height};
        const native = this.overlays.create({
          panelClass: 'pm-profile-popover-layer',
          positionStrategy: origin ? this.overlays.position().flexibleConnectedTo(origin)
            .withPositions([{originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'top'}])
            .withFlexibleDimensions(false).withPush(false) : this.overlays.position().global(),
          scrollStrategy: this.overlays.scrollStrategies.noop(),
          hasBackdrop: false,
        });
        const keyboard = native.keydownEvents().subscribe(event => {
          if (event.key !== 'Escape' || entry.config.closeOnEscape === false) return;
          event.preventDefault();
          event.stopPropagation();
          entry.ref.close();
        });
        // CDK skips layers without outside-pointer observers. Register this
        // layer so clicks within it cannot dismiss the dialog underneath;
        // OverlayHost still owns the popover's outside-click dismissal.
        const pointer = native.outsidePointerEvents().subscribe(() => {});
        native.attach(new TemplatePortal(this.template, this.container));
        onCleanup(() => { pointer.unsubscribe(); keyboard.unsubscribe(); native.dispose(); });
      });
    });
  }
}
