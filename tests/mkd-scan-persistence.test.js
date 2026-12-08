import test from 'node:test';
import assert from 'node:assert/strict';
import {isMkdScanWindow,normalizeMkdScan,shouldRetryMkdScan} from '../src/mkd-scan-persistence.mjs';

const scan={source:'MKD_VERSIONED_READ_ONLY',mode:'RESEARCH_ONLY',executionAuthorized:false,
 paperEligible:false,results:[{symbol:'SPY',currency:'USD',source:'MKD',qualityStatus:'staged_unverified',
 reasons:['PAPER_PROVENANCE_INCOMPLETE'],providerAvailable:false,eligible:false,paperEligible:false,
 executionAuthorized:false}]};

test('daily MKD scan runs only on weekdays from 06:00 Paris local time',()=>{
 assert.equal(isMkdScanWindow({weekday:'Mon',minute:359}),false);
 assert.equal(isMkdScanWindow({weekday:'Mon',minute:360}),true);
 assert.equal(isMkdScanWindow({weekday:'Fri',minute:1300}),true);
 assert.equal(isMkdScanWindow({weekday:'Sat',minute:500}),false);
 assert.equal(isMkdScanWindow({weekday:'Sun',minute:500}),false);
});

test('scan persistence retains provenance and blockers while forcing research-only flags',()=>{
 const [row]=normalizeMkdScan(scan);
 assert.equal(row.source,'MKD');
 assert.equal(row.provider,null);
 assert.equal(row.qualityStatus,'staged_unverified');
 assert.deepEqual(row.reasons,['PAPER_PROVENANCE_INCOMPLETE']);
 assert.equal(row.payload.eligible,false);
 assert.equal(row.payload.paperEligible,false);
 assert.equal(row.payload.executionAuthorized,false);
});

test('daily retry is idempotent and bounded to three attempts with an hourly cooldown',()=>{
 const now=Date.parse('2026-12-08T08:00:00Z');
 assert.equal(shouldRetryMkdScan(null,{now}),true);
 assert.equal(shouldRetryMkdScan({status:'SUCCESS',attempt_count:1,started_at:'2026-12-08T06:00:00Z'},{now}),false);
 assert.equal(shouldRetryMkdScan({status:'FAILED',attempt_count:1,started_at:'2026-12-08T07:30:00Z'},{now}),false);
 assert.equal(shouldRetryMkdScan({status:'FAILED',attempt_count:1,started_at:'2026-12-08T06:30:00Z'},{now}),true);
 assert.equal(shouldRetryMkdScan({status:'FAILED',attempt_count:3,started_at:'2026-12-08T06:00:00Z'},{now}),false);
 assert.equal(shouldRetryMkdScan({status:'FAILED',attempt_count:1,started_at:'invalid'},{now}),false);
});

test('invalid source, mode, currency and duplicate symbols fail closed',()=>{
 assert.throws(()=>normalizeMkdScan({...scan,source:'LOCAL_FALLBACK'}),/MKD_SCAN_CONTRACT_INVALID/);
 assert.throws(()=>normalizeMkdScan({...scan,mode:'PAPER'}),/MKD_SCAN_CONTRACT_INVALID/);
 assert.throws(()=>normalizeMkdScan({...scan,results:[{symbol:'X',currency:'GBP'}]}),/MKD_SCAN_INSTRUMENT_INVALID/);
 assert.throws(()=>normalizeMkdScan({...scan,results:[scan.results[0],scan.results[0]]}),/MKD_SCAN_DUPLICATE_SYMBOL/);
});
