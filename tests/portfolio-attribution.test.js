import {test} from 'node:test';
import assert from 'node:assert/strict';
import {attributePortfolio} from '../src/portfolio-attribution.mjs';

const equityCurve=[{week:'2025-01-06',equity:500,cash:500},
 {week:'2025-01-13',equity:500,cash:400,warmup:true},
 {week:'2025-01-20',equity:508,cash:400}];
const benchmarkDaily=equityCurve.map(({week:day},i)=>{
 const close=[100,110,121][i];
 return {day,open:close,high:close,low:close,close,volume:100};
});
const sample={equityCurve,benchmarkDaily,orders:[
 {week:'2025-01-06',fee:5,slippage:1},{week:'2025-01-20',fee:1.5,slippage:.5}]};
test('decouples lagged cash, capital divergence, costs and residual',()=>{
 const r=attributePortfolio(sample,2);
 for(const [k,v] of Object.entries({gap:-97,cashEffect:-90,warmupCashEffect:-50,capitalEffect:-5,fees:1.5,slippage:.5,selectionAndTiming:0}))
  assert.ok(Math.abs(r[k]-v)<1e-8,k);
 assert.equal(r.executionAuthorized,false);
});
test('refuses holes, invalid costs and invalid balances',()=>{
 for(const bad of [{benchmarkDaily:benchmarkDaily.slice(1)},{equityCurve:equityCurve.slice(1)},
 {orders:[{week:'2025-01-20',fee:-1,slippage:0}]},{equityCurve:equityCurve.map(p=>({...p,cash:NaN}))}])
  assert.throws(()=>attributePortfolio({...sample,...bad},2));
});
