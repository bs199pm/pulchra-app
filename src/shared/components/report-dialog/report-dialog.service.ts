import { Injectable, inject } from '@angular/core';

import type { Report } from '@core/services/report.service';
import { OverlayService, type OverlayRef } from '../../overlay';
import {
  ReportDialogComponent,
  type ReportDialogData,
} from './report-dialog';

@Injectable({ providedIn: 'root' })
export class ReportDialogService {
  private readonly overlayService = inject(OverlayService);

  open(data: ReportDialogData): OverlayRef<Report> {
    return this.overlayService.openDialog<
      ReportDialogComponent,
      ReportDialogData,
      Report
    >(ReportDialogComponent, {
      data,
      width: 'min(28rem, calc(100vw - 2rem))',
      maxWidth: '28rem',
      ariaLabel: `Report ${data.subjectLabel?.trim() || data.contentType}`,
    });
  }
}
