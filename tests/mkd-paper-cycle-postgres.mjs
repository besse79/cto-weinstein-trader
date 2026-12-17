import {weeklyOpen} from '../src/weekly-open.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {executeMkdPaperCycle as runCycle} from '../src/mkd-paper-cycle.mjs';
import {scanWeinstein} from '../src/weinstein.mjs';

const connectionString=process.env.WEINSTEIN_TEST_DATABASE_URL;
if(!connectionString||!(process.env.CI==='true'||process.env.WEINSTEIN_ALLOW_ISOLATED_PG_TEST==='1'))
 throw Error('Set WEINSTEIN_TEST_DATABASE_URL and CI=true (or WEINSTEIN_ALLOW_ISOLATED_PG_TEST=1) for isolated PostgreSQL test');
const schema='wz_paper_test_'+process.pid;
const admin=new pg.Client({connectionString});
await admin.connect();
await admin.query(`CREATE SCHEMA ${schema}`);
const pool=new pg.Pool({connectionString,max:4});
async function scopedClient(schemaName=schema){
 const client=await pool.connect();
 await client.query(`SET search_path TO ${schemaName}`);
 return client;
}
// Pin the caller clock only inside this isolated fixture. The engine rejects
// a run whose Paris date differs from its business day.
async function executeMkdPaperCycle(client,options){
 const saved=Date.now;
 Date.now=()=>Date.parse(options.scan.asOf);
 try{return await runCycle(client,options)}finally{Date.now=saved}
}

