import {APP_API_SCHEMA_SHA256} from '@core/interfaces/app-api';
import {FixturePresentationClient} from '@core/services/fixture-client';

describe('UI security surface', () => {
  it('contains the authoritative app-api schema hash and no oracle methods', () => {
    expect(APP_API_SCHEMA_SHA256).toBe('a92d97e0dec4788dc3500e3b76c37373034550291f6d35f53e456b6ef7e83850');
    const surface = Object.getOwnPropertyNames(FixturePresentationClient.prototype).join(' ').toLowerCase();
    for (const forbidden of ['sign(bytes', 'decrypt(ciphertext', 'ratchet_state', 'private_key', 'content_encryption_key', 'archive_key']) {
      expect(surface).not.toContain(forbidden);
    }
  });

});
