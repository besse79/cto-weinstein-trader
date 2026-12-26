import test from 'node:test';
import assert from 'node:assert/strict';
import {watch} from '../src/position-watch.mjs';
const symbol='ENG.MC',day='2026-12-24',time='2026-12-25T10:00:00Z';
const account={cash:100,equity:125,positions:[{symbol,qty:2,stop:9}],
 trades:[{symbol,side:'BUY',qty:2,mode:'PAPER',created_at:'2026-12-23T12:00:00Z'}]};
const bar={day,low:10,close:11,qualityStatus:'staged_unverified',provider:'yahoo',revision:1,
 source:'MKD',firstAvailableAt:time,publishedAt:time,observedAt:time,paperEligible:false};
const run=(bars,days=[day])=>watch(account,null,{asOf:'2026-12-26T10:00:00Z',
 calendar:async()=>({days}),history:async()=>({currency:'EUR',bars,
 instrumentIdentity:{valid_from:'2026-01-01T00:00:00Z'}})});
test('holiday and ledger isolation',async()=>{
 const r=await run([bar]);
 assert.equal(r.indicativeEUR,122);
 assert.equal(account.equity,125);
 assert.equal(r.executionAuthorized,false);
});
test('gaps never clear risk, lows only flag',async()=>{
 const days=['2026-12-23',day];
 assert.equal((await run([bar],days)).positions[0].risk,'UNKNOWN');
 assert.equal((await run([{...bar,low:8}],days)).positions[0].risk,'REVIEW');
 assert.equal((await run([{...bar,day:days[0]}],days)).indicativeEUR,null);
});
test('reject future observations',async()=>{
 assert.equal((await run([{...bar,observedAt:'2026-12-27T00:00:00Z'}])).indicativeEUR,null);
});
