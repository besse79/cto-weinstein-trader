import test from 'node:test';
import assert from 'node:assert/strict';
import {hasMkdScanFreshnessEvidence,isMkdScanWindow,normalizeMkdScan,shouldRetryMkdScan,shouldRunMkdScanWorkflow,validateMkdScanFreshness} from '../src/mkd-scan-persistence.mjs';

const scan={source:'MKD_VERSIONED_READ_ONLY',mode:'RESEARCH_ONLY',executionAuthorized:false,
 paperEligible:false,results:[{symbol:'SPY',currency:'USD',source:'MKD',qualityStatus:'staged_unverified',
 reasons:['PAPER_PROVENANCE_INCOMPLETE'],providerAvailable:false,eligible:false,paperEligible:false,
 executionAuthorized:false}]};
const sessionValidation={checkedInstruments:1,sessionByMic:{XNAS:'2026-12-09'}};

test('daily MKD scan waits until after the scheduled EOD cycle on Paris weekdays',()=>{
 assert.equal(isMkdScanWindow({weekday:'Mon',minute:899}),false);
 assert.equal(isMkdScanWindow({weekday:'Mon',minute:900}),true);
 assert.equal(isMkdScanWindow({weekday:'Fri',minute:1300}),true);
 assert.equal(isMkdScanWindow({weekday:'Sat',minute:500}),false);
 assert.equal(isMkdScanWindow({weekday:'Sun',minute:500}),false);
});

test('scan freshness is checked per MIC against its last calendar session',()=>{
 const input={results:[
  {identityValid:true,mic:'XETR',last:{day:'2026-12-09'}},
  {identityValid:true,mic:'XNAS',last:{day:'2026-12-09'}},
  {identityValid:false,mic:null,last:null}
 ]};
 assert.deepEqual(validateMkdScanFreshness(input,{
  XETR:['2026-12-08','2026-12-09'],XNAS:['2026-12-08','2026-12-09']
 }),{checkedInstruments:2,sessionByMic:{XETR:'2026-12-09',XNAS:'2026-12-09'}});
});

test('prior-session MKD snapshots cannot be persisted as a current daily scan',()=>{
 const input={results:[{identityValid:true,mic:'XETR',last:{day:'2026-12-08'}}]};
 assert.throws(()=>validateMkdScanFreshness(input,{XETR:['2026-12-08','2026-12-09']}),
  /MKD_SCAN_SESSION_STALE:XETR:2026-12-08:2026-12-09/);
});

test('mapped instruments fail closed when their MIC calendar is missing',()=>{
 const input={results:[{identityValid:true,mic:'XETR',last:{day:'2026-12-09'}}]};
 assert.throws(()=>validateMkdScanFreshness(input,{}),/MKD_SCAN_CALENDAR_UNAVAILABLE:XETR/);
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
 assert.equal(shouldRetryMkdScan({status:'SUCCESS',attempt_count:1,started_at:'2026-12-08T06:00:00Z',details:{sessionValidation}},{now}),false);
 assert.equal(shouldRetryMkdScan({status:'SUCCESS',attempt_count:1,started_at:'2026-12-08T06:00:00Z',details:{}},{now}),true,
  'a success from before the MIC-session freshness gate must be refreshed');
 assert.equal(shouldRetryMkdScan({status:'FAILED',attempt_count:1,started_at:'2026-12-08T07:30:00Z'},{now}),false);
 assert.equal(shouldRetryMkdScan({status:'FAILED',attempt_count:1,started_at:'2026-12-08T06:30:00Z'},{now}),true);
 assert.equal(shouldRetryMkdScan({status:'FAILED',attempt_count:3,started_at:'2026-12-08T06:00:00Z'},{now}),false);
 assert.equal(shouldRetryMkdScan({status:'FAILED',attempt_count:1,started_at:'invalid'},{now}),false);
});

test('only complete per-MIC session validation qualifies a prior success as idempotently complete',()=>{
 assert.equal(hasMkdScanFreshnessEvidence({sessionValidation}),true);
 assert.equal(hasMkdScanFreshnessEvidence({sessionValidation:{checkedInstruments:1,sessionByMic:{}}}),false);
 assert.equal(hasMkdScanFreshnessEvidence({sessionValidation:{checkedInstruments:1,sessionByMic:{XETR:'not-a-day'}}}),false);
 assert.equal(hasMkdScanFreshnessEvidence({sessionValidation:{checkedInstruments:1,sessionByMic:{XETR:'2026-02-30'}}}),false);
 assert.equal(hasMkdScanFreshnessEvidence({sessionValidation:{checkedInstruments:0,sessionByMic:{XETR:'2026-12-09'}}}),false);
 assert.equal(hasMkdScanFreshnessEvidence({sessionValidation:{checkedInstruments:1,sessionByMic:{XETR:'2026-12-09',XNAS:'2026-12-09'}}}),false);
});

test('a successful daily research scan does not suppress its missing PAPER cycle',()=>{
 const now=Date.parse('2026-12-11T19:00:00Z');
 const priorScan={status:'SUCCESS',details:{sessionValidation}};
 assert.equal(shouldRunMkdScanWorkflow({scanRetryRequired:false,paperEnabled:true,priorScan,paperCycle:null,now}),true);
 assert.equal(shouldRunMkdScanWorkflow({scanRetryRequired:false,paperEnabled:true,priorScan,
  paperCycle:{status:'SUCCESS',started_at:'2026-12-11T18:00:00Z'},now}),false,
 'a completed PAPER cycle remains idempotent');
 assert.equal(shouldRunMkdScanWorkflow({scanRetryRequired:false,paperEnabled:true,priorScan,
  paperCycle:{status:'BLOCKED',started_at:'2026-12-11T18:30:00Z'},now}),false,
 'a blocked cycle is not retried every scheduler minute');
 assert.equal(shouldRunMkdScanWorkflow({scanRetryRequired:false,paperEnabled:true,priorScan,
  paperCycle:{status:'BLOCKED',started_at:'2026-12-11T17:00:00Z'},now}),true,
 'a blocked cycle can be retried after the cooldown');
 assert.equal(shouldRunMkdScanWorkflow({scanRetryRequired:false,paperEnabled:false,priorScan,paperCycle:null,now}),false);
 assert.equal(shouldRunMkdScanWorkflow({scanRetryRequired:true,paperEnabled:false,priorScan:null,paperCycle:null,now}),true,
 'scan recovery remains independent of PAPER enablement');
});

test('invalid source, mode, currency and duplicate symbols fail closed',()=>{
 assert.throws(()=>normalizeMkdScan({...scan,source:'LOCAL_FALLBACK'}),/MKD_SCAN_CONTRACT_INVALID/);
 assert.throws(()=>normalizeMkdScan({...scan,mode:'PAPER'}),/MKD_SCAN_CONTRACT_INVALID/);
 assert.throws(()=>normalizeMkdScan({...scan,results:[{symbol:'X',currency:'GBP'}]}),/MKD_SCAN_INSTRUMENT_INVALID/);
 assert.throws(()=>normalizeMkdScan({...scan,results:[scan.results[0],scan.results[0]]}),/MKD_SCAN_DUPLICATE_SYMBOL/);
});
