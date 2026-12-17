import {computeCandidates} from '../../../lib/paper-candidates';
import {pool} from '../../../lib/db';
import {buildMkdPaperDisplay} from '../../../src/mkd-paper-display.mjs';
export const dynamic='force-dynamic';

export async function GET(){
 try{
  if(process.env.WEINSTEIN_MKD_PAPER_ENABLED==='true'){
   const tables=(await pool.query(`SELECT to_regclass('mkd_paper_cycle_runs') AS runs,
    to_regclass('mkd_paper_valuation_runs') AS valuations`)).rows[0];
   if(!tables?.runs)throw Error('MKD_PAPER_CYCLE_TABLE_UNAVAILABLE');
   const run=(await pool.query(`SELECT r.business_day::text AS business_day,r.status,r.order_count,r.details,
     v.cash_eur::float8 AS cash_eur,v.equity_eur::float8 AS equity_eur
     FROM mkd_paper_cycle_runs r LEFT JOIN mkd_paper_valuation_runs v USING(business_day)
     ORDER BY r.business_day DESC LIMIT 1`)).rows[0]??null;
   const report=buildMkdPaperDisplay(run,{
    enabled:process.env.WEINSTEIN_MKD_PAPER_ENABLED==='true',
    paperOnly:process.env.WEINSTEIN_PAPER_ONLY_MODE==='true',
    brokerEnabled:process.env.BROKER_ENABLED==='true',
    liveExecutionAuthorized:process.env.LIVE_EXECUTION_AUTHORIZED==='true'
   });
   return Response.json(report,{headers:{'Cache-Control':'no-store'}});
  }
  const result=await computeCandidates();
  return Response.json(result,{headers:{'Cache-Control':'no-store'}});
 }catch(e){
  return Response.json({error:'Paper candidate screening unavailable',detail:String(e)},{status:503});
 }
}