async function settleFixture(db,options){
 const calendar={XPAR:{day:'2026-11-16',openAt:'2026-11-16T08:00:00Z',signalDay:'2026-11-13'}};
 const staged=options.scan.dataMode==='MKD_STAGED_PAPER';
 const pre=await executeMkdPaperCycle(db,{...options,firstOpenByMic:calendar,
  scan:scan({asOf:'2026-11-16T07:00:00Z',dataMode:options.scan.dataMode,completeStaged:staged,
    bars:staged?stagedHistory().slice(0,-1):[bar('2026-11-13')]})});
 assert.equal(pre.intents[0].status,'PENDING');
 const simulatedDb={query:async(sql,params)=>{
  const result=await db.query(sql,params);
  if(sql.includes("details->'pending'")&&result.rows[0])
   result.rows[0].finished_at=new Date('2026-11-16T07:15:00Z');
  return result;
 }};
 return executeMkdPaperCycle(simulatedDb,{...options,businessDay:'2026-11-17',firstOpenByMic:calendar,
  scan:{...options.scan,asOf:'2026-11-17T15:00:00Z'}});
}
const dayStamp=day=>`${day}T20:00:00.000Z`;
const dayMs=86400000;
function bar(day,{open=100,high=101,low=99,close=100}={}){
 return {day,open,high,low,close,volume:100000,source:'MKD',qualityStatus:'valid',
  provider:'yahoo',revision:1,publishedAt:dayStamp(day),firstAvailableAt:dayStamp(day),
  observedAt:dayStamp(day),provenanceComplete:true,paperEligible:true};
}
function stagedHistory(){
 const fridays=Array.from({length:52},(_,index)=>new Date(
  Date.parse('2026-11-13T00:00:00Z')-(51-index)*7*dayMs).toISOString().slice(0,10));
 return [...fridays,'2026-11-16'].map(day=>({...bar(day),qualityStatus:'staged_unverified',
  provider:'yahoo',revision:1,publishedAt:day+'T20:00:00.000Z',
  firstAvailableAt:day+'T20:01:00.000Z',
  observedAt:new Date(Date.parse(day+'T00:00:00Z')+dayMs+60000).toISOString(),
  paperEligible:false,provenanceComplete:true}));
}
function scan({asOf='2026-11-16T23:00:00.000Z',bars=[bar('2026-11-16')],paperEligible=true,
 dataMode='MKD_CERTIFIED',completeStaged=false,resultOverrides={}}={}){
 const staged=dataMode==='MKD_STAGED_PAPER';
 const normalized=bars.map(x=>staged?{...x,qualityStatus:'staged_unverified',
  provider:completeStaged?'yahoo':null,revision:completeStaged?1:null,
  publishedAt:completeStaged?x.publishedAt:null,firstAvailableAt:completeStaged?x.firstAvailableAt:null,
  observedAt:completeStaged?x.observedAt:null,paperEligible:false,
  provenanceComplete:completeStaged}:x);
 return {source:'MKD_VERSIONED_READ_ONLY',mode:'PAPER_CANDIDATES',dataMode,certified:!staged,
  asOf,paperEligible,executionAuthorized:false,paperWarning:staged?'STAGED_DATA_UNVERIFIED_PAPER_SIMULATION_ONLY':null,
  paperBlockReasons:paperEligible?[]:['PAPER_PROVENANCE_INCOMPLETE'],counts:{total:1},
  benchmarks:{EUR:{symbol:'EXSA.DE',mic:'XETR',instrumentId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
   identityValid:!staged||completeStaged,sessionCoverageComplete:true,dataFresh:true,provenanceComplete:!staged||completeStaged,
   provider:staged?null:'yahoo',qualityStatus:staged?'staged_unverified':'valid',
   latest:bars.at(-1)?.day,expectedLatestSession:bars.at(-1)?.day}},
   results:[{id:'FIX.PA',symbol:'FIX.PA',name:'Frozen test fixture',currency:'EUR',source:'MKD',
   instrumentId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',mic:'XPAR',identityValid:!staged||completeStaged,
   instrumentIdentity:staged&&!completeStaged?null:{instrument_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    provider:'yahoo',symbol:'FIX.PA',mic:'XPAR',currency:'EUR',valid_from:'2020-01-01T00:00:00Z',valid_to:null},
   expectedLatestSession:bars.at(-1)?.day,
   provider:staged&&!completeStaged?null:'yahoo',qualityStatus:staged?'staged_unverified':'valid',dataQualified:!staged,
   dataFresh:true,sessionCoverageComplete:true,paperDataTraceable:!staged||completeStaged,paperEligible:!staged||completeStaged,
   eligible:!staged||completeStaged,signal:'PHASE2_BREAKOUT',asOf:'2026-11-13',last:{day:bars.at(-1)?.day,close:bars.at(-1)?.close},
   supportCandidate:96.5,relativeStrength:6,volumeRatio:2,bars:normalized,
   weeks:completeStaged?scanWeinstein(bars,{asOf:String(asOf).slice(0,10)}).weeks:undefined,
   paperWarning:staged?'STAGED_DATA_UNVERIFIED_PAPER_SIMULATION_ONLY':null,...resultOverrides}]
 };
}
let client=null,noFillClient=null,stagedClient=null;
try{
 client=await scopedClient();
 await client.query(await readFile(new URL('../sql/init.sql',import.meta.url),'utf8'));
 await client.query(await readFile(new URL('../sql/migrations/006_mkd_paper_cycles.sql',import.meta.url),'utf8'));
 await client.query(await readFile(new URL('../sql/migrations/007_mkd_mark_precision.sql',import.meta.url),'utf8'));
 const created=await client.query(`INSERT INTO instruments(symbol,name,currency)
  VALUES('FIX.PA','Frozen test fixture','EUR') RETURNING id`);
 const instrumentId=created.rows[0].id;
 const flags={enabled:true,paperOnly:true,brokerEnabled:false,expectedCount:1};

 // A staged observation with the currently unavailable provider/revision/
 // publication fields is recorded as blocked and creates no ledger entry.
 const blocked=await executeMkdPaperCycle(client,{businessDay:'2026-11-16',
  scan:scan({asOf:'2026-11-16T15:00:00Z',dataMode:'MKD_STAGED_PAPER',paperEligible:false,
   bars:[{...bar('2026-11-16'),qualityStatus:'staged_unverified',provider:null,revision:null,
    publishedAt:null,firstAvailableAt:null,paperEligible:false}]}),...flags});
 assert.equal(blocked.status,'BLOCKED');
 assert.equal(Number((await client.query('SELECT COUNT(*) FROM orders')).rows[0].count),0);
 assert.equal(Number((await client.query("SELECT value FROM settings WHERE key='initial_cash'")).rows[0].value),500);
 await client.query("DELETE FROM mkd_paper_cycle_runs WHERE business_day='2026-11-16'");

 // Frozen, qualified weekly signal -> first post-signal session open BUY + EOD mark.
 const monday=await settleFixture(client,{businessDay:'2026-11-16',
  scan:scan({bars:[bar('2026-11-16',{open:100,high:101,low:99,close:100.00000047})]}),...flags});
 assert.equal(monday.status,'SUCCESS');assert.equal(monday.orderCount,1);
 assert.equal(monday.buys[0].fillDay,'2026-11-16');assert.equal(monday.buys[0].signalDay,'2026-11-13');
 assert.equal(monday.positions,1);assert.ok(Math.abs(monday.cash-(500-.5-monday.buys[0].qty*100.1))<1e-6);
 assert.equal(monday.buys[0].price,100.1);
 assert.ok(Math.abs(monday.equity-(499.5-(100.1-100.00000047)*monday.buys[0].qty))<1e-6);
 assert.equal(monday.intents[0].status,'EXECUTED');
 assert.ok(monday.buys[0].plannedLoss<=5);
 assert.equal(monday.buys[0].recordedBusinessDay,'2026-11-17');
 assert.ok(monday.cash<=500);
 const afterBuy=await client.query(`SELECT side,qty::float8 AS qty,price::float8 AS price,fee::float8 AS fee,mode
  FROM orders WHERE instrument_id=$1 ORDER BY id`,[instrumentId]);
 assert.equal(afterBuy.rows[0].qty,monday.buys[0].qty);assert.equal(!Number.isInteger(afterBuy.rows[0].qty),process.env.TF_PAPER_FRACTIONS==='1');assert.equal(afterBuy.rows.length,1);assert.equal(afterBuy.rows[0].side,'BUY');assert.equal(afterBuy.rows[0].mode,'PAPER');
 assert.equal(Number((await client.query('SELECT COUNT(*) FROM mkd_paper_position_marks')).rows[0].count),1);

 const marked=(await client.query(`SELECT source_close::text,close::text,
  round(quantity*source_close,6)=market_value_eur AS exact FROM mkd_paper_position_marks`)).rows[0];
 assert.deepEqual(marked,{source_close:'100.00000047',close:'100.000000',exact:true});
 await assert.rejects(client.query('UPDATE mkd_paper_position_marks SET market_value_eur=market_value_eur+0.000001'),
   error=>error.code==='23514');
 console.log('PASS decimal mark stored and wrong product rejected');
 // Retry is idempotent; next completed daily candle touches the stop and sells.
 const duplicate=await executeMkdPaperCycle(client,{businessDay:'2026-11-17',
  scan:scan({asOf:'2026-11-17T15:00:00Z',bars:[bar('2026-11-16',{open:100,high:101,low:99,close:100})]}),...flags});
 assert.equal(duplicate.status,'SKIPPED_ALREADY_COMPLETE');
 const tuesday=await executeMkdPaperCycle(client,{businessDay:'2026-11-18',
  scan:scan({asOf:'2026-11-18T15:00:00.000Z',bars:[
   bar('2026-11-16',{open:100,high:101,low:99,close:100}),
   bar('2026-11-17',{open:97,high:98,low:95,close:96})
  ]}),...flags});
 assert.equal(tuesday.status,'SUCCESS');assert.equal(tuesday.orderCount,1);
 assert.equal(tuesday.exits[0].reason,'STOP_TOUCHED');assert.equal(tuesday.positions,0);
 assert.ok(tuesday.cash>=0&&tuesday.cash<=500);
 const orders=await client.query(`SELECT side,qty::float8 AS qty,price::float8 AS price,fee::float8 AS fee,mode
  FROM orders WHERE instrument_id=$1 ORDER BY id`,[instrumentId]);
 assert.equal(orders.rows[0].qty,orders.rows[1].qty);assert.deepEqual(orders.rows.map(x=>x.side),['BUY','SELL']);
 assert.ok(orders.rows.every(x=>x.mode==='PAPER'));
 const cashes=(await client.query('SELECT cash_eur::float8 AS cash FROM mkd_paper_valuation_runs ORDER BY business_day')).rows;
 assert.deepEqual(cashes.map(x=>x.cash),[500,monday.cash,tuesday.cash]);
 assert.ok(cashes.every(x=>x.cash>=0&&x.cash<=500));
 assert.equal(Number((await client.query('SELECT COUNT(*) FROM orders')).rows[0].count),2);
 client.release(); client=null;

 // A staged observation with exact current identity, complete source
 // provenance and complete venue calendar may create only a local PAPER
 // order; the quality warning and uncertified flag must persist.
 const stagedSchema=schema+'_staged';
 await admin.query(`CREATE SCHEMA ${stagedSchema}`);
 stagedClient=await scopedClient(stagedSchema);
 await stagedClient.query(await readFile(new URL('../sql/init.sql',import.meta.url),'utf8'));
 await stagedClient.query(await readFile(new URL('../sql/migrations/006_mkd_paper_cycles.sql',import.meta.url),'utf8'));
 await stagedClient.query(await readFile(new URL('../sql/migrations/007_mkd_mark_precision.sql',import.meta.url),'utf8'));
 await stagedClient.query(`INSERT INTO instruments(symbol,name,currency) VALUES('FIX.PA','Frozen test fixture','EUR')`);
 const stagedBuy=await settleFixture(stagedClient,{businessDay:'2026-11-16',
  scan:scan({asOf:'2026-11-18T23:00:00.000Z',dataMode:'MKD_STAGED_PAPER',paperEligible:true,completeStaged:true,
   bars:stagedHistory()}),...flags});
 assert.equal(stagedBuy.status,'SUCCESS');assert.equal(stagedBuy.orderCount,1);
 assert.equal(stagedBuy.positions,1);assert.equal(stagedBuy.cash,monday.cash);
 assert.equal(stagedBuy.certified,false);
 const stagedOrders=await stagedClient.query(`SELECT side,mode FROM orders ORDER BY id`);
 assert.deepEqual(stagedOrders.rows,[{side:'BUY',mode:'PAPER'}]);
 const stagedEvents=await stagedClient.query(`SELECT quality_status,data_mode,certified,provider,revision FROM mkd_paper_trade_events`);
 assert.deepEqual(stagedEvents.rows,[{quality_status:'staged_unverified',data_mode:'MKD_STAGED_PAPER',
  certified:false,provider:'yahoo',revision:1}]);
 const persistedReport=await stagedClient.query(`SELECT details->'paperCandidates' AS candidates
  FROM mkd_paper_cycle_runs WHERE business_day='2026-11-17'`);
 assert.equal(persistedReport.rows[0].candidates[0].symbol,'FIX.PA');
 assert.equal(persistedReport.rows[0].candidates[0].executionStatus,'BUY_EXECUTED');
 stagedClient.release();stagedClient=null;

 // Isolated fixture only. Two separate business days, no backdated ledger order.
 const pendSchema=schema+'_pending';
 await admin.query(`CREATE SCHEMA ${pendSchema}`);
 const pend=await scopedClient(pendSchema);
 const originalClock=Date.now;
 try{
  await pend.query(await readFile(new URL('../sql/init.sql',import.meta.url),'utf8'));
  await pend.query(await readFile(new URL('../sql/migrations/006_mkd_paper_cycles.sql',import.meta.url),'utf8'));
  await pend.query(await readFile(new URL('../sql/migrations/007_mkd_mark_precision.sql',import.meta.url),'utf8'));
  await pend.query(`INSERT INTO instruments(symbol,name,currency) VALUES('FIX.PA','Frozen test fixture','EUR')`);
  const sessions=['2026-11-13','2026-11-16','2026-11-17'].map(date=>({date,opensAt:date+'T08:00:00Z'}));
  const firstOpenByMic={XPAR:weeklyOpen(sessions,'2026-11-16')};
  assert.deepEqual(firstOpenByMic.XPAR,weeklyOpen(sessions,'2026-11-17'));
  assert.equal(weeklyOpen(sessions.slice(1),'2026-11-17'),null);
  const options={dataMode:'MKD_STAGED_PAPER',paperEligible:true,completeStaged:true};
  Date.now=()=>Date.parse('2026-11-16T07:15:00Z');
  const pending=await executeMkdPaperCycle(pend,{businessDay:'2026-11-16',firstOpenByMic,
    scan:scan({...options,asOf:'2026-11-16T07:00:00Z',bars:stagedHistory().slice(0,-1)}),...flags});
  assert.equal(pending.orderCount,0);
  assert.equal(pending.noFillReasons[0]?.reason,'PENDING_VERIFIED_NEXT_OPEN');
  // Model the database clock of the frozen fixture without changing any persisted date.
  const simulatedDb={query:async(sql,params)=>{
    const res=await pend.query(sql,params);
    if(sql.includes("details->'pending'")&&res.rows[0])res.rows[0].finished_at=new Date('2026-11-16T07:15:00Z');
    return res;
  }};
  Date.now=()=>Date.parse('2026-11-17T15:15:00Z');
  const opts={businessDay:'2026-11-17',firstOpenByMic,
    scan:scan({...options,asOf:'2026-11-17T15:00:00Z',bars:stagedHistory()}),...flags};
  // Roll back each alternate history in the isolated schema, keeping the
  // single original commitment for the final successful settlement.
  for(const [patch,expected] of [
   [{quantity:100},'CANCELLED'],[{iid:'other'},'INVALIDATED'],[{stop:80},'INVALIDATED']
  ]){
   const variant={query:async(sql,params)=>{
    if(sql==='COMMIT')return pend.query('ROLLBACK');
    const res=await simulatedDb.query(sql,params);
    if(sql.includes("details->'pending'"))Object.assign(res.rows[0].pending[0],patch);
    return res;
   }};
   const rejected=await executeMkdPaperCycle(variant,opts);
   assert.equal(rejected.orderCount,0);
   assert.equal(rejected.intents[0].status,expected);
  }
  const rollbackDb={query:(sql,params)=>sql==='COMMIT'?pend.query('ROLLBACK'):simulatedDb.query(sql,params)};
  const expired=await executeMkdPaperCycle(rollbackDb,{...opts,businessDay:'2026-11-18',
   scan:{...opts.scan,asOf:'2026-11-18T15:00:00Z'}});
  assert.equal(expired.intents[0].status,'EXPIRED');
  assert.equal(expired.orderCount,0);
  const lateClose=stagedHistory();
  Object.assign(lateClose.at(-1),{high:151,close:150});
  const alternative=await executeMkdPaperCycle(rollbackDb,{...opts,
   scan:scan({...options,bars:lateClose,asOf:opts.scan.asOf})});
  assert.equal(alternative.buys[0].qty,pending.intents[0].quantity);
  assert.equal(alternative.buys[0].price,100.1);
  assert.equal((await pend.query('SELECT COUNT(*)::integer AS n FROM orders')).rows[0].n,0);
  console.log('PASS cancellation, expiration, identity and independence from the closing mark');
  const fill=await executeMkdPaperCycle(simulatedDb,opts);
  assert.equal(fill.orderCount,1);
  assert.equal(fill.buys[0].fillDay,'2026-11-16');
  assert.equal(fill.businessDay,'2026-11-17');
  assert.equal((await executeMkdPaperCycle(simulatedDb,opts)).status,'SKIPPED_ALREADY_COMPLETE');
  const history=stagedHistory();
  for(const [d,open,high,low,close] of [['17',105,120,104,119],['18',115,116,109,110]]){
    const day='2026-11-'+d,businessDay='2026-11-'+(Number(d)+1);
    history.push({...history.at(-1),day,open,high,low,close,publishedAt:day+'T20:00:00Z',
     firstAvailableAt:day+'T20:01:00Z',observedAt:businessDay+'T12:00:00Z'});
    const asOf=businessDay+'T15:00:00Z';
    Date.now=()=>Date.parse(asOf);
    const marked=await executeMkdPaperCycle(pend,{businessDay,
     scan:scan({...options,bars:history,asOf}),...flags});
    if(d==='17')assert.equal(marked.positions,1);
    else {
     assert.equal(marked.positions,0);
     assert.equal(marked.exits.length,1);
     assert.ok(marked.cash>500);
     console.log('PASS profitable stop reconciled against orders',marked.cash);
    }
  }
  console.log('PASS isolated pre-open commitment, next publication, one fill, no replay');
 }finally{
  Date.now=originalClock;pend.release();await admin.query(`DROP SCHEMA ${pendSchema} CASCADE`);
 }
 // A completed opening-session bar must already protect the new position.
 const stoppedSchema=schema+'_stopped';
 await admin.query(`CREATE SCHEMA ${stoppedSchema}`);
 const stopped=await scopedClient(stoppedSchema);
 try{
  await stopped.query(await readFile(new URL('../sql/init.sql',import.meta.url),'utf8'));
  await stopped.query(await readFile(new URL('../sql/migrations/006_mkd_paper_cycles.sql',import.meta.url),'utf8'));
  await stopped.query(await readFile(new URL('../sql/migrations/007_mkd_mark_precision.sql',import.meta.url),'utf8'));
  await stopped.query(`INSERT INTO instruments(symbol,name,currency) VALUES('FIX.PA','Frozen test fixture','EUR')`);
  const result=await settleFixture(stopped,{businessDay:'2026-11-16',
    scan:scan({bars:[bar('2026-11-16',{open:100,high:101,low:95,close:99})]}),...flags});
  assert.equal(result.orderCount,2);
  assert.equal(result.positions,0);
  assert.equal(result.exits[0].reason,'STOP_TOUCHED');
  assert.equal(result.exits[0].fill,96.4035);
  assert.equal(result.equity,result.cash);
  assert.ok(result.cash>=495 && result.cash<500);
  assert.equal((await stopped.query('SELECT * FROM risk_stops')).rowCount,0);
  assert.equal((await stopped.query('SELECT * FROM mkd_paper_trade_events')).rowCount,2);
  console.log('PASS entry-day stop, exit slippage, cash reconciliation');
 }finally{
  stopped.release();await admin.query(`DROP SCHEMA ${stoppedSchema} CASCADE`);
 }
 // Missing the first post-signal open is a no-fill; the historical Monday open
 // cannot be silently applied to a Tuesday cycle.
 noFillClient=await scopedClient();
 const noFill=await executeMkdPaperCycle(noFillClient,{businessDay:'2026-11-19',
  scan:scan({asOf:'2026-11-19T15:00:00.000Z',bars:[bar('2026-11-16',{open:80,high:81,low:79,close:80}),
   bar('2026-11-17',{open:80,high:81,low:79,close:80}),bar('2026-11-18',{open:80,high:81,low:79,close:80})],
   resultOverrides:{dataFresh:false,supportCandidate:77}}),...flags});
 assert.equal(noFill.status,'SUCCESS');assert.equal(noFill.orderCount,0);
  assert.deepEqual(noFill.noFillReasons,[{symbol:'FIX.PA',reason:'CANDIDATE_DATA_OR_LOCAL_IDENTITY_BLOCKED',
  reasons:['DATA_NOT_FRESH']}]);
 assert.equal(noFill.cash,tuesday.cash);assert.equal(noFill.positions,0);
 assert.equal(Number((await noFillClient.query('SELECT COUNT(*) FROM orders')).rows[0].count),2);
 const diagnosticReport=await noFillClient.query(`SELECT details->'noFillReasons' AS reasons,
  details->'paperCandidates'->0->>'executionReason' AS candidate_reason
  FROM mkd_paper_cycle_runs WHERE business_day='2026-11-19'`);
 assert.deepEqual(diagnosticReport.rows[0].reasons[0].reasons,['DATA_NOT_FRESH']);
 assert.match(diagnosticReport.rows[0].candidate_reason,/DATA_NOT_FRESH/);
 noFillClient.release(); noFillClient=null;
 console.log('PASS isolated PostgreSQL MKD PAPER buy→mark→sell; blocked data gate subreason persisted; staged provenance PAPER-only; idempotent; cash ≤ 500 EUR');
}finally{
 client?.release(); noFillClient?.release();
 stagedClient?.release();
 await pool.end();
 await admin.query(`DROP SCHEMA IF EXISTS ${schema}_staged CASCADE`).catch(()=>{});
 await admin.query(`DROP SCHEMA ${schema} CASCADE`).catch(()=>{});
 await admin.end();
}
