import { describe, expect, it } from 'vitest';
import { normalizeDrawNum, prizeLevelForRule, quotePrize, ruleForDraw } from './prize-rules';
import { runCustomBacktest } from './custom-backtest';
import { buildHistoryLedger } from './history-ledger';
const draw = (lotteryDrawNum: string) => ({ lotteryDrawNum, lotteryDrawTime: '2026-02-02', lotteryDrawResult: '01 02 03 04 05 01 02' });
describe('historical prize rules and provenance', () => {
  it.each([['07001','dlt-2007'], ['09120','dlt-2007'], ['09121','dlt-2009'], ['14051','dlt-2009'], ['14052','dlt-2014'], ['19018','dlt-2014'], ['19019','dlt-2019'], ['26013','dlt-2019'], ['26014','dlt-2026']])('selects boundary %s', (number, rule) => expect(ruleForDraw(number)?.id).toBe(rule));
  it('rejects unknown periods and supports full year periods', () => { expect(normalizeDrawNum('2019019')).toBe('19019'); expect(ruleForDraw('003')).toBeNull(); });
  it.each([
    ['07001', [3,4,5,6,6,7,8]], ['09121', [3,4,5,6,6,7,8]],
    ['14052', [3,3,4,4,5,5,6]], ['19019', [3,4,5,6,7,8,9]], ['26014', [3,3,4,5,5,6,7]],
  ])('matches conditions in %s', (number, expected) => {
    const conditions = [[5,0],[4,2],[4,1],[3,2],[4,0],[2,2],[0,2]];
    expect(conditions.map(([f,b]) => prizeLevelForRule(f,b,ruleForDraw(number)))).toEqual(expected);
  });
  it('applies 2009 and 2014 fixed additional amounts only in eligible levels', () => {
    expect(quotePrize(5,draw('09120'),{additional:true}).amount).toBe(500);
    expect(quotePrize(5,draw('09121'),{additional:true}).amount).toBe(900);
    expect(quotePrize(4,draw('14052'),{additional:true}).amount).toBe(300);
    expect(quotePrize(6,draw('14052'),{additional:true}).amount).toBe(5);
    expect(quotePrize(3,draw('19019'),{additional:true}).amount).toBe(10000);
  });
  it('never substitutes a default jackpot, zero winner amount or draw-after pool', () => {
    expect(quotePrize(1,draw('26014')).amount).toBeNull();
    expect(quotePrize(3,draw('19018')).amount).toBeNull();
    expect(quotePrize(3,{...draw('26014'),poolBalanceAfterdraw:'900000000'}).amount).toBeNull();
    expect(quotePrize(3,{...draw('26014'),poolBalanceBeforeDraw:'799999999.99'}).amount).toBe(5000);
    expect(quotePrize(3,{...draw('26014'),poolBalanceBeforeDraw:'800000000'}).amount).toBe(6666);
  });
  it('uses an announced floating amount, derives missing additions, and ignores invalid API additions', () => {
    const published = { ...draw('19018'), provenance: {provider:'sporttery' as const}, prizes:{3:{basic:6267,additional:9999999}} };
    expect(quotePrize(3,published,{additional:true})).toMatchObject({amount:10027,source:'derived'});
    expect(quotePrize(3,{...published,prizes:{3:{basic:0}}}).amount).toBeNull();
    expect(quotePrize(3,{...published,provenance:{provider:'fallback'}}).amount).toBeNull();
    expect(quotePrize(4,{...draw('19019'),provenance:{provider:'sporttery'},prizes:{4:{basic:999999}}})).toMatchObject({amount:3000,source:'rule'});
  });
  it('keeps historical and current-rule simulation outcomes separate', () => {
    const input = { draws:[{front:[1,2,3,4,6],back:[1,2]}], results:[{...draw('19019'),lotteryDrawTime:'2019-02-20',poolBalanceBeforeDraw:'500000000'}], purchaseDate:'2019-02-20' };
    expect(runCustomBacktest(input)).toMatchObject({bestLevel:4,estimatedPrize:3000,unknownPrizeCount:0});
    expect(runCustomBacktest({...input,ruleMode:'current_simulation'})).toMatchObject({bestLevel:3,estimatedPrize:5000,prizeSources:['simulation']});
  });
  it('preserves manually entered settlement including zero and treats null as missing', () => {
    const record = {id:'fixture',front:JSON.stringify([{front:[1,2,3,4,5],back:[1,2]}]),back:'[]',excluded:'{"actual_prize":0}',purchased:true,created_at:'2026-02-02T08:00:00Z'};
    expect(buildHistoryLedger([record],[draw('26014')])[0]).toMatchObject({actualPrize:0,prize:0});
    expect(buildHistoryLedger([{...record,excluded:'{"actual_prize":null}'}],[draw('26014')])[0]).toMatchObject({actualPrize:null,prize:null});
  });
});
