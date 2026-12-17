import {testDispatch} from './mkd-paper-dispatch-postgres.mjs';
import assert from 'node:assert/strict';
import pg from 'pg';
import {acquireMkdScanLease,persistMkdScan,recordMkdScanFailure,releaseMkdScanLease} from '../src/mkd-scan-persistence.mjs';

const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:4});
const day='2099-12-31';
const retryDay='2099-12-30';
const legacyDay='2099-12-29';
const legacyFailureDay='2099-12-28';
const sessionValidation={checkedInstruments:1,sessionByMic:{XNAS:'2099-12-30'}};
const scan={source:'MKD_VERSIONED_READ_ONLY',mode:'RESEARCH_ONLY',executionAuthorized:false,paperEligible:false,
 counts:{total:2,eligible:0},results:[
  {symbol:'SPY',currency:'USD',source:'MKD',qualityStatus:'staged_unverified',
   reasons:['PAPER_PROVENANCE_INCOMPLETE'],eligible:false,paperEligible:false,executionAuthorized:false},
  {symbol:'EXSA.DE',currency:'EUR',source:'MKD',qualityStatus:'unavailable',
   reasons:['MIC_MAPPING_UNAVAILABLE'],eligible:false,paperEligible:false,executionAuthorized:false}
 ]};
