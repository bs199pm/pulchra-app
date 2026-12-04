import { Component, Input } from '@angular/core';

@Component({
  selector: 'channel-event',
  templateUrl: './channel-event.html',
  styleUrl: './channel-event.css',
  imports: [

  ],
})
export class ChannelEventComponent {
  @Input() eventName: string = '';
  @Input() showDivider: boolean = false;
}
