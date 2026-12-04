import {DatePipe} from '@angular/common';
import {ChangeDetectionStrategy, Component, computed, inject, input, model, signal} from '@angular/core';
import {RouterLink} from '@angular/router';
import {BrnDialogState} from '@spartan-ng/brain/dialog';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {CommunityRulesService} from '@core/services/community-rules.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {MarkdownRenderer} from './markdown-renderer/markdown-renderer.component';
import {CommunityCard} from './community-card/community-card.component';
import {SkeletonLayout} from './skeleton/skeleton-layout';

@Component({
  selector: 'community-rules-gate',
  imports: [DatePipe, RouterLink, HlmButtonImports, HlmDialogImports, MarkdownRenderer, CommunityCard, SkeletonLayout],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './community-rules-gate.component.html',
  styleUrl: './community-rules-gate.component.scss',
})
export class CommunityRulesGateComponent {
  readonly required = input(true);
  readonly state = model<BrnDialogState>('closed');
  readonly prototype = inject(PrototypeCoordinator);
  readonly published = computed(() => {
    const timestamp=this.service.rules()?.published_at_ms;
    return timestamp == null ? null : new Date(Number(timestamp));
  });
  onState(state: BrnDialogState): void {if (!this.required()) this.state.set(state);}
  readonly service = inject(CommunityRulesService);
  readonly busy = signal(false);
  readonly error = signal('');
  async accept(revision: string): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true); this.error.set('');
    const result = await this.service.accept(revision);
    if (result.kind === 'error') this.error.set(result.code === 'conflict'
      ? 'The rules changed while you were reading. Please review the updated version and accept again.'
      : 'Your acceptance could not be saved. Please try again.');
    this.busy.set(false);
  }
}
