import {invoke} from '../runtime/client.mjs';
import {InjectionToken, signal} from '@angular/core';

export const missingStandardLibraryIntegration = signal<string | null>(null);
export let accountTransition = 0;
/** Invalidates presentation after a successful explicit central connection; no polling. */
export const centralConnectionRevision = signal(0);
/** Keep the existing shield mounted until explicit host locking completes. */
export const accountLockPending = signal(false);
export function invalidateAccountWork(): void {
  accountTransition++;
  missingStandardLibraryIntegration.set(null);
  centralConnectionRevision.set(0);
}

/** UI state around direct calls to the standard-library client. */
export interface SdkCallContext { communityId?: string; options?: Record<string, unknown>; }

export type SdkRequest = <T = unknown>(command: string, request?: unknown, context?: SdkCallContext) => Promise<T>;

export const SDK_REQUEST = new InjectionToken<SdkRequest>('SDK_REQUEST', {
  providedIn: 'root', factory: () => standardLibraryRequest,
});

export async function standardLibraryRequest<T = unknown>(command: string, request: unknown = {}, context?: SdkCallContext, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  missingStandardLibraryIntegration.set(command);
  return invoke<T>(command,request,context,signal);
}
