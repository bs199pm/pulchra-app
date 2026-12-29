import {APP_API_SCHEMA_SHA256} from '@core/interfaces/app-api';
import {FixturePresentationClient} from '@core/services/fixture-client';

describe('UI security surface', () => {
  it('contains the authoritative app-api schema hash and no oracle methods', () => {
    expect(APP_API_SCHEMA_SHA256).toBe('07b7ce1f97e443a56b756591b9e693da6c9c6f042e473b8b39919f6bfff33548');
    const surface = Object.getOwnPropertyNames(FixturePresentationClient.prototype).join(' ').toLowerCase();
    for (const forbidden of ['sign(bytes', 'decrypt(ciphertext', 'ratchet_state', 'private_key', 'content_encryption_key', 'archive_key']) {
      expect(surface).not.toContain(forbidden);
    }
  });

});
