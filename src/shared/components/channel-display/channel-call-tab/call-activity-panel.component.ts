import {ChangeDetectionStrategy, Component, ElementRef, effect, inject, input} from '@angular/core';
import type {CallActivity} from '@core/interfaces/call-activity-view';
import {CallActivityViewsService} from '@core/services/call-activity-views.service';

@Component({
  selector:'call-activity-panel',
  changeDetection:ChangeDetectionStrategy.OnPush,
  template:'',
  styles:':host {display:block;width:100%;height:100%;min-height:0}',
})
export class CallActivityPanel {
  readonly activity=input.required<CallActivity>();
  readonly stream=input<MediaStream|null>(null);
  private readonly views=inject(CallActivityViewsService);
  private readonly element=inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  constructor(){
    effect(onCleanup=>onCleanup(this.views.host(this.activity(),this.element,this.stream())));
  }
}
