import {hasMkdScanFreshnessEvidence} from './mkd-scan-persistence.mjs';

/** A dispatch is created only by new scheduler scans. Legacy scan rows
 * cannot become an authority to attempt PAPER after an upgrade.
 */
export function recoveryDue(scan,now=Date.now()){
 const dispatch=scan?.details?.paperDispatch;
 return scan?.status==='SUCCESS'&&hasMkdScanFreshnessEvidence(scan)&&
  Number.isInteger(scan.expected_count)&&scan.expected_count>0&&scan.expected_count===scan.scanned_count&&
  Number.isInteger(dispatch?.attempt)&&dispatch.attempt>=1&&dispatch.attempt<3&&
  Number.isFinite(now)&&now-Date.parse(dispatch.startedAt)>=3600000;
}

/** Must be called under the scan lease. Compare and swap the previous attempt
 * so simultaneous callers cannot reserve the next one. No PAPER row is retried,
 * including blocked cycles. The database enforces today's Paris business date.
 */
export async function claimMissingPaperCycle(client,day,scan){
 if(!recoveryDue(scan))return false;
 const update=await client.query(`
 UPDATE mkd_scanner_runs AS s
 SET details=jsonb_set(details,'{paperDispatch}',jsonb_build_object(
   'attempt',$3::int+1,'startedAt',clock_timestamp()))
 WHERE s.business_day=$1 AND s.business_day=(clock_timestamp() AT TIME ZONE 'Europe/Paris')::date
   AND s.status='SUCCESS' AND s.expected_count=s.scanned_count AND s.expected_count>0
   AND s.details->'paperDispatch'=$2::jsonb
   AND (s.details->'paperDispatch'->>'startedAt')::timestamptz<=clock_timestamp()-interval '1 hour'
   AND NOT EXISTS (SELECT 1 FROM mkd_paper_cycle_runs p WHERE p.business_day=s.business_day)
 RETURNING s.id`,[day,JSON.stringify(scan.details.paperDispatch),scan.details.paperDispatch.attempt]);
 return update.rowCount===1;
}

export function sameUniverse(instruments,rows){
 if(!Array.isArray(instruments)||!Array.isArray(rows)||!instruments.length||instruments.length!==rows.length)return false;
 const seen=new Map(rows.map(r=>[r.symbol,r.currency]));
 return instruments.every(i=>i?.symbol&&['EUR','USD'].includes(i.currency)&&
  seen.get(i.symbol)===i.currency&&seen.delete(i.symbol));
}
