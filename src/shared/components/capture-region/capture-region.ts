import {AfterViewInit, Component, ElementRef, OnDestroy, inject} from '@angular/core';
import {CaptureProtectionService} from '@core/services/capture-protection.service';

/** Best-effort exclusion of a self-contained visual region, leaving the surrounding UI capturable. */
@Component({
  selector: 'capture-region',
  template: '<div><ng-content /></div>',
  styles: ':host { display:block; min-width:0; }',
})
export class CaptureRegion implements AfterViewInit, OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly protection = inject(CaptureProtectionService);
  private region?: ReturnType<CaptureProtectionService['protectElement']>;

  ngAfterViewInit(): void {
    this.region = this.protection.protectElement(this.host.nativeElement);
  }

  ngOnDestroy(): void {
    this.region?.release();
  }
}
