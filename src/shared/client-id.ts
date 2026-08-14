let fallbackCounter = 0;
type CryptoWithRandomUuid = {
  randomUUID?: () => string;
};
export function createClientId(
  cryptoApi: CryptoWithRandomUuid | undefined = globalThis.crypto,
) {
  if (typeof cryptoApi?.randomUUID === 'function') {
    try {
      return cryptoApi.randomUUID();
    } catch {
      // Some browsers expose randomUUID but reject it outside a secure context.
    }
  }
  fallbackCounter += 1;
  const randomPart = Math.random().toString(36).slice(2, 10);
  return `client-${Date.now().toString(36)}-${fallbackCounter.toString(36)}-${randomPart}`;
}