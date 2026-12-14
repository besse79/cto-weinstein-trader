import test from 'node:test';
import assert from 'node:assert/strict';
import {readMkdScanDisplay} from '../src/mkd-scan-display.mjs';
const results=['SPY','EXSA.DE'].map((symbol,index)=>({symbol,currency:index?'EUR':'USD',
 eligible:false,paperEligible:false,executionAuthorized:false,last:{day:'2026-12-11'}}));
const scan={day:'2026-12-14',status:'SUCCESS',finished_at:'2026-12-14T07:47:13Z',expected_count:2,
 scanned_count:2,details:{sessionValidation:{checkedInstruments:2,sessionByMic:{ARCX:'2026-12-11'}}},results};
const db=(...rows)=>({query:async()=>({rows})});
test('display retains the recorded time and research-only flags, with currency filtering',async()=>{
 const report=await readMkdScanDisplay(db(scan),'EUR');
 assert.equal(report.finishedAt,scan.finished_at);
 assert.deepEqual(report.results,[results[1]]);
 assert.equal(report.benchmarks.EUR.latest,'2026-12-11');
 assert.equal(report.counts.excluded,1);
 assert.equal(report.executionAuthorized,false);
});
test('no prior success or network fallback after a missing, partial, failed or unsafe snapshot',async()=>{
 for(const value of [db(),db({...scan,status:'FAILED'},scan),db({...scan,scanned_count:1}),
  db({...scan,details:{}}),db({...scan,results:[results[0],{...results[1],eligible:true}]})]){
  const report=await readMkdScanDisplay(value);
  assert.ok(report.unavailable);
  assert.deepEqual(report.results,[]);
  assert.equal(report.paperEligible,false);
 }
});
