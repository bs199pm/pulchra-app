import {newPasswordValid, passwordRequirements} from './password-requirements';

describe('shared account password rules', () => {
  it('requires every rule and matching confirmation', () => {
    const valid = 'Strong password 7!';
    expect(newPasswordValid(valid, valid)).toBe(true);
    for (const password of ['Short7!', 'lowercase only 7!', 'UPPERCASE ONLY 7!', 'No numbers here!', 'No symbols here 7']) {
      expect(newPasswordValid(password, password), password).toBe(false);
    }
    expect(newPasswordValid(valid, '')).toBe(false);
    expect(newPasswordValid(valid, valid + 'x')).toBe(false);
    expect(passwordRequirements(valid, valid).every(rule => rule.met)).toBe(true);
  });

  it('supports Unicode letters and counts the native UTF-8 size limit', () => {
    const valid = 'Éléphant violet 7!';
    expect(newPasswordValid(valid, valid)).toBe(true);
    const boundary = 'Aa7!' + 'é'.repeat(62);
    expect(newPasswordValid(boundary, boundary)).toBe(true);
    const oversized = boundary + 'é';
    expect(newPasswordValid(oversized, oversized)).toBe(false);
  });
});
