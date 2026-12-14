import assert from 'node:assert/strict';
import test from 'node:test';
import {reconcilePaperDisplay} from '../src/mkd-portfolio-display.mjs';
const position={id:1,symbol:'FIX.PA',qty:1.234567,last:9,quoteDate:'2025-01-01',stop:16};
const mark={instrument_id:1,symbol:'FIX.PA',quantity:1.234567,close:20,market_value_eur:24.69134,
 session_day:'2026-12-11',provider:'yahoo',revision:1};
const cycle={status:'SUCCESS',business_day:'2026-12-14',cash_eur:475,market_value_eur:24.69134,equity_eur:499.69134,marks:[mark]};
const run=extra=>reconcilePaperDisplay({cash:475,positions:[position],cycle:{...cycle,...extra}});
test('automatic position display uses the stored MKD session and reconciled portfolio',()=>{
 const r=run();
 assert.equal(r.equity,499.69134);
 assert.equal(r.positions[0].last,20);
 assert.equal(r.positions[0].quoteDate,'2026-12-11');
 assert.equal(r.positions[0].alert,'HOLD');
 assert.equal(position.last,9);
});
test('blocked, missing, inconsistent and misidentified marks never fall back to stale local prices',()=>{
 for(const patch of [{status:'BLOCKED'},{marks:[]},{cash_eur:500},{equity_eur:500},
  ...[{instrument_id:2},{quantity:1},{provider:null},{close:21},{session_day:'2026-12-15'}]
   .map(change=>({marks:[{...mark,...change}]}))]){
  const r=run(patch);
  assert.equal(r.equity,null);
  assert.equal(r.positions[0].last,null);
  assert.equal(r.positions[0].alert,'MARK_UNAVAILABLE');
 }
 assert.equal(reconcilePaperDisplay({positions:[],cash:500,cycle:null}).equity,500);
});
