const ADVISORY_SCAN_LOCK=147013;
const ADVISORY_SCAN_LEASE=147014;

export function isMkdScanWindow(clock){
 // MKD's daily EOD cycle starts at 14:00 Europe/Paris and can take over
 // forty minutes. Scanning at 06:00 freezes yesterday's previous snapshot.
 return !!clock&&clock.weekday!=='Sat'&&clock.weekday!=='Sun'&&clock.minute>=900;
}

/** Fail closed when any mapped instrument is behind its latest exchange session. */
export function validateMkdScanFreshness(scan,calendars){
 if(!scan||!Array.isArray(scan.results)||!calendars||typeof calendars!=='object')
  throw new Error('MKD_SCAN_CALENDAR_INPUT_INVALID');
 const checked=[];
 for(const row of scan.results){
  if(row?.identityValid!==true||typeof row.mic!=='string'||!row.last?.day)continue;
  const calendar=calendars[row.mic];
  if(!Array.isArray(calendar)||!calendar.length)
   throw new Error(`MKD_SCAN_CALENDAR_UNAVAILABLE:${row.mic}`);
  const expected=calendar.at(-1);
  if(typeof expected!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(expected))
   throw new Error(`MKD_SCAN_CALENDAR_INVALID:${row.mic}`);
  if(row.last.day!==expected)
   throw new Error(`MKD_SCAN_SESSION_STALE:${row.mic}:${row.last.day}:${expected}`);
  checked.push({mic:row.mic,session:expected});
 }
 if(!checked.length)throw new Error('MKD_SCAN_NO_MAPPED_SESSION_DATA');
 const byMarket={};
 for(const item of checked)byMarket[item.mic]=item.session;
 return {checkedInstruments:checked.length,sessionByMic:byMarket};
}

/** A successful record created before per-MIC session validation is not a
 * complete daily scan for the current scheduler contract. */
export function hasMkdScanFreshnessEvidence(value){
 const evidence=value?.sessionValidation??value?.details?.sessionValidation;
 const sessions=evidence?.sessionByMic;
 if(!Number.isInteger(evidence?.checkedInstruments)||evidence.checkedInstruments<1||
    !sessions||typeof sessions!=='object'||Array.isArray(sessions))return false;
 const entries=Object.entries(sessions);
 const validDay=day=>typeof day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&
  Number.isFinite(Date.parse(day+'T12:00:00Z'))&&new Date(day+'T12:00:00Z').toISOString().slice(0,10)===day;
 return entries.length>0&&entries.length<=evidence.checkedInstruments&&entries.every(([mic,day])=>
  /^[A-Z0-9]{4}$/.test(mic)&&validDay(day));
}

export function shouldRetryMkdScan(run,{now=Date.now(),maxAttempts=3,cooldownMs=60*60*1000}={}){
 if(!run)return true;
 if(run.status==='SUCCESS')return !hasMkdScanFreshnessEvidence(run);
 if(Number(run.attempt_count)>=maxAttempts)return false;
 const startedAt=Date.parse(run.started_at);
 return Number.isFinite(startedAt)&&now-startedAt>=cooldownMs;
}

/** A completed research scan does not prove that the separate daily PAPER cycle ran. */
export function shouldRunMkdScanWorkflow({scanRetryRequired,paperEnabled,priorScan,paperCycle,
 now=Date.now(),retryCooldownMs=60*60*1000}={}){
 if(scanRetryRequired===true)return true;
 if(paperEnabled!==true||priorScan?.status!=='SUCCESS'||!hasMkdScanFreshnessEvidence(priorScan))return false;
 if(!paperCycle)return true;
 if(paperCycle.status==='SUCCESS')return false;
 if(!['BLOCKED','FAILED','RUNNING'].includes(paperCycle.status))return true;
 const startedAt=Date.parse(paperCycle.started_at);
 return Number.isFinite(startedAt)&&now-startedAt>=retryCooldownMs;
}

export async function acquireMkdScanLease(client){
 const result=await client.query('SELECT pg_try_advisory_lock($1) AS ok',[ADVISORY_SCAN_LEASE]);
 return result.rows[0]?.ok===true;
}

