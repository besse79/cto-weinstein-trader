import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {claimMissingPaperCycle} from '../src/mkd-paper-dispatch.mjs';
import {persistMkdScan} from '../src/mkd-scan-persistence.mjs';

// The current date is necessary for the production day guard. All data goes
// to an isolated test schema with no fallback to existing ledger tables.
export async function testDispatch(pool,scan,sessionValidation){
 const name='w_dispatch_'+process.pid;
 const left=await pool.connect(),right=await pool.connect();
 try{
  await left.query('CREATE SCHEMA '+name);
  for(const client of [left,right])await client.query('SET search_path TO '+name);
  await left.query(await readFile(new URL('../sql/migrations/005_mkd_scanner_runs.sql',import.meta.url),'utf8'));
  await left.query('CREATE TABLE mkd_paper_cycle_runs (business_day date PRIMARY KEY, status text)');
  const day=(await left.query("SELECT (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date::text AS day")).rows[0].day;
  const read=async()=> (await left.query('SELECT * FROM mkd_scanner_runs')).rows[0];
  const expire=async()=>left.query(`UPDATE mkd_scanner_runs SET details=jsonb_set(details,
   '{paperDispatch,startedAt}',to_jsonb(clock_timestamp()-interval '61 minutes'))`);
  await persistMkdScan(left,{businessDay:day,scan,sessionValidation,expectedCount:2,schedulePaper:true});
  assert.equal((await read()).details.paperDispatch.attempt,1);
  assert.equal(await claimMissingPaperCycle(left,day,await read()),false);
  await expire();
  const prior=await read();
  const claims=await Promise.all([left,right].map(client=>claimMissingPaperCycle(client,day,prior)));
  assert.equal(claims.filter(Boolean).length,1);
  await expire();
  for(const status of ['SUCCESS','BLOCKED','RUNNING','FAILED']){
   await left.query('INSERT INTO mkd_paper_cycle_runs VALUES ($1,$2) ON CONFLICT (business_day) DO UPDATE SET status=$2',[day,status]);
   assert.equal(await claimMissingPaperCycle(left,day,await read()),false);
  }
  await left.query('DELETE FROM mkd_paper_cycle_runs');
  assert.equal(await claimMissingPaperCycle(left,day,await read()),true);
  await expire();
  assert.equal(await claimMissingPaperCycle(left,day,await read()),false);
  assert.equal((await read()).attempt_count,1);
  assert.equal((await read()).details.paperDispatch.attempt,3);
  assert.equal((await left.query('SELECT * FROM mkd_scanner_results')).rowCount,2);
  console.log('Missing cycle recovery, concurrency, cap and completed cycle protection: PASS');
 }finally{
  await left.query('DROP SCHEMA IF EXISTS '+name+' CASCADE');
  for(const client of [left,right]){await client.query('RESET search_path');client.release()}
 }
}
