// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { apiFetch } from './api-client';
afterEach(()=>vi.unstubAllGlobals());
it('notifies the shared auth boundary on expired sessions without retrying a write',async()=>{
  const expired=vi.fn();window.addEventListener('lottoluck:session-expired',expired);
  const fetchMock=vi.fn().mockResolvedValue(new Response('{}',{status:401}));vi.stubGlobal('fetch',fetchMock);
  await apiFetch('/api/history',{method:'POST',body:'{}'});
  expect(expired).toHaveBeenCalledTimes(1);expect(fetchMock).toHaveBeenCalledTimes(1);
  window.removeEventListener('lottoluck:session-expired',expired);
});
