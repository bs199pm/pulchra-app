import { Directive, inject } from '@angular/core';
import { BrnSheetTrigger } from '@spartan-ng/brain/sheet';

@Directive({
	selector: 'button[hlmSheetTrigger]',
	hostDirectives: [{ directive: BrnSheetTrigger, inputs: ['id', 'side', 'type'] }],
	host: {
		'data-slot': 'sheet-trigger',
		'[attr.aria-controls]': "_trigger.state() === 'open' ? _trigger.dialogId() : null",
	},
})
export class HlmSheetTrigger {
	// Portal content does not exist until the sheet opens.
	protected readonly _trigger = inject(BrnSheetTrigger);
}
