import {reportError} from '@core/services/report-error';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import {AppNotificationService} from '@core/services/app-notification.service';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';

import {
  ReportService,
  type Report,
  type ReportContentType,
  type ReportType,
} from '@core/services/report.service';
import { OVERLAY_DATA, OVERLAY_REF, type OverlayRef } from '../../overlay';
import { Skeleton } from '../skeleton/skeleton';

export interface ReportDialogData {
  contentType: ReportContentType;
  contentID: string;
  subjectLabel?: string;
}

const MAX_ADDITIONAL_INFO_LENGTH = 2_000;

@Component({
  selector: 'report-dialog',
  templateUrl: './report-dialog.html',
  styleUrl: './report-dialog.css',
  imports: [
    ReactiveFormsModule,
    HlmAlertImports,
    HlmButtonImports,
    HlmEmptyImports,
    HlmFieldImports,
    HlmSelectImports,
    HlmSpinnerImports,
    HlmTextareaImports,
    Skeleton,
  ],
})
export class ReportDialogComponent implements OnInit {
  private readonly appNotifications = inject(AppNotificationService);
  private readonly reportService = inject(ReportService);
  private readonly overlayRef = inject(OVERLAY_REF) as OverlayRef<Report>;
  readonly data = inject(OVERLAY_DATA) as ReportDialogData;

  readonly reportTypes = signal<readonly ReportType[]>([]);
  readonly reportTypesLoading = signal(true);
  readonly reportTypesError = signal<string | undefined>(undefined);
  readonly submitPending = signal(false);
  readonly submitError = signal<string | undefined>(undefined);

  readonly form = new FormGroup({
    reportTypeID: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    additionalInfo: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(MAX_ADDITIONAL_INFO_LENGTH)],
    }),
  });

  readonly reportTypeName = (reportTypeID: string): string =>
    this.reportTypes().find(
      (reportType) => reportType.reportTypeID === reportTypeID,
    )?.name ?? '';

  selectedReportType(): ReportType | undefined {
    const reportTypeID = this.form.controls.reportTypeID.value;
    return this.reportTypes().find(
      (reportType) => reportType.reportTypeID === reportTypeID,
    );
  }

  readonly subjectDescription = computed(() => {
    const label = this.data.subjectLabel?.trim();
    if (label) {
      return `Tell us what is wrong with ${label}.`;
    }
    return `Tell us what is wrong with this ${this.data.contentType}.`;
  });

  ngOnInit(): void {
    void this.loadReportTypes();
  }

  async loadReportTypes(): Promise<void> {
    this.reportTypesLoading.set(true);
    this.reportTypesError.set(undefined);

    try {
      const reportTypes = await this.reportService.listReportTypes(
        this.data.contentType,
      );
      this.reportTypes.set(
        reportTypes.filter(
          (reportType) =>
            reportType.isEnabled
            && reportType.appliesToContentTypes.includes(this.data.contentType),
        ),
      );
    } catch (error) {reportError(error,'report-dialog.ts:111');
      this.reportTypes.set([]);
      this.reportTypesError.set(
        error instanceof Error
          ? error.message
          : 'Report reasons could not be loaded. Please try again.',
      );
    } finally {
      this.reportTypesLoading.set(false);
    }
  }

  setReportType(value: unknown): void {
    if (
      this.submitPending()
      || typeof value !== 'string'
      || !this.reportTypes().some(
        (reportType) => reportType.reportTypeID === value,
      )
    ) {
      return;
    }

    this.form.controls.reportTypeID.setValue(value);
    this.form.controls.reportTypeID.markAsTouched();
    this.submitError.set(undefined);
  }

  cancel(): void {
    if (!this.submitPending()) {
      this.overlayRef.close();
    }
  }

  async submit(): Promise<void> {
    this.form.markAllAsTouched();
    if (
      this.form.invalid
      || this.submitPending()
      || !this.selectedReportType()
    ) {
      return;
    }

    this.submitPending.set(true);
    this.submitError.set(undefined);
    this.form.disable({ emitEvent: false });

    try {
      const report = await this.reportService.submitReport({
        contentType: this.data.contentType,
        contentID: this.data.contentID,
        reportTypeID: this.form.controls.reportTypeID.getRawValue(),
        additionalInfo: this.form.controls.additionalInfo.getRawValue().trim(),
      });
      this.appNotifications.sendAppNotification({level: 'success', message: 'Report submitted for moderator review.'});
      this.overlayRef.close(report);
    } catch (error) {reportError(error,'report-dialog.ts:168');
      this.submitError.set(
        error instanceof Error
          ? error.message
          : 'Your report could not be submitted. Please try again.',
      );
      this.form.enable({ emitEvent: false });
    } finally {
      this.submitPending.set(false);
    }
  }
}
