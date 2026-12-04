import {ChangeDetectionStrategy, Component, viewChild} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideChevronRight} from '@ng-icons/lucide';
import {CommunityCleanupComponent} from './community-cleanup.component';

@Component({
  selector: 'app-community-storage',
  imports: [CommunityCleanupComponent, NgIcon],
  providers: [provideIcons({lucideChevronRight})],
  templateUrl: './community-storage.component.html',
  styleUrls: ['./management-section.css', './community-storage.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityStorageComponent {
  private readonly cleanup = viewChild(CommunityCleanupComponent);

  hasUnsavedChanges(): boolean {
    return !!this.cleanup()?.hasUnsavedChanges();
  }
}
