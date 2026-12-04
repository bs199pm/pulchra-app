import {reportError} from '@core/services/report-error';
import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, output, signal, untracked} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {DOCUMENT} from '@angular/common';
import {toSignal} from '@angular/core/rxjs-interop';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {MessageComposer, ComposerAttachment} from '../message-composer/message-composer.component';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {REPORT_ERRORS, ReportImageSource, ReportOffence, ReportTarget, ReportWrite, reportOperationId} from '@core/interfaces/community-reports-api';

@Component({
  selector: 'app-community-report-form',
  imports: [ReactiveFormsModule, HlmButtonImports, HlmSelectImports, MessageComposer],
  templateUrl: './community-report-form.component.html',
  styleUrl: './community-report-form.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityReportFormComponent {
  private readonly nativeChanges = inject(MESSAGE_BOARD_NATIVE_CHANGES);
  readonly communityId = input.required<string>();
  readonly target = input.required<ReportTarget>();
  readonly completed = output<string>();
  readonly pendingChanged = output<boolean>();
  private readonly client = inject(CommunityReportsClient);
  private readonly picker = inject(TRUSTED_OPAQUE_HANDLE_PICKER);
  protected readonly images = signal<(ComposerAttachment & {source: ReportImageSource})[]>([]);
  protected readonly importing = signal(false);
  protected readonly attachmentError = signal('');
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly ui = inject(UiCoordinator);
  private readonly destroy = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly scope = computed(() => {
    const id = this.communityId(), target = this.target(), profile = this.prototype.profile(), session = this.ui.unlockReceipt();
    return this.ui.unlocked() && profile?.state === 'ready' && this.prototype.activeCommunity()?.community_id === id ? {id, target, identity: profile.identity_id, device: profile.device_id, session} : null;
  }, {
    // Preserve drafts and in-flight requests when the same profile/community refreshes.
    equal: (previous, current) => previous?.id === current?.id && previous?.target === current?.target
      && previous?.identity === current?.identity && previous?.device === current?.device
      && previous?.session === current?.session,
  });
  protected readonly offences = signal<ReportOffence[]>([]);
  protected readonly busy = signal(false);
  protected readonly loading = signal(false);
  private readAgain = false;
  protected readonly loadError = signal('');
  protected readonly submitted = signal(false);
  protected readonly pending = signal<ReportWrite | null>(null);
  protected readonly error = signal('');
  protected readonly saved = signal<string | null>(null);
  protected readonly form = new FormGroup({
    offence: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    // A Unicode character needs at most four UTF-8 bytes within the native 4,096-byte limit.
    information: new FormControl('', {nonNullable: true, validators: [c => Array.from(c.value as string).length > 1000 ? {characters: true} : null]}),
  });
  protected readonly information = toSignal(this.form.controls.information.valueChanges, {initialValue: ''});
  protected readonly characterCount = computed(() => Array.from(this.information()).length);
  protected readonly offenceLabel = (id: string) => this.offences().find(offence => offence.id === id)?.name ?? 'Choose an offence';

  constructor() {
    effect(onCleanup => {
      const scope = this.scope();
      untracked(() => {
        this.offences.set([]); this.saved.set(null); this.pending.set(null); this.busy.set(false);
        this.loading.set(false); this.loadError.set(''); this.error.set(''); this.submitted.set(false);
        this.pendingChanged.emit(false); this.form.reset();
        this.images.set([]); this.importing.set(false); this.attachmentError.set('');
        if (scope) void this.load();
      });
      if (!scope) return;
      const refresh = () => {if (this.document.visibilityState !== 'hidden') void this.load();};
      const changes = this.nativeChanges.subscribe(refresh);
      this.document.addEventListener('visibilitychange', refresh);
      onCleanup(() => {changes.unsubscribe(); this.document.removeEventListener('visibilitychange', refresh);});
    });
    effect(() => {
      const disabled = this.busy() || !!this.pending();
      untracked(() => disabled ? this.form.disable({emitEvent: false}) : this.form.enable({emitEvent: false}));
    });
  }
  private current(scope: ReturnType<CommunityReportFormComponent['scope']>): boolean {return !this.destroy.destroyed && !!scope && this.scope() === scope;}
  protected async load(): Promise<void> {
    const scope = this.scope(); if (!this.current(scope) || !scope || this.busy() || this.pending() || this.saved()) return;
    if (this.loading()) {this.readAgain = true; return;}
    this.readAgain = false;
    this.loading.set(true);
    try {const value = await this.client.request(scope.id, {kind: 'offences', target_kind: scope.target.kind}); if (!this.current(scope)) return;
      if (this.busy() || this.pending() || this.saved()) return;
      if (value.kind === 'offences') {
        this.offences.set(value.rows); this.loadError.set('');
        if (this.form.controls.offence.value && !value.rows.some(row => row.id === this.form.controls.offence.value)) this.form.controls.offence.reset('');
      } else this.loadError.set('Offences could not be updated. Reconnecting automatically…');
    } finally {if (this.current(scope)) {this.loading.set(false); if (this.readAgain) void this.load();}}
  }
  protected updateInformation(value: string): void {
    this.form.controls.information.setValue(value);
    this.form.controls.information.markAsDirty();
  }
  protected removeImage(id: string): void {
    if (!this.busy() && !this.pending()) this.images.update(images => images.filter(image => image.id !== id));
  }
  protected async addImage(): Promise<void> {
    const scope = this.scope();
    if (!scope || this.busy() || this.pending() || this.importing() || this.images().length >= 4) return;
    this.importing.set(true); this.attachmentError.set('');
    try {
      const picked = await this.picker.pickAttachment(undefined,'report-image');
      if (!this.current(scope)) return;
      if (picked.kind === 'cancelled') return;
      if (picked.kind !== 'selected' || !picked.sourceFile) {this.attachmentError.set('This image could not be added. Try another image.'); return;}
      if (!['image/png', 'image/webp'].includes(picked.mediaType ?? '')) {this.attachmentError.set('Choose an image to attach to your report.'); return;}
      if (BigInt(picked.declaredSize) > 8n * 1024n * 1024n) {this.attachmentError.set('This image is too large. Choose an image smaller than 8 MB.'); return;}
      const handle = reportOperationId();
      const name = picked.displayName ?? 'Image', mediaType = picked.mediaType as 'image/png' | 'image/webp';
      this.images.update(images => [...images, {id: handle, displayName: name, mediaType, previewDataUrl: picked.previewDataUrl,
        source: {source_file: picked.sourceFile, declared_size: picked.declaredSize, display_name: name, media_type: mediaType}}]);
    } catch (caughtError) {reportError(caughtError,'community-report-form.component.ts:121');if (this.current(scope)) this.attachmentError.set('This image could not be added. Try again.');}
    finally {if (this.current(scope)) this.importing.set(false);}
  }
  protected async submit(): Promise<void> {
    const scope = this.scope(); if (!scope || this.busy() || this.importing() || this.saved()) return;
    let operation = this.pending();
    if (!operation) {this.submitted.set(true); if (this.form.invalid) {this.form.markAllAsTouched(); return;} const offence = this.offences().find(o => o.id === this.form.controls.offence.value); if (!offence) return;
      operation = {kind: 'submit', operation_id: reportOperationId(), report_id: reportOperationId(), offence: {id: offence.id, version: offence.version}, target: scope.target, information: this.form.controls.information.value, evidence: [], images: this.images().map(image => image.source)};}
    this.pending.set(operation); this.busy.set(true); this.pendingChanged.emit(true); this.error.set('');
    try {const value = await this.client.request(scope.id, operation); if (!this.current(scope)) return;
      if (value.kind === 'saved') {this.pending.set(null); this.saved.set(value.report_id); this.form.reset(); this.images.set([]); this.completed.emit(value.report_id);}
      else {const code = value.kind === 'error' ? value.code : 'unavailable'; this.error.set(code === 'invalid_input' ? 'Choose an offence and keep additional information within 1,000 characters.' : REPORT_ERRORS[code]); if (code !== 'unavailable' && code !== 'commit_ambiguous') this.pending.set(null);}
    } finally {if (this.current(scope)) {this.busy.set(false); this.pendingChanged.emit(!!this.pending());}}
  }
}