export async function releaseMkdScanLease(client){
 await client.query('SELECT pg_advisory_unlock($1)',[ADVISORY_SCAN_LEASE]);
}

/** Validate a GET /api/scanner snapshot without changing any eligibility. */
export function normalizeMkdScan(scan){
 if(!scan||scan.source!=='MKD_VERSIONED_READ_ONLY'||scan.mode!=='RESEARCH_ONLY'||
    scan.executionAuthorized!==false||scan.paperEligible!==false||!Array.isArray(scan.results))
  throw new Error('MKD_SCAN_CONTRACT_INVALID');
 const seen=new Set();
 return scan.results.map(row=>{
  if(!row||typeof row.symbol!=='string'||!row.symbol||!['EUR','USD'].includes(row.currency))
   throw new Error('MKD_SCAN_INSTRUMENT_INVALID');
  if(seen.has(row.symbol))throw new Error('MKD_SCAN_DUPLICATE_SYMBOL');
  seen.add(row.symbol);
  const reasons=Array.isArray(row.reasons)?row.reasons.filter(x=>typeof x==='string'):
   typeof row.exclusionReason==='string'?[row.exclusionReason]:[];
  if(!reasons.length)reasons.push('SCAN_RESULT_UNQUALIFIED');
  return {
   symbol:row.symbol,currency:row.currency,
   instrumentId:row.instrumentId??null,mic:row.mic??null,
   source:row.source??null,provider:row.provider??null,
   qualityStatus:row.qualityStatus??null,
   sessionDay:row.last?.day??row.provenance?.observedAt?.slice?.(0,10)??null,
   exclusionReason:row.exclusionReason??reasons[0],reasons,
   payload:{...row,eligible:false,paperEligible:false,executionAuthorized:false}
  };
 });
}

/** Persist one daily scan atomically. Repeated identical runs cannot duplicate result rows. */
export async function persistMkdScan(client,{businessDay,scan,expectedCount,sessionValidation=null}){
 const rows=normalizeMkdScan(scan);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(businessDay)||!Number.isInteger(expectedCount)||expectedCount<1)
  throw new Error('MKD_SCAN_SCHEDULE_INPUT_INVALID');
 await client.query('BEGIN');
 try{
  const lock=await client.query('SELECT pg_try_advisory_xact_lock($1) AS ok',[ADVISORY_SCAN_LOCK]);
  if(!lock.rows[0]?.ok){await client.query('ROLLBACK');return {status:'SKIPPED_LOCKED',rows:0};}
  const previous=await client.query('SELECT id,status,details FROM mkd_scanner_runs WHERE business_day=$1 FOR UPDATE',[businessDay]);
  if(previous.rows[0]?.status==='SUCCESS'&&
     (hasMkdScanFreshnessEvidence(previous.rows[0].details)||!hasMkdScanFreshnessEvidence({sessionValidation}))) {
   await client.query('ROLLBACK');return {status:'SKIPPED_ALREADY_COMPLETE',rows:0};
  }
  let runId;
  if(previous.rows[0]){
   runId=previous.rows[0].id;
   await client.query(`UPDATE mkd_scanner_runs SET status='RUNNING',started_at=now(),finished_at=NULL,
    attempt_count=attempt_count+1,error=NULL WHERE id=$1`,[runId]);
   await client.query('DELETE FROM mkd_scanner_results WHERE run_id=$1',[runId]);
  }else{
   const created=await client.query(`INSERT INTO mkd_scanner_runs
    (business_day,status,expected_count,attempt_count,source,mode)
    VALUES($1,'RUNNING',$2,1,'MKD_VERSIONED_READ_ONLY','RESEARCH_ONLY') RETURNING id`,[businessDay,expectedCount]);
   runId=created.rows[0].id;
  }
  for(const row of rows){
   await client.query(`INSERT INTO mkd_scanner_results
    (run_id,symbol,currency,instrument_id,mic,source,provider,quality_status,session_day,
     exclusion_reason,reasons,payload,eligible,paper_eligible,execution_authorized)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,false,false,false)
    ON CONFLICT(run_id,symbol) DO UPDATE SET currency=EXCLUDED.currency,
     instrument_id=EXCLUDED.instrument_id,mic=EXCLUDED.mic,source=EXCLUDED.source,
     provider=EXCLUDED.provider,quality_status=EXCLUDED.quality_status,session_day=EXCLUDED.session_day,
     exclusion_reason=EXCLUDED.exclusion_reason,reasons=EXCLUDED.reasons,payload=EXCLUDED.payload,
     eligible=false,paper_eligible=false,execution_authorized=false`,
    [runId,row.symbol,row.currency,row.instrumentId,row.mic,row.source,row.provider,
     row.qualityStatus,row.sessionDay,row.exclusionReason,JSON.stringify(row.reasons),JSON.stringify(row.payload)]);
  }
  const status=rows.length===expectedCount?'SUCCESS':rows.length?'PARTIAL':'FAILED';
  const reasonCounts={};for(const row of rows)for(const reason of row.reasons)reasonCounts[reason]=(reasonCounts[reason]??0)+1;
  await client.query(`UPDATE mkd_scanner_runs SET finished_at=now(),status=$2,scanned_count=$3,
   eligible_count=0,details=$4::jsonb WHERE id=$1`,
   [runId,status,rows.length,JSON.stringify({resultCount:rows.length,reasonCounts,source:scan.source,mode:scan.mode,sessionValidation})]);
  await client.query('COMMIT');
  return {status,rows:rows.length,expected:expectedCount,runId};
 }catch(error){
  await client.query('ROLLBACK').catch(()=>{});throw error;
 }
}

