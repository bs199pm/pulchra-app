import {DisplayCode} from '@core/interfaces/app-api';
import {displayCopy} from '@core/services/display-copy';

describe('safe display copy', () => {
  it('maps every frozen display code to non-reflective user copy', () => {
    const codes: readonly DisplayCode[] = [
      'api_mismatch', 'schema_mismatch', 'invalid_request', 'request_too_large', 'permission_denied',
      'device_locked', 'confirmation_needed', 'confirmation_rejected', 'confirmation_expired',
      'core_busy', 'unlock_rate_limited', 'resource_unavailable', 'cursor_invalid',
      'client_must_resync', 'operation_cancelled', 'operation_already_committed',
      'unexpected_failure', 'cleanup_required',
    ];
    for (const code of codes) {
      expect(displayCopy(code).length).toBeGreaterThan(10);
      expect(displayCopy(code)).not.toContain(code);
    }
  });
});
