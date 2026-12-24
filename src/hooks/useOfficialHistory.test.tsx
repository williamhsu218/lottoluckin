// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useOfficialHistory } from './useOfficialHistory';
const list=[{lotteryDrawNum:'26102',lotteryDrawTime:'2026-09-07',lotteryDrawResult:'01 02 03 04 05 01 02'}];
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
afterEach(()=>{vi.unstubAllGlobals();});
describe('shared page history loading',()=>{
  it('coalesces page requests and retains the last successful full catalog after a refresh failure',async()=>{
    const fetchMock=vi.fn().mockResolvedValue(new Response(JSON.stringify({value:{list}}),{status:200}));vi.stubGlobal('fetch',fetchMock);
    let hook!:ReturnType<typeof useOfficialHistory>;
    function Harness(){hook=useOfficialHistory();return null;}
    const root=createRoot(document.createElement('div'));
    await act(async()=>{root.render(<Harness/>);});
    await act(async()=>{await Promise.all([hook.loadBacktestResults(),hook.loadTrendAnalysisData()]);});
    expect(fetchMock).toHaveBeenCalledTimes(1);expect(hook.backtestLotteryResults).toEqual(list);expect(hook.trendLotteryResults).toEqual(list);
    await act(async()=>{await hook.loadDrawResults();});expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockRejectedValue(new Error('offline'));
    await act(async()=>{await hook.loadBacktestResults({force:true});});
    expect(hook.backtestLotteryResults).toEqual(list);expect(hook.historyError).toBe('offline');expect(hook.isFetchingResults).toBe(false);
    await act(async()=>root.unmount());
  });
});
