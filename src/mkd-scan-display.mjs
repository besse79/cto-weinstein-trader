import {hasMkdScanFreshnessEvidence} from './mkd-scan-persistence.mjs';

/** Browser reads the last attempt only. Never fall through to a network
 * scan, an older success or the local price database after a failed run.
 */
export async function readMkdScanDisplay(db,currency=''){
 const {rows}=await db.query(`
  WITH latest AS (
   SELECT id,business_day,status,finished_at,expected_count,scanned_count,details
   FROM mkd_scanner_runs ORDER BY business_day DESC LIMIT 1
  )
  SELECT business_day::text AS day,status,finished_at,expected_count,scanned_count,details,
   (SELECT json_agg(payload ORDER BY symbol) FROM mkd_scanner_results WHERE run_id=latest.id) AS results
  FROM latest`);
 const scan=rows[0];
 const base={source:'MKD_VERSIONED_READ_ONLY',mode:'RESEARCH_ONLY',persisted:true,
  paperEligible:false,executionAuthorized:false,businessDay:scan?.day??null,
  finishedAt:scan?.finished_at??null};
 const unavailable=reason=>({...base,unavailable:reason,results:[]});
 if(!scan)return unavailable('NO_SCAN');
 if(scan.status!=='SUCCESS')return unavailable(scan.status);
 if(!hasMkdScanFreshnessEvidence(scan)||!scan.finished_at||!Array.isArray(scan.results)||
    !scan.expected_count||scan.scanned_count!==scan.expected_count||
    scan.results.length!==scan.expected_count)return unavailable('INCOMPLETE_SCAN');
 if(scan.results.some(x=>!x?.symbol||!['EUR','USD'].includes(x.currency)||
    x.eligible!==false||x.paperEligible!==false||x.executionAuthorized!==false))
  return unavailable('INVALID_RESEARCH_FLAGS');
 const results=scan.results.filter(x=>!currency||x.currency===currency).sort((a,b)=>
  (a.stageRank??99)-(b.stageRank??99)||(b.setupScore??0)-(a.setupScore??0)||a.symbol.localeCompare(b.symbol));
 const benchmarks={};
 for(const symbol of ['EXSA.DE','SPY']){
  const row=results.find(x=>x.symbol===symbol);
  if(row)benchmarks[row.currency]={symbol,latest:row.last?.day??null,
   qualityStatus:row.qualityStatus,barCount:row.coverage?.barCount??0};
 }
 return {...base,results,benchmarks,counts:{total:results.length,eligible:0,excluded:results.length},
  checkedInstruments:scan.details.sessionValidation.checkedInstruments};
}
