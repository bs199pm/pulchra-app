import {DisplayCode} from '@core/interfaces/app-api';

const DISPLAY_COPY: Record<DisplayCode, string> = {
  api_mismatch: 'This version of Pulchra needs to be updated.',
  schema_mismatch: 'This version of Pulchra needs to be updated.',
  invalid_request: 'Pulchra could not use that information. Check it and try again.',
  request_too_large: 'The request exceeds the local size limit.',
  permission_denied: 'That action was not approved.',
  device_locked: 'Unlock Pulchra to continue.',
  confirmation_needed: 'Please confirm this action to continue.',
  confirmation_rejected: 'The action was cancelled.',
  confirmation_expired: 'The confirmation took too long. Please try again.',
  core_busy: 'Pulchra is finishing another task. Try again in a moment.',
  unlock_rate_limited: 'There were too many unlock attempts. Wait a moment and try again.',
  resource_unavailable: 'Pulchra could not load that information. Please try again.',
  cursor_invalid: 'This list changed. Refresh it to continue.',
  client_must_resync: 'Refresh to get the latest information.',
  operation_cancelled: 'The action was cancelled. Nothing was changed.',
  operation_already_committed: 'The action may already be complete. Refresh to check.',
  unexpected_failure: 'Something went wrong. Nothing was changed. Please try again.',
  cleanup_required: 'Pulchra needs to finish locking before you can continue.',
};

export function displayCopy(code: DisplayCode): string {
  return DISPLAY_COPY[code];
}
