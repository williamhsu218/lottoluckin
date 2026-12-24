// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HolidayClosuresPanel from './HolidayClosuresPanel';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const setInputValue = (el: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('HolidayClosuresPanel', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('loads closures with target preview, adds a custom closure, and resets to defaults', async () => {
    const initialPayload = {
      closures: [
        { id: 'builtin-2026-spring-festival', label: '2026年春节休市', startDate: '2026-02-14', endDate: '2026-02-23', enabled: true, builtin: true },
      ],
      isCustomized: false,
      updatedAt: null,
      targetPreview: {
        latestDrawNum: '26106',
        latestDrawDate: '2026-09-16',
        targetDrawNum: '26107',
        targetDrawDate: '2026-09-19',
      },
    };
    const addedPayload = {
      closures: [
        ...initialPayload.closures,
        { id: 'custom-1', label: '临时休市', startDate: '2026-09-18', endDate: '2026-09-20', enabled: true, builtin: false },
      ],
      isCustomized: true,
      updatedAt: '2026-12-24T00:00:00.000Z',
      targetPreview: {
        latestDrawNum: '26106',
        latestDrawDate: '2026-09-16',
        targetDrawNum: '26107',
        targetDrawDate: '2026-09-21',
        skippedHolidayLabel: '临时休市',
      },
    };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/data/holiday-closures' && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(initialPayload), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === '/api/data/holiday-closures' && init?.method === 'PUT') {
        return new Response(JSON.stringify(addedPayload), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === '/api/data/holiday-closures/reset' && init?.method === 'POST') {
        return new Response(JSON.stringify(initialPayload), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => { root.render(<HolidayClosuresPanel />); });
    expect(host.textContent).toContain('2026年春节休市');
    expect(host.textContent).toContain('第 26107 期');
    expect(host.textContent).toContain('2026-09-19');

    const labelInput = host.querySelector('input[aria-label="休市名称"]') as HTMLInputElement;
    const startInput = host.querySelector('input[aria-label="休市开始日期"]') as HTMLInputElement;
    const endInput = host.querySelector('input[aria-label="休市结束日期"]') as HTMLInputElement;

    await act(async () => {
      setInputValue(labelInput, '临时休市');
      setInputValue(startInput, '2026-09-18');
      setInputValue(endInput, '2026-09-20');
    });
    const addBtn = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('添加休市区间'))!;
    await act(async () => { addBtn.click(); });

    expect(host.textContent).toContain('2026-09-21');
    expect(host.textContent).toContain('已自动跳过 临时休市');
    expect(host.querySelector('[role="status"]')).not.toBeNull();

    const resetBtn = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('恢复默认休市表'))!;
    await act(async () => { resetBtn.click(); });
    expect(host.textContent).toContain('2026-09-19');
    expect(host.querySelector('[role="status"]')).not.toBeNull();
  });

  it('shows validation alert when endDate precedes startDate without calling server', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      closures: [], isCustomized: false, updatedAt: null, targetPreview: null,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => { root.render(<HolidayClosuresPanel />); });
    const labelInput = host.querySelector('input[aria-label="休市名称"]') as HTMLInputElement;
    const startInput = host.querySelector('input[aria-label="休市开始日期"]') as HTMLInputElement;
    const endInput = host.querySelector('input[aria-label="休市结束日期"]') as HTMLInputElement;

    await act(async () => {
      setInputValue(labelInput, '无效区间');
      setInputValue(startInput, '2026-09-20');
      setInputValue(endInput, '2026-09-18');
    });
    const addBtn = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('添加休市区间'))!;
    await act(async () => { addBtn.click(); });

    expect(host.querySelector('[role="alert"]')?.textContent).toContain('结束日期不能早于开始日期');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('toggles a closure enabled state, deletes a closure, and reloads when refreshKey changes', async () => {
    const firstPayload = {
      closures: [
        { id: 'builtin-2026-spring-festival', label: '2026年春节休市', startDate: '2026-02-14', endDate: '2026-02-23', enabled: true, builtin: true },
        { id: 'custom-1', label: '国庆加休', startDate: '2026-10-01', endDate: '2026-10-07', enabled: true, builtin: false },
      ],
      isCustomized: true,
      updatedAt: '2026-12-24T00:00:00.000Z',
      targetPreview: {
        latestDrawNum: '26110',
        latestDrawDate: '2026-09-30',
        targetDrawNum: '26111',
        targetDrawDate: '2026-10-10',
        skippedHolidayLabel: '国庆加休',
      },
    };
    const toggledPayload = {
      ...firstPayload,
      closures: [
        firstPayload.closures[0],
        { ...firstPayload.closures[1], enabled: false },
      ],
      targetPreview: {
        latestDrawNum: '26110',
        latestDrawDate: '2026-09-30',
        targetDrawNum: '26111',
        targetDrawDate: '2026-10-03',
      },
    };
    const deletedPayload = {
      ...firstPayload,
      closures: [firstPayload.closures[0]],
      targetPreview: {
        latestDrawNum: '26110',
        latestDrawDate: '2026-09-30',
        targetDrawNum: '26111',
        targetDrawDate: '2026-10-03',
      },
    };
    const refreshedPayload = {
      ...deletedPayload,
      targetPreview: {
        latestDrawNum: '26111',
        latestDrawDate: '2026-10-03',
        targetDrawNum: '26112',
        targetDrawDate: '2026-10-05',
      },
    };

    let getCount = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/data/holiday-closures' && (!init?.method || init.method === 'GET')) {
        getCount += 1;
        return new Response(JSON.stringify(getCount === 1 ? firstPayload : refreshedPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/data/holiday-closures' && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        const resPayload = body.closures.length === 1 ? deletedPayload : toggledPayload;
        return new Response(JSON.stringify(resPayload), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => { root.render(<HolidayClosuresPanel refreshKey={0} />); });
    expect(host.textContent).toContain('已自动跳过 国庆加休');

    const toggleCheckbox = host.querySelector('input[aria-label="启用 国庆加休"]') as HTMLInputElement;
    expect(toggleCheckbox.checked).toBe(true);
    await act(async () => { toggleCheckbox.click(); });
    expect(host.textContent).toContain('2026-10-03');
    expect(host.textContent).not.toContain('已自动跳过 国庆加休');

    const deleteBtn = host.querySelector('button[aria-label="删除 国庆加休"]') as HTMLButtonElement;
    await act(async () => { deleteBtn.click(); });
    expect(host.querySelector('ul[aria-label="休市区间列表"]')?.textContent).not.toContain('国庆加休');
    expect(host.querySelector('[role="status"]')?.textContent).toContain('已删除');

    await act(async () => { root.render(<HolidayClosuresPanel refreshKey={1} />); });
    expect(host.textContent).toContain('第 26112 期');
    expect(host.textContent).toContain('2026-10-05');
  });

  it('shows an error alert and keeps previous closures when server save fails', async () => {
    const initialPayload = {
      closures: [
        { id: 'builtin-2026-spring-festival', label: '2026年春节休市', startDate: '2026-02-14', endDate: '2026-02-23', enabled: true, builtin: true },
      ],
      isCustomized: false,
      updatedAt: null,
      targetPreview: null,
    };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/data/holiday-closures' && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(initialPayload), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === '/api/data/holiday-closures' && init?.method === 'PUT') {
        return new Response(JSON.stringify({ error: '服务器保存失败' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => { root.render(<HolidayClosuresPanel />); });
    const toggleCheckbox = host.querySelector('input[aria-label="启用 2026年春节休市"]') as HTMLInputElement;
    expect(toggleCheckbox.checked).toBe(true);

    await act(async () => { toggleCheckbox.click(); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('服务器保存失败');
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect((host.querySelector('input[aria-label="启用 2026年春节休市"]') as HTMLInputElement).checked).toBe(true);
  });
});
