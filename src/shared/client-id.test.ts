import { describe, expect, it } from 'vitest';
import { createClientId } from './client-id';
describe('client id compatibility', () => {
  it('uses crypto.randomUUID when the browser provides it', () => {
    expect(createClientId({ randomUUID: () => 'native-id' })).toBe('native-id');
  });
  it('creates unique fallback ids when randomUUID is unavailable', () => {
    const first = createClientId({});
    const second = createClientId({});
    expect(first).toMatch(/^client-[a-z0-9]+-[a-z0-9]+-[a-z0-9]+$/);
    expect(second).not.toBe(first);
  });
  it('falls back when an exposed randomUUID rejects the call', () => {
    const id = createClientId({ randomUUID: () => { throw new Error('insecure context'); } });
    expect(id).toMatch(/^client-/);
  });
});