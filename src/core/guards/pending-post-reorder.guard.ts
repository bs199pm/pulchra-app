import type { CanDeactivateFn } from '@angular/router';

interface PendingPostReorderAware {
  canDeactivate(): boolean | Promise<boolean>;
}

export const pendingPostReorderGuard: CanDeactivateFn<PendingPostReorderAware> =
  (component) => component.canDeactivate();
