import {claimMissingPaperCycle,sameUniverse} from '../src/mkd-paper-dispatch.mjs';
import {paperCalendarPlan} from '../src/mkd-calendar-plan.mjs';
import pg from 'pg';
import {parisClock,selectMarketBatches} from '../src/market-collection-plan.mjs';
import {acquireMkdScanLease,isMkdScanWindow,persistMkdScan,recordMkdScanFailure,releaseMkdScanLease,shouldRetryMkdScan,validateMkdScanFreshness} from '../src/mkd-scan-persistence.mjs';
import {scanMkdUniverse} from '../src/mkd-universe.mjs';
import {executeMkdPaperCycle} from '../src/mkd-paper-cycle.mjs';
import {fetchMkdCalendarSessions} from '../src/mkd-readonly.mjs';

const connectionString=process.env.DATABASE_URL;
const secret=process.env.APP_TOKEN;
const base='http://web:3000';
const maxSymbols=120; // Free-source daily traffic bound. Larger universes rotate.
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
if(!connectionString||!secret)throw Error('Scheduler needs internal database and APP_TOKEN');
const mkdReadOnly=process.env.MKD_READ_ONLY_ENABLED==='true';
const mkdPaperEnabled=process.env.WEINSTEIN_MKD_PAPER_ENABLED==='true';
const paperOnlyMode=process.env.WEINSTEIN_PAPER_ONLY_MODE==='true';
const brokerEnabled=process.env.BROKER_ENABLED==='true'||process.env.LIVE_EXECUTION_AUTHORIZED==='true';

