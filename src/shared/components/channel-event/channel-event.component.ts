import {ChangeDetectionStrategy, Component, input} from '@angular/core';

@Component({selector: 'channel-event', template: '<div class="event" [class.with-divider]="showDivider()"><span>{{ eventName() }}</span></div>', styleUrl: './channel-event.component.scss', changeDetection: ChangeDetectionStrategy.OnPush})
export class ChannelEvent { readonly eventName = input.required<string>(); readonly showDivider = input(false); }
