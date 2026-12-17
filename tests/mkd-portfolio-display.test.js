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

test('legacy mark preserves its booked value without inventing the lost source digits',()=>{
 const qty=1.716736,rounded=18.809999,booked=32.291803;
 const result=reconcilePaperDisplay({positions:[{...position,qty}],cash:467.433672,cycle:{
  ...cycle,cash_eur:467.433672,market_value_eur:booked,equity_eur:499.725475,
  marks:[{...mark,quantity:qty,close:rounded,market_value_eur:booked,source_close:null,close_precision:'LEGACY_6DP'}]}});
 assert.equal(result.positions[0].marketValue,booked);
 assert.equal(result.positions[0].sourceClose,null);
 assert.equal(result.positions[0].closePrecision,'LEGACY_6DP');
 assert.equal(result.equity,499.725475);
 assert.equal(Number((qty*rounded).toFixed(6)),32.291802);
});
test('source decimal marks require exact database reconciliation even for one micro-euro',()=>{
 const exact={...mark,source_close:'20.00000001',close_precision:'SOURCE_DECIMAL',close:20.00000001,product_verified:true};
 assert.equal(run({marks:[exact]}).positions[0].sourceClose,'20.00000001');
 for(const patch of [{product_verified:false,market_value_eur:24.691341},{product_verified:null},
   {source_close:null},{source_close:'20'},{close_precision:'LEGACY_6DP'}])
  assert.equal(run({marks:[{...exact,...patch}]}).equity,null);
});

test('marked exposure and net loss at the stop count exit costs only once',async()=>{
 const {positionRisk}=await import('../src/mkd-portfolio-display.mjs');
 const p={qty:1.716736,stop:16.709999,cost:32.56632805376};
 assert.deepEqual(positionRisk(p,32.291803),{unrealizedPnl:-.274525,residualRisk:4.133833,
  stopNetPnl:-4.408358,estimatedExitFee:.5,stopFill:16.693289});
 assert.equal(positionRisk({...p,stop:null},32.291803).residualRisk,null);
});
