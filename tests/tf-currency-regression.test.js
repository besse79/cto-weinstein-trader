import test from 'node:test';
import assert from 'node:assert/strict';
import {compareMarketSeries} from '../src/mkd-parity.mjs';
test('matching unsupported currencies cannot establish parity',()=>{
 const bar={day:'2026-01-02',open:10,high:11,low:9,close:10,volume:100,currency:'GBP'};
 assert.equal(compareMarketSeries([bar],[bar]).status,'NO_PARITY');
 for(const currency of ['EUR','USD']){
  const valid={...bar,currency};
  assert.equal(compareMarketSeries([valid],[valid]).status,'PARITY_CONFIRMED');
 }
});