const pool=new pg.Pool({connectionString,max:2,connectionTimeoutMillis:8000});
const minuteTime=(clock,at)=>clock.minute>=Number(at.slice(0,2))*60+Number(at.slice(3,5));
const dayOfWeek=clock=>!['Sat','Sun'].includes(clock.weekday);
const offsetDay=(day,offset)=>new Date(Date.parse(day+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
const fmt=()=>new Date().toISOString();
const safeError=e=>String(e instanceof Error?e.message:e).replace(/apikey=[^&\s]+/gi,'apikey=[REDACTED]').slice(0,600);
const request=async(path,options={})=>{
 const response=await fetch(base+path,{...options,signal:AbortSignal.timeout(path==='/api/scanner'?210000:105000)});
 const body=await response.json().catch(()=>({error:'Invalid API response'}));
 if(!response.ok)throw Error((body.detail||body.error||'API error')+' (HTTP '+response.status+')');
 return body;
};
async function execute(kind,clock){
 const client=await pool.connect();
 let locked=false,runId=null;
 try{
  const lock=await client.query('SELECT pg_try_advisory_lock(147012) AS ok');
  if(!lock.rows[0].ok)return;
  locked=true;
  const recent=await client.query(`SELECT status,started_at FROM market_job_runs
    WHERE business_day=$1 AND job_type=$2 ORDER BY started_at DESC LIMIT 3`,[clock.day,kind]);
  if(recent.rows.some(r=>r.status==='SUCCESS')||recent.rows.length>=3)return;
  if(recent.rows[0]&&Date.now()-Date.parse(recent.rows[0].started_at)<60*60*1000)return;
  const response=await request('/api/universe');
  const rows=response.batches.flatMap(x=>x.instruments);
  const plan=selectMarketBatches(rows,kind,clock.day,{maxSymbols});
  if(!plan.selected)return;
  const created=await client.query(`INSERT INTO market_job_runs
    (job_type,business_day,status,details) VALUES($1,$2,'RUNNING',$3::jsonb)
    RETURNING id`,[kind,clock.day,JSON.stringify({planned:plan.selected,remaining:plan.remaining})]);
  runId=created.rows[0].id;
  let succeeded=0,failed=0,attempted=0;const errors=[];
  const sync=async(symbols,mode)=>request('/api/market/sync',{
   method:'POST',headers:{'Content-Type':'application/json','x-app-token':secret},
   body:JSON.stringify({symbols,mode,scheduled:true})
  });
  let throttled=false;
  for(const group of plan.groups){
   try{
    const result=await sync(group.symbols,group.mode);
    succeeded+=result.results.length;
    attempted+=group.symbols.length;
    process.stdout.write(fmt()+' '+kind+' '+group.mode+' '+group.symbols.join(',')+' OK\n');
   }catch(e){
    const why=safeError(e);
    if(/HTTP 429|HTTP 401|HTTP 403/.test(why)){
     attempted+=group.symbols.length;
     failed+=group.symbols.length;
     errors.push(group.symbols.join(',')+': '+why);
     throttled=true;
    }else if(group.symbols.length>1){
     // One invalid instrument should not block the remaining instruments.
     // Never retry when an explicit provider authentication/rate refusal occurs.
     for(const symbol of group.symbols){
      try{
       const result=await sync([symbol],group.mode);
       succeeded+=result.results.length;
       attempted++;
      }catch(inner){
       attempted++;failed++;
       const reason=safeError(inner);
       errors.push(symbol+': '+reason);
       if(/HTTP 429|HTTP 401|HTTP 403/.test(reason)){
        throttled=true;
        break;
       }
      }
      await pause(1200);
     }
    }else{
     attempted++;failed++;
     errors.push(group.symbols[0]+': '+why);
    }
    if(errors.length)process.stderr.write(fmt()+' '+kind+' '+errors.at(-1)+'\n');
    if(throttled)break;
   }
   await pause(2500);
  }
  const status=failed===0&&attempted===plan.selected?'SUCCESS':succeeded?'PARTIAL':'FAILED';
  await client.query(`UPDATE market_job_runs SET finished_at=now(),status=$2,
     succeeded_symbols=$3,failed_symbols=$4,attempted_symbols=$5,
     message=$6,details=$7::jsonb WHERE id=$1`,
    [runId,status,succeeded,failed,attempted,errors.join(' | ').slice(0,1800)||null,
     JSON.stringify({planned:plan.selected,remaining:plan.remaining,errors})]);
  process.stdout.write(fmt()+' '+kind+': '+status+' ('+succeeded+'/'+plan.selected+')\n');
 }catch(e){
  process.stderr.write(fmt()+' '+kind+' error: '+safeError(e)+'\n');
  if(runId!==null)await client.query(`UPDATE market_job_runs SET finished_at=now(),
    status='FAILED',message=$2 WHERE id=$1`,[runId,safeError(e)]).catch(()=>{});
 }finally{
  if(locked)await client.query('SELECT pg_advisory_unlock(147012)').catch(()=>{});
  client.release();
 }
}
async function waitForService(){
 for(let i=0;i<90;i++){
  try{await request('/api/universe');return}catch{await pause(2000)}
 }
 throw Error('Web service unavailable after startup');
}
async function executeMkdScan(clock){
 const client=await pool.connect();let leased=false;
 try{
  leased=await acquireMkdScanLease(client);
  if(!leased)return;
  const existing=await client.query(`SELECT id,status,attempt_count,started_at,details,scanned_count,expected_count FROM mkd_scanner_runs WHERE business_day=$1`,[clock.day]);
  const prior=existing.rows[0];
  const recover=!shouldRetryMkdScan(prior);
  if(recover&&(!mkdPaperEnabled||!paperOnlyMode||brokerEnabled||!mkdReadOnly||
    !await claimMissingPaperCycle(client,clock.day,prior)))return;
  const universe=mkdPaperEnabled?await request('/api/universe'):null;
  const prepared=mkdPaperEnabled?await paperCalendarPlan({day:clock.day,baseUrl:process.env.MKD_API_URL,
   instruments:universe?.batches?.flatMap(batch=>batch.instruments)}):null;
  if(recover){
   // A previous validated research scan must remain intact. Re-read all
   // PAPER evidence at the new cutoff, with the original instrument set.
   const rows=(await client.query('SELECT symbol,currency FROM mkd_scanner_results WHERE run_id=$1',[prior.id])).rows;
   if(rows.length!==prior.expected_count||!sameUniverse(prepared.instruments,rows))
    throw Error('MKD_PAPER_UNIVERSE_CHANGED');
  }else{
   const scan=await request('/api/scanner'); // GET only; never calls sync, paper-entry or order routes.
   const expectedCount=Number(scan?.counts?.total);
   if(!Number.isInteger(expectedCount)||expectedCount<1||!Array.isArray(scan.results))
    throw Error('MKD_SCAN_RESULT_COUNT_INVALID');
   const mics=[...new Set(scan.results.filter(row=>row?.identityValid===true&&row.mic&&row.last?.day)
    .map(row=>row.mic))].sort();
   const start=offsetDay(clock.day,-14),endExclusive=clock.day;
   const calendars=prepared?.short??Object.fromEntries(await Promise.all(mics.map(async mic=>{
    const calendar=await fetchMkdCalendarSessions({baseUrl:process.env.MKD_API_URL,mic,start,endExclusive});
    return [mic,calendar.days];
   })));
   const sessionValidation=validateMkdScanFreshness(scan,calendars);
   const result=await persistMkdScan(client,{businessDay:clock.day,scan,expectedCount,sessionValidation,schedulePaper:mkdPaperEnabled});
   process.stdout.write(fmt()+' MKD_READ_ONLY_SCAN '+clock.day+' '+result.status+' ('+result.rows+'/'+result.expected+')\n');
   if(result.status!=='SUCCESS')return;
  }
  if(mkdPaperEnabled){
   if(!mkdReadOnly)throw Error('MKD_PAPER_REQUIRES_MKD_READ_ONLY_MODE');
   if(!paperOnlyMode||brokerEnabled)throw Error('MKD_PAPER_REQUIRES_EXPLICIT_PAPER_ONLY_AND_NO_BROKER');
   await pause(4000);
   const {instruments,firstOpenByMic,expectedSessionsByMic,start}=prepared;
   const now=new Date(),asOf=now.toISOString();
   if(parisClock().day!==clock.day)throw Error('MKD_DATE_CHANGED');
   const end=new Date(Date.parse(asOf.slice(0,10)+'T00:00:00Z')-86400000).toISOString().slice(0,10);
   const paperScan=await scanMkdUniverse({instruments,baseUrl:process.env.MKD_API_URL,
    asOf,start,end,now:now.getTime(),dataMode:'paper',includeBars:true,concurrency:4,
    expectedSessionsByMic});
   if(parisClock().day!==clock.day)throw Error('MKD_DATE_CHANGED');
   const paperResult=await executeMkdPaperCycle(client,{businessDay:clock.day,scan:paperScan,firstOpenByMic,
    enabled:mkdPaperEnabled,paperOnly:paperOnlyMode,brokerEnabled,expectedCount:instruments.length});
   process.stdout.write(fmt()+' MKD_PAPER_CYCLE '+clock.day+' '+paperResult.status+
    ' orders='+paperResult.orderCount+' positions='+String(paperResult.positions??0)+
    ' brokerCalls='+paperResult.brokerCalls+'\n');
  }
 }catch(error){
  const why=safeError(error);
  await recordMkdScanFailure(client,{businessDay:clock.day,error:why}).catch(persistError=>
   process.stderr.write(fmt()+' MKD_READ_ONLY_SCAN persistence error: '+safeError(persistError)+'\n'));
  process.stderr.write(fmt()+' MKD_READ_ONLY_SCAN '+clock.day+' FAILED: '+why+'\n');
 }finally{
  if(leased)await releaseMkdScanLease(client).catch(()=>{});
  client.release();
 }
}
let running=false;
async function tick(){
 if(running)return;
 running=true;
 try{
  const clock=parisClock();
  if(mkdReadOnly){
   // Saturday EOD already covers Friday. Only try Monday before the open.
   // Preserve the usual afternoon fallback and the daily success lock.
   const beforeOpen=mkdPaperEnabled&&clock.weekday==='Mon'&&clock.minute>=450&&clock.minute<510;
   if(beforeOpen||isMkdScanWindow(clock))await executeMkdScan(clock);
  }else{
   await execute('BOOTSTRAP',clock);
   if(dayOfWeek(clock)&&minuteTime(clock,'20:45'))await execute('EU_CLOSE',clock);
   if(dayOfWeek(clock)&&minuteTime(clock,'23:45'))await execute('US_CLOSE',clock);
  }
 }catch(e){process.stderr.write(fmt()+' scheduler: '+safeError(e)+'\n')}
 finally{running=false}
}
await waitForService();
process.stdout.write(mkdReadOnly?fmt()+' MKD read-only scanner ready; weekdays from 15:00 Europe/Paris, Monday pre-open when PAPER enabled; market collection disabled\n':fmt()+' paper market collector ready; Europe/Paris 20:45 EUR, 23:45 USD; startup history recovery\n');
if(process.argv.includes('--once')&&mkdReadOnly){await executeMkdScan(parisClock());await pool.end();process.exit(0)}
await tick();
if(process.argv.includes('--once')){
 await pool.end();process.exit(0);
}
setInterval(()=>{void tick()},60000);
process.on('SIGTERM',()=>{void pool.end().finally(()=>process.exit(0))});
