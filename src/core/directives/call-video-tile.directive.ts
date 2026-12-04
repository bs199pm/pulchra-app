import {
  AfterViewInit,
  Directive,
  ElementRef,
  Input,
  OnChanges,
  OnDestroy,
  SimpleChanges,
  inject
} from '@angular/core';

import { CallService } from '../services/call.service';

@Directive({
  selector: 'video[callVideoTile]'
})
export class CallVideoTileDirective implements AfterViewInit, OnChanges, OnDestroy {
  private readonly element = inject(ElementRef<HTMLVideoElement>);
  private readonly callService = inject(CallService);
  private initialized = false;
  private boundTileID?: number;

  @Input({ required: true }) callVideoTile!: number;

  ngAfterViewInit(): void {
    this.initialized = true;
    this.bind();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (this.initialized && changes['callVideoTile']) {
      this.bind();
    }
  }

  ngOnDestroy(): void {
    if (this.boundTileID !== undefined) {
      this.callService.unbindVideoTile(this.boundTileID, this.element.nativeElement);
    }
  }

  private bind(): void {
    if (this.boundTileID !== undefined && this.boundTileID !== this.callVideoTile) {
      this.callService.unbindVideoTile(this.boundTileID, this.element.nativeElement);
    }
    this.boundTileID = this.callVideoTile;
    this.callService.bindVideoTile(this.callVideoTile, this.element.nativeElement);
  }
}
