import {ChangeDetectionStrategy, Component, output} from '@angular/core';
import {HlmAlertImports} from '@spartan-ng/helm/alert';
import {HlmButtonImports} from '@spartan-ng/helm/button';

@Component({
  selector: 'app-resync-notice',
  imports: [HlmAlertImports, HlmButtonImports],
  templateUrl: './resync-notice.component.html',
  styleUrl: './resync-notice.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResyncNotice {
  readonly requery = output<void>();
}
