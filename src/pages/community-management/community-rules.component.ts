import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {AppNotificationService} from '@core/services/app-notification.service';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import {ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {DatePipe} from '@angular/common';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmCheckboxImports} from '@spartan-ng/helm/checkbox';
import {CommunityRulesService, CommunityRules, MAX_RULES_BYTES} from '@core/services/community-rules.service';
import {MessageComposer} from '@shared/components/message-composer/message-composer.component';
import {CommunityManagementContext} from './community-management-context';

@Component({
  selector: 'app-community-rules',
  imports: [HlmSpinnerImports, SkeletonLayout, DatePipe, ReactiveFormsModule, HlmButtonImports, HlmCheckboxImports, MessageComposer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./management-section.css'],
  styles: `
    :host {display:flex; flex-direction:column; flex:1; width:100%; max-width:none; min-height:0}
    .rules-scroll {flex:1; min-height:0; overflow-y:auto; overscroll-behavior:contain; padding:.75rem var(--management-content-padding) var(--management-content-padding) 3rem;}
    .panel {display:flex; flex-direction:column; min-height:100%; margin-bottom:0}
    .rules-actions {flex:none; margin:0; padding:1rem var(--management-content-padding) 1rem 3rem; border-top:1px solid var(--border); background:var(--background);}
    @media(max-width:600px) {.rules-scroll,.rules-actions {padding-inline:1rem;}}
    .panel > :not(message-composer) {flex:none}
    .rules-switch {display:flex;gap:.75rem;align-items:center;margin-block:1rem}
    .character-count {text-align:right}
    .rules-header {display:flex; align-items:center; justify-content:space-between; gap:1rem; flex-wrap:wrap}
    .rules-updated {margin-left:auto; text-align:right}
    message-composer {flex:1; min-height:6rem}
  `,
  template: `@if (loaded(); as rules) {
    <div class="rules-scroll">
      <section class="panel" aria-label="Community rules editor">
        <div class="rules-header">
          <h3>Rules text</h3>
          @if (publishedAt(); as timestamp) {
            <span class="hint rules-updated">Last updated {{timestamp | date:'mediumDate'}}</span>
          }
        </div>
        <message-composer class="fill-height" ariaLabel="Community rules Markdown" [value]="markdown()" [embedded]="true" [canAddAttachments]="false"
          [communityEmojisEnabled]="true"
          [disabled]="busy() || !rules.can_manage" (valueChange)="markdown.set($event)" />
        <p class="hint character-count">{{characters()}} of {{limit}} characters</p>
        <label class="rules-switch"><hlm-checkbox [formControl]="enabled" />Require members to accept rules &amp; terms</label>
        @if (bytes() > limit) {<p role="alert">Rules text is too long. Shorten it before saving.</p>}
      </section>
    </div>
    @if (rules.can_manage) {
      <footer class="actions rules-actions" aria-label="Community rules actions">
        <button hlmBtn type="button" [disabled]="!canSave()" [attr.aria-busy]="busy()" (click)="publish()">
          @if (busy()) {<hlm-spinner aria-hidden="true" /> Saving…} @else {Save changes}
        </button>
        <button hlmBtn type="button" variant="outline" [disabled]="busy() || !hasUnsavedChanges()" (click)="discard()">Discard changes</button>
      </footer>
    }
    } @else {<app-skeleton-layout label="Loading rules" layout="form" />}`,
})
export class CommunityRulesComponent {
  private readonly context = inject(CommunityManagementContext);
  private readonly service = inject(CommunityRulesService);
  private readonly notifications = inject(AppNotificationService);
  readonly loaded = signal<CommunityRules | null>(null);
  readonly publishedAt = computed(() => {
    const timestamp = this.service.rules()?.published_at_ms;
    return timestamp == null ? null : Number(timestamp);
  });
  readonly enabled = new FormControl(false, {nonNullable: true});
  readonly markdown = signal('');
  readonly characters = computed(() => [...this.markdown()].length);
  readonly bytes = computed(() => new TextEncoder().encode(this.markdown()).length);
  readonly limit = MAX_RULES_BYTES;
  readonly busy = signal(false);
  constructor() {
    effect(onCleanup => {
      const scope = this.context.scope();
      if (!scope) return;
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      untracked(() => {void this.service.watchEditor(scope.id, controller.signal);});
    });
    effect(() => {
      const rules = this.service.rules();
      const busy = this.busy();
      if (rules) untracked(() => {
        // Keep the draft and its original rules publication until save or discard.
        if (!busy && !this.hasUnsavedChanges()) this.load(rules);
        if (busy || !rules.can_manage) this.enabled.disable({emitEvent: false});
        else this.enabled.enable({emitEvent: false});
      });
    });
  }
  hasUnsavedChanges(): boolean {const rules = this.loaded(); return !!rules && (this.markdown() !== rules.markdown || this.enabled.value !== rules.enabled);}
  isPending(): boolean {return this.busy();}
  canSave(): boolean {return !this.busy() && !!this.service.rules()?.can_manage && this.hasUnsavedChanges() && this.bytes() <= this.limit && (!this.enabled.value || !!this.markdown().trim());}
  discard(): void {
    const rules = this.service.rules();
    if (!rules || this.busy()) return;
    this.load(rules);
  }
  private load(rules: CommunityRules): void {
    this.loaded.set(rules);
    this.markdown.set(rules.markdown);
    this.enabled.setValue(rules.enabled);
  }
  async publish(): Promise<void> {
    const scope = this.context.scope(), rules = this.loaded();
    if (!scope || !rules || !this.service.rules()?.can_manage || this.busy() || !this.hasUnsavedChanges()) return;
    if (this.bytes() > this.limit || this.enabled.value && !this.markdown().trim()) {
      this.notifications.sendAppNotification({level: 'error', message: 'Add rules text within the size limit before enabling acceptance.'});
      return;
    }
    this.busy.set(true);
    const error = await this.service.publish(scope.id, rules, this.enabled.value, this.markdown());
    if (error) {
      const message = error === 'conflict' ? 'The published rules changed while you were editing. Copy your draft, then choose Discard changes to load the latest rules.'
        : error === 'unauthorized' ? 'You no longer have access to edit these rules.'
        : 'Could not save the community rules. Your draft is still here. Try again.';
      this.notifications.sendAppNotification({level: 'error', message});
    }
    else {this.loaded.set(this.service.rules() ?? {...rules, enabled: this.enabled.value, markdown: this.markdown()});this.notifications.sendAppNotification({level: 'success', message: 'Community rules saved.'});}
    this.busy.set(false);
  }
}
