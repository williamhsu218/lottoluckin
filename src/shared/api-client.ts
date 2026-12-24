export async function apiFetch(url: string, options: RequestInit = {}) {
  const response = await fetch(url, { cache: 'no-store', ...options,
    signal: options.signal || AbortSignal.timeout(options.method && options.method !== 'GET' ? 45000 : 20000) });
  if (response.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new Event('lottoluck:session-expired'));
  return response;
}
export async function apiJson<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await apiFetch(url, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `请求未完成 (${response.status})`);
  return body as T;
}
