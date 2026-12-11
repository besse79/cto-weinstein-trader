import test from 'node:test';
import assert from 'node:assert/strict';
import {explainMkdPaperRowDataGate} from '../src/mkd-paper-cycle.mjs';

const cutoff='2026-12-11T00:00:00.000Z';
const instrumentId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const identity={instrument_id:instrumentId,symbol:'FIX.PA',mic:'XPAR',currency:'EUR',
 provider:'yahoo',valid_from:'2020-01-01T00:00:00.000Z',valid_to:null};
const bar={day:'2026-12-10',source:'MKD',qualityStatus:'valid',provider:'yahoo',revision:1,
 publishedAt:'2026-12-10T20:00:00.000Z',firstAvailableAt:'2026-12-10T20:00:00.000Z',
 observedAt:'2026-12-10T20:00:00.000Z',paperEligible:true};
const row=(overrides={})=>({symbol:'FIX.PA',currency:'EUR',source:'MKD',instrumentId,mic:'XPAR',
 bars:[{...bar}],sessionCoverageComplete:true,dataFresh:true,identityValid:true,paperDataTraceable:true,
 instrumentIdentity:{...identity},qualityStatus:'valid',...overrides});

test('current valid identity and complete certified bars pass without changing eligibility inputs',()=>{
 assert.deepEqual(explainMkdPaperRowDataGate(row(), 'MKD_CERTIFIED', cutoff),[]);
});

test('complete staged provenance passes only in staged PAPER mode',()=>{
 const stagedBars=Array.from({length:52},(_,index)=>{
  const day=new Date(Date.parse('2025-12-12T00:00:00Z')+index*7*86400000).toISOString().slice(0,10);
  const observedAt=new Date(Date.parse(day+'T00:00:00Z')+86400000+60000).toISOString();
  return {...bar,day,qualityStatus:'staged_unverified',paperEligible:false,
   publishedAt:day+'T20:00:00.000Z',firstAvailableAt:day+'T20:01:00.000Z',observedAt};
 });
 assert.deepEqual(explainMkdPaperRowDataGate(row({qualityStatus:'staged_unverified',bars:stagedBars,weeks:52}),
  'MKD_STAGED_PAPER',cutoff),[]);
 assert.ok(explainMkdPaperRowDataGate(row({qualityStatus:'staged_unverified',bars:stagedBars,weeks:52}),
  'MKD_CERTIFIED',cutoff).includes('ROW_QUALITY_NOT_VALID'));
});

test('staged PAPER below 52 weeks is blocked by the ledger gate itself',()=>{
 const stagedBar={...bar,qualityStatus:'staged_unverified',paperEligible:false,
  publishedAt:'2026-12-10T20:00:00.000Z',firstAvailableAt:'2026-12-10T20:01:00.000Z',
  observedAt:'2026-12-11T00:01:00.000Z'};
 const reasons=explainMkdPaperRowDataGate(row({qualityStatus:'staged_unverified',bars:[stagedBar],weeks:51}),
  'MKD_STAGED_PAPER',cutoff);
 assert.ok(reasons.includes('PAPER_HISTORY_BELOW_52_WEEKS'));
});

test('freshness, session completeness, identity presence and provenance failures are reported individually',()=>{
 assert.ok(explainMkdPaperRowDataGate(row({dataFresh:false}), 'MKD_CERTIFIED', cutoff).includes('DATA_NOT_FRESH'));
 assert.ok(explainMkdPaperRowDataGate(row({sessionCoverageComplete:false}), 'MKD_CERTIFIED', cutoff).includes('SESSION_COVERAGE_INCOMPLETE'));
 assert.ok(explainMkdPaperRowDataGate(row({identityValid:false}), 'MKD_CERTIFIED', cutoff).includes('MKD_IDENTITY_NOT_VALID'));
 assert.ok(explainMkdPaperRowDataGate(row({paperDataTraceable:false}), 'MKD_CERTIFIED', cutoff).includes('PAPER_PROVENANCE_INCOMPLETE'));
});

test('identity mismatch and future timestamps remain hard blockers with explicit reasons',()=>{
 const mismatched={...identity,symbol:'OTHER.PA'};
 assert.ok(explainMkdPaperRowDataGate(row({instrumentIdentity:mismatched}), 'MKD_CERTIFIED', cutoff).includes('MKD_SYMBOL_MISMATCH'));
 const future={...bar,observedAt:'2026-12-11T00:00:01.000Z'};
 assert.ok(explainMkdPaperRowDataGate(row({bars:[future]}), 'MKD_CERTIFIED', cutoff).includes('BAR_TIMESTAMP_AFTER_PAPER_CUTOFF'));
});

test('staged bars missing provenance remain blocked and identify the missing provider',()=>{
 const stagedBar={...bar,qualityStatus:'staged_unverified',provider:null,paperEligible:false};
 const reasons=explainMkdPaperRowDataGate(row({qualityStatus:'staged_unverified',bars:[stagedBar]}),
  'MKD_STAGED_PAPER',cutoff);
 assert.ok(reasons.includes('BAR_0_PROVIDER_MISSING'));
});
