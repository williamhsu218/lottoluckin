import { describe, expect, it, vi } from 'vitest';
import { findMissingPeriods, normalizeOfficialDraw, syncOfficialCatalog } from './official-catalog';
const row = (n: string) => ({ lotteryDrawNum:n, lotteryDrawTime:'2026-01-01',lotteryDrawResult:'01 02 03 04 05 01 02' });
const page = (pageNo: number, ids: string[], pages=2, total=3) => ({pageNo,pages,total,pageSize:50,list:ids.map(row)});
describe('official catalog integrity', () => {
  it('normalizes official prizes and drops promotions and impossible additional levels', () => {
    const result = normalizeOfficialDraw({...row('07001'),lotteryDrawTime:'2007-05-30',poolBalance:'12,345.67',prizeLevelList:[{prizeLevel:'四等奖',stakeAmountFormat:'3,000'},{prizeLevel:'四等奖(追加)',stakeAmountFormat:'3,000'},{prizeLevel:'一等奖派奖',stakeAmountFormat:'500'}]},'https://webapi.sporttery.cn/');
    expect(result.prizes).toEqual({4:{basic:3000}}); expect(result.poolBalanceBeforeDraw).toBe('12345.67');
    expect(() => normalizeOfficialDraw({...row('26001'),lotteryDrawResult:'01 01 03 04 05 01 02'},'x')).toThrow();
  });
  it.each([0, '0', '0.00', null, undefined, ''])('keeps unavailable legacy pool %s absent', pool => {
    const result = normalizeOfficialDraw({...row('07001'),lotteryDrawTime:'2007-05-30',poolBalance:pool,poolBalanceAfterdraw:pool},'https://webapi.sporttery.cn/');
    expect(result).not.toHaveProperty('poolBalanceBeforeDraw');
    expect(result).not.toHaveProperty('poolBalanceAfterdraw');
  });
  it('retains positive pool precision from the official catalog', () => {
    expect(normalizeOfficialDraw({...row('26001'),poolBalanceAfterdraw:'725,321,799.11'},'https://webapi.sporttery.cn/').poolBalanceAfterdraw).toBe('725321799.11');
  });
  it('finishes only after all unique periods are saved', async () => {
    const updates:any[]=[];
    const result = await syncOfficialCatalog({fetchPage:async n=>n===1?page(1,['26003','26002']):page(2,['26001']),savePage:async rows=>rows.length,onProgress:async p=>{updates.push(p);},pause:async()=>{}});
    expect(result).toMatchObject({state:'completed',fetched:3,pagesDone:2}); expect(updates.length).toBe(3);
  });
  it.each(['empty','repeated','changed','conflict','missing'])('does not declare a full sync for %s data', async kind => {
    const result = await syncOfficialCatalog({fetchPage:async n=> n===1?page(1,['26003','26002']):kind==='empty'?page(2,[]):kind==='repeated'?page(2,['26002']):kind==='changed'?page(2,['26001'],2,4):kind==='missing'?page(2,['26004']):page(2,['26001']),savePage:async rows=>kind==='conflict'?0:rows.length,onProgress:async()=>{},pause:async()=>{}});
    expect(result.state).toBe('partial');
  });
  it('retries once and reports failure while preserving local data', async () => {
    const fetchPage = vi.fn().mockRejectedValue(new Error('offline'));
    const savePage = vi.fn();
    expect((await syncOfficialCatalog({fetchPage,savePage,onProgress:async()=>{},pause:async()=>{}})).state).toBe('failed');
    expect(fetchPage).toHaveBeenCalledTimes(2); expect(savePage).not.toHaveBeenCalled();
    expect(findMissingPeriods([row('26001'),row('26003')])).toEqual(['26002']);
  });
});
