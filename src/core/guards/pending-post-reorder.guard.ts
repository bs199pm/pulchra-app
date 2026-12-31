import type { CanDeactivateFn } from '@angular/router';

interface PendingPostReorderAware {
  canDeactivate(): boolean | Promise<boolean>;
}

// A profile link can redirect during sign-in before the outlet mounts the profile.
export const pendingPostReorderGuard: CanDeactivateFn<PendingPostReorderAware | null> =
  (component) => component?.canDeactivate() ?? true;
