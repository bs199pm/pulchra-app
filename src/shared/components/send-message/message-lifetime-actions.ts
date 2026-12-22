import {ChangeDetectionStrategy, Component, computed, input, model, output} from '@angular/core';
import {HlmDropdownMenuImports} from '@spartan-ng/helm/dropdown-menu';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';

@Component({
  selector: 'message-lifetime-actions',
  imports: [HlmDropdownMenuImports, HlmTooltipImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './gallery-toggle.scss',
  template: `
    <button type="button" class="timer" [class.active]="!!seconds() || viewOnce()" [disabled]="disabled()"
      [hlmDropdownMenuTrigger]="lifetimeMenu" align="end" side="top"
      aria-label="Message privacy" [hlmTooltip]="timerHint()" position="top">
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle cx="12" cy="14" r="8" />
        <path d="M10 2h4M12 10v4l3 1.5M18 8l2-2" />
      </svg>
    </button>
    <ng-template #lifetimeMenu>
      <div hlmDropdownMenu aria-label="Message privacy" class="min-w-40">
        @for (option of choices; track option.seconds) {
          <button type="button" hlmDropdownMenuCheckbox [checked]="option.seconds === seconds()"
            [keepOpen]="false" [disabled]="disabled()"
            (triggered)="seconds.set(seconds() === option.seconds ? undefined : option.seconds)">
            {{ option.label }}
            <hlm-dropdown-menu-checkbox-indicator />
          </button>
        }
        @if (showGallery()) {
          <hlm-dropdown-menu-separator />
          <button type="button" hlmDropdownMenuCheckbox [checked]="viewOnce()" [disabled]="disabled()"
            [keepOpen]="true" (triggered)="toggleGallery.emit()">
            View once
            <hlm-dropdown-menu-checkbox-indicator />
          </button>
        }
      </div>
    </ng-template>
  `,
})
export class MessageLifetimeActions {
  readonly seconds = model<number | undefined>();
  readonly disabled = input(false);
  readonly showGallery = input(false);
  readonly viewOnce = input(false);
  readonly toggleGallery = output<void>();
  readonly choices = [
    {seconds: 1800, label: '30 minutes'},
    {seconds: 3600, label: '1 hour'},
    {seconds: 14400, label: '4 hours'},
    {seconds: 28800, label: '8 hours'},
    {seconds: 86400, label: '24 hours'},
  ];
  readonly timerHint = computed(() => {
    const seconds = this.seconds();
    const timer = !seconds ? '' : seconds < 3600 ? seconds / 60 + 'm' : seconds / 3600 + 'h';
    return [timer, this.viewOnce() ? 'View once' : ''].filter(Boolean).join(' \u00b7 ') || 'Message privacy';
  });
}
