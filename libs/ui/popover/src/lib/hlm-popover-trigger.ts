import { afterRenderEffect, Directive, ElementRef, inject, Renderer2 } from '@angular/core';
import { BrnPopoverTrigger } from '@spartan-ng/brain/popover';

@Directive({
	selector: 'button[hlmPopoverTrigger],button[hlmPopoverTriggerFor]',
	hostDirectives: [
		{ directive: BrnPopoverTrigger, inputs: ['id', 'brnPopoverTriggerFor: hlmPopoverTriggerFor', 'type'] },
	],
	host: { 'data-slot': 'popover-trigger' },
})
export class HlmPopoverTrigger {
	private readonly _trigger = inject(BrnPopoverTrigger);
	private readonly _element = inject(ElementRef);
	private readonly _renderer = inject(Renderer2);

	constructor() {
		// Popover content is lazy-mounted. Keep the reference aligned with the DOM
		// after the brain trigger's host bindings have run.
		afterRenderEffect(() => {
			const id = this._trigger.overlayId();
			const controls = this._element.nativeElement.getAttribute('aria-controls');
			if (controls && controls !== id) return;
			if (this._trigger.state() === 'open' && id) this._renderer.setAttribute(this._element.nativeElement, 'aria-controls', id);
			else this._renderer.removeAttribute(this._element.nativeElement, 'aria-controls');
		});
	}
}