try{
 await testDispatch(pool,scan,sessionValidation);
 await pool.query('DELETE FROM mkd_scanner_runs WHERE business_day=$1',[day]);
 await pool.query('DELETE FROM mkd_scanner_runs WHERE business_day=$1',[retryDay]);
 await pool.query('DELETE FROM mkd_scanner_runs WHERE business_day=$1',[legacyDay]);
 await pool.query('DELETE FROM mkd_scanner_runs WHERE business_day=$1',[legacyFailureDay]);
 const first=await pool.connect(),second=await pool.connect();
 try{
  const leases=await Promise.all([acquireMkdScanLease(first),acquireMkdScanLease(second)]);
  assert.equal(leases.filter(Boolean).length,1,'one process at most owns the scan lease');
  if(leases[0])await releaseMkdScanLease(first);else await releaseMkdScanLease(second);
 }finally{first.release();second.release();}
 const client=await pool.connect();
 try{
  const before=await client.query('SELECT count(*)::int AS n FROM mkd_scanner_results');
  const firstRun=await persistMkdScan(client,{businessDay:day,scan,expectedCount:2,sessionValidation});
  assert.equal(firstRun.status,'SUCCESS');assert.equal(firstRun.rows,2);
  const afterFirst=await client.query('SELECT count(*)::int AS n FROM mkd_scanner_results');
  assert.equal(afterFirst.rows[0].n-before.rows[0].n,2);
  const secondRun=await persistMkdScan(client,{businessDay:day,scan,expectedCount:2});
  assert.equal(secondRun.status,'SKIPPED_ALREADY_COMPLETE');
  const afterSecond=await client.query('SELECT count(*)::int AS n FROM mkd_scanner_results');
  assert.equal(afterSecond.rows[0].n,afterFirst.rows[0].n,'identical repeat creates zero duplicate rows');
  const flags=await client.query(`SELECT bool_and(NOT eligible AND NOT paper_eligible AND NOT execution_authorized) AS safe,
    count(*) FILTER(WHERE exclusion_reason IN ('PAPER_PROVENANCE_INCOMPLETE','MIC_MAPPING_UNAVAILABLE'))::int AS blocked
    FROM mkd_scanner_results WHERE run_id=$1`,[firstRun.runId]);
  assert.equal(flags.rows[0].safe,true);assert.equal(flags.rows[0].blocked,2);
  const details=await client.query('SELECT details->\'sessionValidation\' AS value FROM mkd_scanner_runs WHERE id=$1',[firstRun.runId]);
  assert.deepEqual(details.rows[0].value,sessionValidation,'calendar freshness evidence is stored with the daily scan');

  const legacy=await persistMkdScan(client,{businessDay:legacyDay,scan,expectedCount:2});
  assert.equal(legacy.status,'SUCCESS');
  const beforeLegacyRefresh=await client.query('SELECT count(*)::int AS n FROM mkd_scanner_results WHERE run_id=$1',[legacy.runId]);
  const refreshed=await persistMkdScan(client,{businessDay:legacyDay,scan,expectedCount:2,sessionValidation});
  assert.equal(refreshed.status,'SUCCESS','validated scan replaces a legacy success without session evidence');
  assert.equal(refreshed.runId,legacy.runId);
  const afterLegacyRefresh=await client.query('SELECT count(*)::int AS n FROM mkd_scanner_results WHERE run_id=$1',[legacy.runId]);
  assert.equal(afterLegacyRefresh.rows[0].n,beforeLegacyRefresh.rows[0].n,'refresh replaces rather than duplicates per-symbol rows');
  const legacyState=await client.query('SELECT status,attempt_count,details->\'sessionValidation\' AS freshness FROM mkd_scanner_runs WHERE id=$1',[legacy.runId]);
  assert.equal(legacyState.rows[0].status,'SUCCESS');assert.equal(legacyState.rows[0].attempt_count,2);
  assert.deepEqual(legacyState.rows[0].freshness,sessionValidation);
  const refreshedRepeat=await persistMkdScan(client,{businessDay:legacyDay,scan,expectedCount:2,sessionValidation});
  assert.equal(refreshedRepeat.status,'SKIPPED_ALREADY_COMPLETE');

  const legacyFailure=await persistMkdScan(client,{businessDay:legacyFailureDay,scan,expectedCount:2});
  assert.equal(legacyFailure.status,'SUCCESS');
  const failedRefresh=await recordMkdScanFailure(client,{businessDay:legacyFailureDay,error:'MKD_SCAN_SESSION_STALE:XNAS'});
  assert.equal(failedRefresh.status,'FAILED_REFRESH');
  const failureState=await client.query('SELECT status,attempt_count,error FROM mkd_scanner_runs WHERE business_day=$1',[legacyFailureDay]);
  assert.equal(failureState.rows[0].status,'FAILED');assert.equal(failureState.rows[0].attempt_count,2);
  assert.match(failureState.rows[0].error,/MKD_SCAN_SESSION_STALE/);
  const preserved=await client.query('SELECT count(*)::int AS n FROM mkd_scanner_results WHERE run_id=$1',[legacyFailure.runId]);
  assert.equal(preserved.rows[0].n,2,'failed refresh keeps the previous evidence but no longer labels it current success');

  const failure=await recordMkdScanFailure(client,{businessDay:retryDay,error:'MKD_HTTP_503'});
  assert.equal(failure.status,'FAILED');
  const recovered=await persistMkdScan(client,{businessDay:retryDay,scan,expectedCount:2});
  assert.equal(recovered.status,'SUCCESS');
  const retryState=await client.query(`SELECT status,attempt_count,expected_count,scanned_count FROM mkd_scanner_runs WHERE business_day=$1`,[retryDay]);
  assert.deepEqual(retryState.rows[0],{status:'SUCCESS',attempt_count:2,expected_count:2,scanned_count:2});
 }finally{client.release();}
 await pool.query('DELETE FROM mkd_scanner_runs WHERE business_day=$1',[day]);
 await pool.query('DELETE FROM mkd_scanner_runs WHERE business_day=$1',[retryDay]);
 await pool.query('DELETE FROM mkd_scanner_runs WHERE business_day=$1',[legacyDay]);
 await pool.query('DELETE FROM mkd_scanner_runs WHERE business_day=$1',[legacyFailureDay]);
 process.stdout.write('MKD scan PostgreSQL idempotence/concurrency/read-only eligibility checks: PASS\n');
}finally{await pool.end();}
