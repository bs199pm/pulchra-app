import {ChangeDetectionStrategy, Component, computed, inject, input, signal} from '@angular/core';
import {CdkConnectedOverlay, CdkOverlayOrigin} from '@angular/cdk/overlay';
import {CdkTrapFocus} from '@angular/cdk/a11y';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {CallVolumePreferencesService} from '@core/services/call-volume-preferences.service';
import {CallAudioPlaybackService} from '@core/services/call-audio-playback.service';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideVolume1, lucideVolume2, lucideVolumeX, lucideX} from '@ng-icons/lucide';

@Component({
  selector: 'call-participant-volume',
  imports: [CdkConnectedOverlay, CdkOverlayOrigin, CdkTrapFocus, HlmButtonImports, HlmTooltipImports, NgIcon],
  providers: [provideIcons({lucideVolume1, lucideVolume2, lucideVolumeX, lucideX})],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span cdkOverlayOrigin #origin="cdkOverlayOrigin">
    @if (showButton()) {
    <button hlmBtn variant="secondary" size="icon-sm" type="button"
      class="compact"
      [attr.aria-label]="'Volume for ' + participantName()" aria-haspopup="dialog" [attr.aria-expanded]="open()"
      [disabled]="!listenerID()" [hlmTooltip]="'Volume for you: ' + volume() + '%'" (click)="show()">
      <ng-icon [name]="volume() === 0 ? 'lucideVolumeX' : volume() < 100 ? 'lucideVolume1' : 'lucideVolume2'" size="16px" aria-hidden="true" />
    </button>
    }
    </span>
    <ng-template cdkConnectedOverlay [cdkConnectedOverlayOrigin]="origin" [cdkConnectedOverlayOpen]="open()"
      [cdkConnectedOverlayHasBackdrop]="true" cdkConnectedOverlayBackdropClass="cdk-overlay-transparent-backdrop"
      [cdkConnectedOverlayPush]="true" [cdkConnectedOverlayViewportMargin]="8"
      (backdropClick)="open.set(false)" (overlayKeydown)="onKeydown($event)">
      <div class="volume-panel" role="dialog" aria-modal="true" [attr.aria-label]="'Volume for ' + participantName()"
        cdkTrapFocus [cdkTrapFocusAutoCapture]="true">
        <div class="volume-heading"><strong>Volume for you</strong>
          <button hlmBtn variant="ghost" size="icon-sm" type="button" aria-label="Close volume controls" hlmTooltip="Close" (click)="open.set(false)"><ng-icon name="lucideX" size="16px" aria-hidden="true" /></button>
        </div>
        <div class="volume-value">{{ volume() }}%</div>
        <input cdkFocusInitial type="range" min="0" max="200" step="5" [value]="volume()"
          [attr.aria-label]="participantName() + ' volume'" [attr.aria-valuetext]="volume() + '%'"
          (input)="setFromInput($event)" />
        <div class="volume-scale" aria-hidden="true"><span>0%</span><span>100%</span><span>200%</span></div>
        <div class="volume-actions">
          <button hlmBtn variant="secondary" size="sm" type="button" [disabled]="volume() === 0" (click)="setVolume(0)">Mute for me</button>
          <button hlmBtn variant="ghost" size="sm" type="button" [disabled]="volume() === 100" (click)="setVolume(100)">Reset to 100%</button>
        </div>
        @if (preferences.loadFailed(listenerID(), participantID())) { <p role="status">Saved volume unavailable. Adjust the slider to enable audio.</p> }
        @if (preferences.saveFailed(listenerID(), participantID())) { <p role="status">This volume applies now, but could not be saved.</p> }
        @if (playback.boostUnavailable() && volume() > 100) { <p role="status">Audio boost is unavailable. Playback is limited to 100%.</p> }
      </div>
    </ng-template>
  `,
  styles: `
    :host { display: inline-flex; }
    button.compact { width: 1.75rem; height: 1.75rem; padding: 0; }
    .volume-panel { width: min(17rem, calc(100vw - 1rem)); padding: .75rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--popover); color: var(--popover-foreground); box-shadow: 0 .5rem 2rem color-mix(in oklch, var(--background) 60%, transparent); }
    .volume-heading, .volume-scale, .volume-actions { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
    .volume-heading { font-size: .875rem; }
    .volume-value { text-align: center; font-variant-numeric: tabular-nums; font-weight: 600; }
    input { width: 100%; height: 2rem; accent-color: var(--primary); cursor: pointer; }
    input:focus-visible { outline: 1px solid var(--ring); outline-offset: -1px; box-shadow: 0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent); border-radius: .25rem; }
    .volume-scale, p { color: var(--muted-foreground); font-size: .75rem; }
    .volume-actions { margin-top: .75rem; }
    p { margin-top: .5rem; }
  `,
})
export class CallParticipantVolume {
  readonly showButton = input(true);
  readonly listenerID = input<string | null>(null);
  readonly participantID = input.required<string>();
  readonly participantName = input.required<string>();
  readonly preferences = inject(CallVolumePreferencesService);
  readonly playback = inject(CallAudioPlaybackService);
  readonly open = signal(false);
  readonly volume = computed(() => this.preferences.volume(this.listenerID(), this.participantID()));

  show(): void { this.playback.prepare(); this.open.set(true); }
  setVolume(percent: number): void { this.playback.prepare(); this.preferences.setVolume(this.listenerID(), this.participantID(), percent); }
  setFromInput(event: Event): void { this.setVolume((event.target as HTMLInputElement).valueAsNumber); }
  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.open.set(false); }
  }
}
