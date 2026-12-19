import test from 'node:test';
import assert from 'node:assert/strict';
import {researchAsOf,validateResearchBenchmark} from '../src/exsa-research.mjs';
test('the FT supplement stays attributable, non-certified and outside PAPER',()=>{
 const bar={day:'2025-10-24',provider:'Financial Times',mic:'XETR',currency:'EUR',
  digest:'fd2dc014d3577bfdf4d63cc1191a86c2f224fe637a834a72e85bbb30eec7a195',
  paper_eligible:false,certified:false,matched_surrounding_sessions:4,
  open:57.12,high:57.17,low:56.82,close:57.08,volume:102455,observed_at:'2026-12-12T09:05:42Z'};
 const daily=Array.from({length:300},(_,i)=>({day:new Date(Date.parse('2025-07-01')+i*86400000).toISOString().slice(0,10)}));
 const check=(patch={})=>validateResearchBenchmark({symbol:'EXSA.DE',currency:'EUR',mic:'XETR',
  daily:daily.map(x=>x.day===bar.day?{...bar,...patch}:x)},daily.at(-1).day,'2026-12-13T12:00:00Z');
 assert.equal(check().provider,'Financial Times');
 assert.equal(check().historicalAvailabilityVerified,false);
 for(const patch of [{provider:'yahoo'},{paper_eligible:true},{observed_at:'2026-12-14'},{close:57.09},{day:'2025-10-25'}])
  assert.throws(()=>check(patch),/EXSA supplement/);
});

test('week completion remains bounded by the archived close',()=>{
 assert.equal(researchAsOf('2026-12-19','2026-12-17'),'2026-12-18');
 assert.equal(researchAsOf('2026-12-21','2026-12-17'),'2026-12-18');
 assert.equal(researchAsOf('2026-12-19','2026-12-18'),'2026-12-19');
 assert.equal(researchAsOf('2026-12-18','2026-12-18'),'2026-12-18');
 assert.throws(()=>researchAsOf('2026-12-19','2026-12-20'));
 assert.throws(()=>researchAsOf('2026-12-19','2026-02-29'));
});