export async function recordMkdScanFailure(client,{businessDay,error}){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(businessDay))throw new Error('MKD_SCAN_SCHEDULE_INPUT_INVALID');
 await client.query('BEGIN');
 try{
  const lock=await client.query('SELECT pg_try_advisory_xact_lock($1) AS ok',[ADVISORY_SCAN_LOCK]);
  if(!lock.rows[0]?.ok){await client.query('ROLLBACK');return {status:'SKIPPED_LOCKED'};}
  const previous=await client.query('SELECT status,details FROM mkd_scanner_runs WHERE business_day=$1 FOR UPDATE',[businessDay]);
  if(previous.rows[0]?.status==='SUCCESS'&&hasMkdScanFreshnessEvidence(previous.rows[0].details)){
   await client.query('ROLLBACK');return {status:'SKIPPED_ALREADY_COMPLETE'};
  }
  if(previous.rows[0]?.status==='SUCCESS'){
   // Preserve the old result rows for diagnosis, but stop presenting an
   // unvalidated legacy success as the result of the current daily contract.
   await client.query(`UPDATE mkd_scanner_runs SET status='FAILED',started_at=now(),finished_at=now(),
    attempt_count=attempt_count+1,error=$2,
    details=jsonb_set(details,'{refreshFailure}',to_jsonb($2::text),true) WHERE business_day=$1`,
    [businessDay,String(error).slice(0,1000)]);
   await client.query('COMMIT');return {status:'FAILED_REFRESH',legacyResultsPreserved:true};
  }
  if(previous.rows[0]){
   await client.query('DELETE FROM mkd_scanner_results WHERE run_id=(SELECT id FROM mkd_scanner_runs WHERE business_day=$1)',[businessDay]);
   await client.query(`UPDATE mkd_scanner_runs SET scanned_count=0,eligible_count=0,details='{}'::jsonb WHERE business_day=$1`,[businessDay]);
  }
  await client.query(`INSERT INTO mkd_scanner_runs
   (business_day,status,expected_count,scanned_count,eligible_count,attempt_count,source,mode,error,finished_at)
   VALUES($1,'FAILED',0,0,0,1,'MKD_VERSIONED_READ_ONLY','RESEARCH_ONLY',$2,now())
   ON CONFLICT(business_day) DO UPDATE SET status='FAILED',started_at=now(),finished_at=now(),
    attempt_count=mkd_scanner_runs.attempt_count+1,error=EXCLUDED.error`,
   [businessDay,String(error).slice(0,1000)]);
  await client.query('COMMIT');return {status:'FAILED'};
 }catch(cause){await client.query('ROLLBACK').catch(()=>{});throw cause;}
}
